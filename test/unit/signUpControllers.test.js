'use strict';

/* eslint-env mocha */
var chai = require('chai');
var proxyquire = require('proxyquire').noCallThru();

var expect = chai.expect;

var CONTROLLERS = '../../cartridges/int_reachfive_sfra/cartridge/controllers/';

/**
 * SFRA `server` module that records the middleware of each route.
 * @returns {Object} The fake server; `routes` holds the last function given for each route
 */
function fakeServer() {
    var routes = {};
    var forms = {};
    var register = function (name) {
        routes[name] = arguments[arguments.length - 1];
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
    handler.call({ on: function (name, callback) { events[name] = callback; } }, req, res, function () {});
    Object.keys(events).forEach(function (name) { events[name](req, res); });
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
 * @returns {Object} Stubs and calls
 */
function stubs(signUpResult) {
    var calls = {
        signUp: [], createProfile: [], loginWithPassword: [], tokens: [], errors: [], conversionCookie: 0
    };
    var signUp = function (email, password, profile) {
        calls.signUp.push({ email: email, password: password, profile: profile });
        return signUpResult;
    };
    var apiHelper = {
        getCustomerReachFiveExtProfile: function (customer) { return customer.existingReachFiveProfile || null; },
        loginWithPassword: function (email, password) {
            calls.loginWithPassword.push({ email: email, password: password });
            return { ok: true, object: { tkn: 'login-token' } };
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
        transaction: { wrap: function (callback) { return callback(); } }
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
        'dw/customer/CustomerMgr': { getCustomerByLogin: function () { return null; } },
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
         * @returns {Object} Stubs, with the calls, and the customer
         */
        function login(signUpResult, existingReachFiveProfile) {
            var s = stubs(signUpResult);
            var customer = fakeCustomer();
            customer.existingReachFiveProfile = existingReachFiveProfile;
            runRoute(loadAccount(s).Login, {
                form: { loginEmail: 'jane@example.com', loginPassword: 'Secret-123' }
            }, { authenticatedCustomer: customer });
            return { s: s, customer: customer };
        }

        it('should create the profile of a customer not migrated yet, link it, and keep the one-time token', function () {
            var run = login({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });

            expect(run.s.calls.signUp).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: run.customer.profile }]);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal(['signup-token']);
            expect(run.s.calls.errors).to.deep.equal([]);
        });

        it('should link the profile without opening the Purse Identity session when the login after the creation failed', function () {
            var run = login({ ok: true, object: { id: 'purse-profile', tkn: null }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([null]);
            expect(run.s.calls.errors).to.deep.equal([]);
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
            runRoute(loadAccount(s).SubmitRegistration, {}, {
                validForm: true,
                email: 'jane@example.com',
                password: 'Secret-123',
                authenticatedCustomer: customer
            });
            return { s: s, customer: customer };
        }

        it('should create and link the profile, keep the one-time token and set the conversion cookie', function () {
            var run = register({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });

            expect(run.s.calls.signUp).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: run.customer.profile }]);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal(['signup-token']);
            expect(run.s.calls.conversionCookie).to.equal(1);
        });

        it('should link the profile when the login after the creation failed', function () {
            var run = register({ ok: true, object: { id: 'purse-profile', tkn: null }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([null]);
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
         * @returns {Object} Stubs, with the calls, and the customer
         */
        function checkoutLogin(signUpResult) {
            var s = stubs(signUpResult);
            var customer = fakeCustomer();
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
                '*/cartridge/models/reachfiveSession': s.ReachfiveSessionModel,
                'dw/system/Logger': s.logger
            });
            runRoute(server.routes.LoginCustomer, {}, {
                customerLoginResult: { error: false, authenticatedCustomer: customer }
            });
            return { s: s, customer: customer };
        }

        it('should create and link the profile, and keep the one-time token', function () {
            var run = checkoutLogin({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });

            expect(run.s.calls.signUp).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: run.customer.profile }]);
            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal(['signup-token']);
        });

        it('should link the profile when the login after the creation failed', function () {
            var run = checkoutLogin({ ok: true, object: { id: 'purse-profile', tkn: null }, errorMessage: '' });

            expect(run.customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(run.s.calls.tokens).to.deep.equal([null]);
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

        it('should log the error, link nothing, and remove the password from the view data, when the profile is not created', function () {
            var run = createAccount({ ok: false, object: null, errorMessage: 'error.password.policy' });

            expect(run.customer.externalProfiles).to.deep.equal([]);
            expect(run.s.calls.errors[0]).to.contain('error.password.policy');
            expect(run.res.viewData.reachFiveCache).to.not.have.property('password');
        });
    });
});
