'use strict';

/* eslint-env mocha */
var chai = require('chai');
var proxyquire = require('proxyquire').noCallThru();

var expect = chai.expect;

var CONTROLLERS = '../../cartridges/int_reachfive_sfra/cartridge/controllers/';

/**
 * SFRA `server` module that records the middleware of each route.
 * @returns {Object} The fake server; `routes` holds, for each route, a function that runs the middleware given by
 * `prepend` then `append`, in that order, as SFRA chains them around the base route
 */
function fakeServer() {
    var routes = {};
    var chains = {};
    var forms = {};
    var register = function (name) {
        var step = arguments[arguments.length - 1];
        if (!chains[name]) {
            chains[name] = [];
            routes[name] = function (req, res, next) {
                var self = this;
                chains[name].forEach(function (chainStep) { chainStep.call(self, req, res, function () {}); });
                next();
            };
        }
        chains[name].push(step);
    };
    return {
        routes: routes,
        formValues: forms,
        extend: function () {},
        append: register,
        prepend: register,
        replace: register,
        get: register,
        post: register,
        use: register,
        middleware: { https: {}, get: {}, post: {} },
        forms: {
            getForm: function (name) { return forms[name]; }
        },
        exports: function () { return {}; }
    };
}

/**
 * Runs a route the way SFRA does, then the `route:*` events it registered.
 * @param {Function} handler Middleware of the route
 * @param {Object} req Request
 * @param {Object} viewData View data before the middleware
 * @returns {Object} The response
 */
function runRoute(handler, req, viewData) {
    var events = {};
    var res = {
        viewData: viewData,
        getViewData: function () { return this.viewData; },
        setViewData: function (data) {
            var self = this;
            Object.keys(data).forEach(function (key) { self.viewData[key] = data[key]; });
        },
        json: function (data) { this.jsonData = data; }
    };
    handler.call({
        on: function (name, callback) { (events[name] = events[name] || []).push(callback); }
    }, req, res, function () {});
    ['route:BeforeComplete', 'route:Complete'].forEach(function (name) {
        (events[name] || []).forEach(function (callback) { callback(req, res); });
    });
    return res;
}

/**
 * Customer authenticated by SFCC, recording the external profiles created on it.
 * @returns {Object} The customer
 */
function fakeCustomer() {
    var customer = {
        profile: { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' },
        externalProfiles: [],
        createExternalProfile: function (providerId, externalId) {
            customer.externalProfiles.push({ providerId: providerId, externalId: externalId });
            return { authenticationProviderID: providerId, externalID: externalId };
        }
    };
    return customer;
}

/**
 * Shared stubs: what the controllers call, recorded in `calls`.
 * @param {Object} signUpResult Result of `signUp`
 * @param {Object} [loginResult] Result of `loginWithPassword`, for a customer already migrated
 * @returns {Object} Stubs and calls
 */
function stubs(signUpResult, loginResult) {
    var calls = {
        signUp: [], createProfile: [], loginWithPassword: [], tokens: [], errors: [], conversionCookie: 0, logouts: 0
    };
    var signUp = function (email, password, profile) {
        calls.signUp.push({ email: email, password: password, profile: profile });
        return signUpResult;
    };
    var apiHelper = {
        getCustomerReachFiveExtProfile: function (customer) { return customer.existingReachFiveProfile || null; },
        loginWithPassword: function (email, password) {
            calls.loginWithPassword.push({ email: email, password: password });
            return loginResult || { ok: true, object: { tkn: 'login-token' } };
        },
        signUp: function (credentials, profile) { return signUp(credentials.email, credentials.password, profile); }
    };
    /**
     * Session model recording the one-time token it receives.
     */
    function ReachfiveSessionModel() {}
    Object.defineProperty(ReachfiveSessionModel.prototype, 'one_time_token', {
        set: function (value) { calls.tokens.push(value); }
    });
    return {
        calls: calls,
        apiHelper: apiHelper,
        reachFiveInterface: {
            isLoginRefused: function (result) { return !result.ok && result.errorCode === 403; },
            signUp: signUp,
            createProfile: function (email, password, profile) {
                calls.createProfile.push({ email: email, password: password, profile: profile });
                return signUpResult;
            }
        },
        ReachfiveSessionModel: ReachfiveSessionModel,
        reachFiveHelper: {
            getReachFiveProviderId: function () { return 'reachfive'; },
            setReachFiveConversionCookie: function () { calls.conversionCookie += 1; },
            isReachFiveTransitionActive: function () { return true; }
        },
        settings: {
            isReachFiveEnabled: true,
            isReachFiveLoginAllowed: true,
            isReachFiveTransitionActive: true,
            reachFiveProviderId: 'reachfive'
        },
        logger: {
            getLogger: function () {
                return {
                    error: function (message) { calls.errors.push(message); },
                    warn: function () {},
                    info: function () {}
                };
            }
        },
        transaction: { wrap: function (callback) { return callback(); } },
        customerMgr: {
            getCustomerByLogin: function () { return null; },
            logoutCustomer: function () { calls.logouts += 1; }
        },
        resource: { msg: function (key) { return 'msg:' + key; } }
    };
}

/**
 * Loads the SFRA Account controller.
 * @param {Object} s Stubs from `stubs`
 * @returns {Object} The routes
 */
function loadAccount(s) {
    var server = fakeServer();
    proxyquire(CONTROLLERS + 'Account', {
        server: server,
        '*/cartridge/scripts/middleware/csrf': {},
        '*/cartridge/scripts/middleware/userLoggedIn': {},
        '*/cartridge/scripts/middleware/consentTracking': {},
        'dw/system/Transaction': s.transaction,
        'dw/web/URLUtils': { url: function () { return 'url'; } },
        'dw/customer/CustomerMgr': s.customerMgr,
        'dw/web/Resource': s.resource,
        '*/cartridge/scripts/helpers/reachFiveHelper': s.reachFiveHelper,
        '*/cartridge/scripts/helpers/reachfiveApiHelper': s.apiHelper,
        '*/cartridge/models/reachfiveSettings': s.settings,
        '*/cartridge/models/reachfiveSession': s.ReachfiveSessionModel,
        '*/cartridge/scripts/util/customAttributes': {},
        '*/cartridge/scripts/interfaces/reachFiveInterface': s.reachFiveInterface,
        'dw/system/Logger': s.logger
    });
    return server.routes;
}

describe('SFRA controllers creating the Purse Identity profile', function () {
    before(function () {
        global.empty = function (value) { return value === null || value === undefined || value === ''; };
    });

    after(function () {
        delete global.empty;
    });

    describe('Account-Login', function () {
        /**
         * Runs Account-Login for a customer authenticated by SFCC.
         * @param {Object} signUpResult Result of `signUp`
         * @param {Object} [existingReachFiveProfile] External profile the customer already has
         * @param {Object} [loginResult] Result of `loginWithPassword`, for a customer already migrated
         * @returns {Object} Stubs, with the calls, and the customer
         */
        function login(signUpResult, existingReachFiveProfile, loginResult) {
            var s = stubs(signUpResult, loginResult);
            var customer = fakeCustomer();
            customer.existingReachFiveProfile = existingReachFiveProfile;
            var res = runRoute(loadAccount(s).Login, {
                form: { loginEmail: 'jane@example.com', loginPassword: 'Secret-123' }
            }, { authenticatedCustomer: customer });
            return { s: s, customer: customer, res: res };
        }

        it('should create the profile of a customer not migrated yet, link it, and keep the one-time token', function () {
            var run = login({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });

            expect(run.s.calls.signUp).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: run.customer.profile }]);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal(['signup-token']);
            expect(run.s.calls.errors).to.deep.equal([]);
        });

        it('should link the profile, and keep the customer logged in on SFCC, when Purse Identity cannot be reached for the login after the creation', function () {
            var run = login({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: false }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([null]);
            expect(run.s.calls.logouts).to.equal(0);
            expect(run.res.jsonData).to.equal(undefined);
        });

        it('should link the profile, log the customer out of SFCC, set the conversion cookie and answer an error, when Purse Identity refuses the login after the creation', function () {
            var run = login({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: true }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([]);
            expect(run.s.calls.logouts).to.equal(1);
            expect(run.s.calls.conversionCookie).to.equal(1);
            expect(run.res.jsonData).to.deep.equal({ success: false, error: ['msg:reachfive.login.refused'] });
        });

        it('should log the error, and link nothing, when the profile is not created', function () {
            var run = login({ ok: false, object: null, errorMessage: 'email_already_exists' });

            expect(run.customer.externalProfiles).to.deep.equal([]);
            expect(run.s.calls.tokens).to.deep.equal([]);
            expect(run.s.calls.errors).to.have.length(1);
            expect(run.s.calls.errors[0]).to.contain('email_already_exists');
        });

        it('should log in, without creating a profile, a customer already migrated', function () {
            var run = login({ ok: true, object: { id: 'unexpected' } }, { externalID: 'purse-profile' });

            expect(run.s.calls.signUp).to.deep.equal([]);
            expect(run.s.calls.loginWithPassword).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123' }]);
            expect(run.s.calls.tokens).to.deep.equal(['login-token']);
        });

        it('should log a customer already migrated out of SFCC, set the conversion cookie and answer an error, when Purse Identity refuses the login', function () {
            var run = login(null, { externalID: 'purse-profile' }, {
                ok: false, object: null, errorMessage: 'login_forbidden', errorCode: 403
            });

            expect(run.s.calls.signUp).to.deep.equal([]);
            expect(run.s.calls.logouts).to.equal(1);
            expect(run.s.calls.conversionCookie).to.equal(1);
            expect(run.s.calls.errors[0]).to.contain('login_forbidden');
            expect(run.res.jsonData).to.deep.equal({ success: false, error: ['msg:reachfive.login.refused'] });
        });

        it('should keep a customer already migrated logged in on SFCC when Purse Identity cannot be reached', function () {
            var run = login(null, { externalID: 'purse-profile' }, {
                ok: false, object: null, errorMessage: 'unavailable', errorCode: 503
            });

            expect(run.s.calls.logouts).to.equal(0);
            expect(run.s.calls.errors[0]).to.contain('unavailable');
            expect(run.res.jsonData).to.equal(undefined);
        });
    });

    describe('Account-Login in Full CIAM (Transition mode off)', function () {
        /**
         * Runs Account-Login for a customer authenticated by SFCC, with the Transition mode off.
         * @param {Object} signUpResult Result of `signUp`
         * @param {Object} [existingReachFiveProfile] External profile the customer already has
         * @param {Object} [loginResult] Result of `loginWithPassword`, for a customer already migrated
         * @returns {Object} Stubs, with the calls, and the response
         */
        function fullCiamLogin(signUpResult, existingReachFiveProfile, loginResult) {
            var s = stubs(signUpResult, loginResult);
            s.settings.isReachFiveTransitionActive = false;
            s.reachFiveHelper.isReachFiveTransitionActive = function () { return false; };
            var customer = fakeCustomer();
            customer.existingReachFiveProfile = existingReachFiveProfile;
            var res = runRoute(loadAccount(s).Login, {
                form: { loginEmail: 'jane@example.com', loginPassword: 'Secret-123' }
            }, { authenticatedCustomer: customer });
            return { s: s, res: res, customer: customer };
        }

        it('should create and link the profile with signUp, as before', function () {
            var run = fullCiamLogin({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });

            expect(run.s.calls.signUp).to.have.length(1);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal(['signup-token']);
        });

        it('should keep a customer already migrated logged in on SFCC when Purse Identity refuses the login, as before', function () {
            var run = fullCiamLogin(null, { externalID: 'purse-profile' }, {
                ok: false, object: null, errorMessage: 'login_forbidden', errorCode: 403
            });

            expect(run.s.calls.logouts).to.equal(0);
            expect(run.s.calls.errors[0]).to.contain('login_forbidden');
            expect(run.res.jsonData).to.equal(undefined);
        });
    });

    describe('Account-SubmitRegistration', function () {
        /**
         * Runs Account-SubmitRegistration for a customer that SFCC has just registered.
         * @param {Object} signUpResult Result of `signUp`
         * @returns {Object} Stubs, with the calls, and the customer
         */
        function register(signUpResult) {
            var s = stubs(signUpResult);
            var customer = fakeCustomer();
            var res = runRoute(loadAccount(s).SubmitRegistration, {}, {
                validForm: true,
                email: 'jane@example.com',
                password: 'Secret-123',
                authenticatedCustomer: customer
            });
            return { s: s, customer: customer, res: res };
        }

        it('should create and link the profile, keep the one-time token and set the conversion cookie', function () {
            var run = register({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });

            expect(run.s.calls.signUp).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: run.customer.profile }]);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal(['signup-token']);
            expect(run.s.calls.conversionCookie).to.equal(1);
        });

        it('should link the profile, and keep the customer logged in on SFCC, when Purse Identity cannot be reached for the login after the creation', function () {
            var run = register({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: false }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([null]);
            expect(run.s.calls.logouts).to.equal(0);
            expect(run.res.jsonData).to.equal(undefined);
        });

        it('should link the profile, log the customer out of SFCC, set the conversion cookie and answer an error, when Purse Identity refuses the login after the creation', function () {
            var run = register({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: true }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([]);
            expect(run.s.calls.logouts).to.equal(1);
            expect(run.s.calls.conversionCookie).to.equal(1);
            expect(run.res.jsonData).to.deep.equal({ success: false, error: ['msg:reachfive.login.refused'] });
        });

        it('should create the profile in route:BeforeComplete, so that it can still change the JSON response', function () {
            var s = stubs({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' } });
            var registered = [];
            loadAccount(s).SubmitRegistration.call({
                on: function (name) { registered.push(name); }
            }, {}, {
                getViewData: function () { return { validForm: true }; },
                setViewData: function () {}
            }, function () {});

            expect(registered).to.deep.equal(['route:BeforeComplete']);
        });

        it('should log the error, and link nothing, when the profile is not created', function () {
            var run = register({ ok: false, object: null, errorMessage: 'error.password.policy' });

            expect(run.customer.externalProfiles).to.deep.equal([]);
            expect(run.s.calls.conversionCookie).to.equal(0);
            expect(run.s.calls.errors[0]).to.contain('error.password.policy');
        });

        it('should create no profile outside Transition mode', function () {
            var s = stubs({ ok: true, object: { id: 'purse-profile' } });
            s.settings.isReachFiveTransitionActive = false;
            runRoute(loadAccount(s).SubmitRegistration, {}, {
                validForm: true,
                email: 'jane@example.com',
                password: 'Secret-123',
                authenticatedCustomer: fakeCustomer()
            });

            expect(s.calls.signUp).to.deep.equal([]);
        });
    });

    describe('CheckoutServices-LoginCustomer', function () {
        /**
         * Runs CheckoutServices-LoginCustomer for a customer authenticated by SFCC.
         * @param {Object} signUpResult Result of `signUp`
         * @param {Object} [existingReachFiveProfile] External profile the customer already has
         * @param {Object} [loginResult] Result of `loginWithPassword`, for a customer already migrated
         * @returns {Object} Stubs, with the calls, and the customer
         */
        function checkoutLogin(signUpResult, existingReachFiveProfile, loginResult) {
            var s = stubs(signUpResult, loginResult);
            var customer = fakeCustomer();
            customer.existingReachFiveProfile = existingReachFiveProfile;
            var server = fakeServer();
            server.formValues.coRegisteredCustomer = {
                email: { value: 'jane@example.com' },
                password: { value: 'Secret-123' }
            };
            proxyquire(CONTROLLERS + 'CheckoutServices', {
                server: server,
                '*/cartridge/scripts/middleware/csrf': {},
                'dw/system/Transaction': s.transaction,
                '*/cartridge/models/reachfiveSettings': s.settings,
                '*/cartridge/scripts/helpers/reachfiveApiHelper': s.apiHelper,
                '*/cartridge/scripts/helpers/reachFiveHelper': s.reachFiveHelper,
                '*/cartridge/scripts/interfaces/reachFiveInterface': s.reachFiveInterface,
                '*/cartridge/models/reachfiveSession': s.ReachfiveSessionModel,
                'dw/customer/CustomerMgr': s.customerMgr,
                'dw/web/Resource': s.resource,
                'dw/system/Logger': s.logger
            });
            var res = runRoute(server.routes.LoginCustomer, {}, {
                customerLoginResult: { error: false, authenticatedCustomer: customer }
            });
            return {
                s: s, customer: customer, res: res, server: server
            };
        }

        it('should create and link the profile, and keep the one-time token', function () {
            var run = checkoutLogin({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });

            expect(run.s.calls.signUp).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: run.customer.profile }]);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal(['signup-token']);
        });

        it('should link the profile, and keep the customer logged in on SFCC, when Purse Identity cannot be reached for the login after the creation', function () {
            var run = checkoutLogin({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: false }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([null]);
            expect(run.s.calls.logouts).to.equal(0);
            expect(run.res.jsonData).to.equal(undefined);
        });

        it('should link the profile, log the customer out of SFCC, set the conversion cookie and answer an error, when Purse Identity refuses the login after the creation', function () {
            var run = checkoutLogin({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: true }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([]);
            expect(run.s.calls.logouts).to.equal(1);
            expect(run.s.calls.conversionCookie).to.equal(1);
            expect(run.res.jsonData).to.deep.equal({
                error: true,
                fieldErrors: [],
                serverErrors: [],
                customerErrorMessage: 'msg:reachfive.login.refused',
                redirectUrl: null
            });
        });

        it('should clear the redirectUrl of the base route, which the checkout follows before it reads the error', function () {
            var run = checkoutLogin({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: true }, errorMessage: '' });
            // The base route writes its JSON first, and res.json adds to it, as SFRA does
            var json = Object.assign({
                customer: {}, error: false, order: {}, redirectUrl: 'https://storefront/Checkout-Begin?stage=shipping'
            }, run.res.jsonData);

            expect(json.redirectUrl).to.equal(null);
            expect(json.error).to.equal(true);
            expect(json.customerErrorMessage).to.equal('msg:reachfive.login.refused');
        });

        it('should log a customer already migrated out of SFCC and answer an error when Purse Identity refuses the login', function () {
            var run = checkoutLogin(null, { externalID: 'purse-profile' }, {
                ok: false, object: null, errorMessage: 'login_forbidden', errorCode: 403
            });

            expect(run.s.calls.signUp).to.deep.equal([]);
            expect(run.s.calls.logouts).to.equal(1);
            expect(run.s.calls.conversionCookie).to.equal(1);
            expect(run.res.jsonData.customerErrorMessage).to.equal('msg:reachfive.login.refused');
        });

        it('should keep a customer already migrated logged in on SFCC when Purse Identity cannot be reached', function () {
            var run = checkoutLogin(null, { externalID: 'purse-profile' }, {
                ok: false, object: null, errorMessage: 'unavailable', errorCode: 503
            });

            expect(run.s.calls.logouts).to.equal(0);
            expect(run.res.jsonData).to.equal(undefined);
        });

        it('should do nothing, and remove the cached password, when the base route rejected the form before logging in', function () {
            var s = stubs({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' } });
            var server = fakeServer();
            server.formValues.coRegisteredCustomer = { email: { value: 'jane@example.com' }, password: { value: 'Secret-123' } };
            proxyquire(CONTROLLERS + 'CheckoutServices', {
                server: server,
                '*/cartridge/scripts/middleware/csrf': {},
                'dw/system/Transaction': s.transaction,
                '*/cartridge/models/reachfiveSettings': s.settings,
                '*/cartridge/scripts/helpers/reachfiveApiHelper': s.apiHelper,
                '*/cartridge/models/reachfiveSession': s.ReachfiveSessionModel,
                'dw/system/Logger': s.logger
            });

            var res = runRoute(server.routes.LoginCustomer, {}, {});

            expect(s.calls.signUp).to.deep.equal([]);
            expect(res.viewData).to.not.have.property('reachFiveCache');
        });

        it('should cache the credentials in a prepend, and create the profile in an append, after the base route', function () {
            var s = stubs({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' } });
            var methods = [];
            var server = fakeServer();
            ['prepend', 'append'].forEach(function (method) {
                var register = server[method];
                server[method] = function (name) {
                    methods.push(method + ' ' + name);
                    register.apply(server, arguments);
                };
            });
            proxyquire(CONTROLLERS + 'CheckoutServices', {
                server: server,
                '*/cartridge/scripts/middleware/csrf': {},
                'dw/system/Transaction': s.transaction,
                '*/cartridge/models/reachfiveSettings': s.settings,
                'dw/system/Logger': s.logger
            });

            expect(methods).to.deep.equal(['prepend LoginCustomer', 'append LoginCustomer']);
        });

        it('should log the error, and link nothing, when the profile is not created', function () {
            var run = checkoutLogin({ ok: false, object: null, errorMessage: 'email_already_exists' });

            expect(run.customer.externalProfiles).to.deep.equal([]);
            expect(run.s.calls.tokens).to.deep.equal([]);
            expect(run.s.calls.errors[0]).to.contain('email_already_exists');
        });
    });

    describe('Order-CreateAccount', function () {
        /**
         * Runs Order-CreateAccount for a customer that SFCC has just registered after an order.
         * @param {Object} signUpResult Result of `signUp`
         * @returns {Object} Stubs, with the calls, and the customer
         */
        function createAccount(signUpResult) {
            var s = stubs(signUpResult);
            var customer = fakeCustomer();
            var server = fakeServer();
            proxyquire(CONTROLLERS + 'Order', {
                server: server,
                'dw/system/Site': { current: { getCustomPreferenceValue: function () { return true; } } },
                'dw/system/Transaction': s.transaction,
                '*/cartridge/scripts/helpers/reachFiveHelper': s.reachFiveHelper,
                '*/cartridge/scripts/interfaces/reachFiveInterface': s.reachFiveInterface,
                'dw/system/Logger': s.logger
            });
            var res = runRoute(server.routes.CreateAccount, {}, {
                passwordForm: { valid: true },
                email: 'jane@example.com',
                password: 'Secret-123',
                newCustomer: customer
            });
            return { s: s, customer: customer, res: res };
        }

        it('should create and link the profile, without logging in, and set the conversion cookie', function () {
            var run = createAccount({ ok: true, object: { id: 'purse-profile' }, errorMessage: '' });

            expect(run.s.calls.createProfile).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: run.customer.profile }]);
            expect(run.s.calls.signUp).to.deep.equal([]);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.conversionCookie).to.equal(1);
        });

        it('should create the profile with signUp, as before, outside Transition mode', function () {
            var s = stubs({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });
            s.reachFiveHelper.isReachFiveTransitionActive = function () { return false; };
            var customer = fakeCustomer();
            var server = fakeServer();
            proxyquire(CONTROLLERS + 'Order', {
                server: server,
                'dw/system/Site': { current: { getCustomPreferenceValue: function () { return true; } } },
                'dw/system/Transaction': s.transaction,
                '*/cartridge/scripts/helpers/reachFiveHelper': s.reachFiveHelper,
                '*/cartridge/scripts/interfaces/reachFiveInterface': s.reachFiveInterface,
                'dw/system/Logger': s.logger
            });
            runRoute(server.routes.CreateAccount, {}, {
                passwordForm: { valid: true }, email: 'jane@example.com', password: 'Secret-123', newCustomer: customer
            });

            expect(s.calls.signUp).to.have.length(1);
            expect(s.calls.createProfile).to.deep.equal([]);
            expect(customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
        });

        it('should log the error, link nothing, and remove the password from the view data, when the profile is not created', function () {
            var run = createAccount({ ok: false, object: null, errorMessage: 'error.password.policy' });

            expect(run.customer.externalProfiles).to.deep.equal([]);
            expect(run.s.calls.errors[0]).to.contain('error.password.policy');
            expect(run.res.viewData.reachFiveCache).to.not.have.property('password');
        });
    });
});
