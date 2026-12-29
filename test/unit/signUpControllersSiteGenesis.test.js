'use strict';

/* eslint-env mocha */
var chai = require('chai');
var proxyquire = require('proxyquire').noCallThru();

var expect = chai.expect;

/**
 * Form field of SiteGenesis, holding a value.
 * @param {string} value Value of the field
 * @returns {Object} The field
 */
function field(value) {
    return {
        value: function () { return value; },
        getValue: function (name) { return name ? value[name] : value; },
        invalidate: function () {},
        get: function () { return { invalidate: function () {} }; },
        clear: function () {}
    };
}

/**
 * Loads the SiteGenesis ReachFive controller, with `signUp` answering `signUpResult`.
 * @param {Object} signUpResult Result of `signUp`
 * @param {Object} customer Customer that SFCC authenticates or creates
 * @param {boolean} [fullCiam] True to load it outside Transition mode
 * @returns {Object} The controller, the calls and the rendered JSON
 */
function loadController(signUpResult, customer, fullCiam) {
    var calls = {
        signUp: [], createProfile: [], errors: [], rendered: null
    };
    var forms = {
        login: field({ username: 'jane@example.com', password: 'Secret-123', rememberme: false }),
        'profile.customer.email': field('jane@example.com'),
        'profile.customer.emailconfirm': field('jane@example.com'),
        'profile.customer.orderNo': field(null),
        'profile.login.password': field('Secret-123'),
        'profile.login.passwordconfirm': field('Secret-123'),
        profile: field({})
    };
    var app = {
        getForm: function (name) { return forms[name]; },
        getModel: function () {
            return {
                retrieveCustomerByLogin: function () { return null; },
                createAccount: function () { return customer; }
            };
        },
        getView: function (options) {
            return { render: function () { calls.rendered = options.data; } };
        }
    };
    var controllers = 'app_storefront_controllers';
    var stubs = {
        '*/cartridge/scripts/helpers/reachFiveHelper': {
            getReachFivePreferences: function () { return controllers; },
            getReachFiveProviderId: function () { return 'reachfive'; },
            isReachFiveTransitionActive: function () { return !fullCiam; }
        },
        '*/cartridge/scripts/helpers/reachfiveApiHelper': {
            getCustomerReachFiveExtProfile: function () { return null; }
        },
        '*/cartridge/models/ReachFiveModel': {},
        'dw/system/Transaction': { wrap: function (callback) { return callback(); } },
        'dw/web/URLUtils': { https: function (action) { return action; } },
        'dw/util/StringUtils': {},
        'dw/customer/CustomerMgr': {
            getCustomerByLogin: function () { return customer; },
            loginCustomer: function () { return customer; }
        },
        'dw/content/ContentMgr': {},
        'dw/web/Resource': { msg: function (key) { return key; } },
        'dw/system/Logger': {
            getLogger: function () {
                return { error: function (message) { calls.errors.push(message); }, info: function () {} };
            }
        },
        'dw/system/Site': {},
        'dw/util/Calendar': {},
        '*/cartridge/scripts/interfaces/reachFiveInterface': {
            signUp: function () {
                calls.signUp.push('signUp');
                return signUpResult;
            },
            createProfile: function (email, password, profile) {
                calls.createProfile.push({ email: email, password: password, profile: profile });
                return signUpResult;
            }
        },
        '*/cartridge/models/reachfiveSettings': {},
        '*/cartridge/scripts/util/Response': {}
    };
    stubs[controllers + '/cartridge/scripts/app'] = app;
    stubs[controllers + '/cartridge/scripts/guard'] = { ensure: function (filters, action) { return action; } };

    var controller = proxyquire('../../cartridges/int_reachfive_sg/cartridge/controllers/ReachFiveController', stubs);
    return { controller: controller, calls: calls };
}

/**
 * Customer of SFCC, recording the external profiles created on it.
 * @returns {Object} The customer
 */
function fakeCustomer() {
    var customer = {
        profile: {
            firstName: 'Jane',
            lastName: 'Doe',
            credentials: { locked: false, remainingLoginAttempts: 5 }
        },
        externalProfiles: [],
        createExternalProfile: function (providerId, externalId) {
            customer.externalProfiles.push({ providerId: providerId, externalId: externalId });
            return { externalID: externalId };
        }
    };
    return customer;
}

describe('SiteGenesis ReachFiveController creating the Purse Identity profile', function () {
    var customer;

    beforeEach(function () {
        customer = fakeCustomer();
        global.customer = customer;
        global.session = { custom: {}, privacy: {}, forms: {} };
    });

    afterEach(function () {
        delete global.customer;
        delete global.session;
    });

    describe('AjaxLogin', function () {
        it('should create and link the profile of a customer not migrated yet', function () {
            var loaded = loadController({ ok: true, object: { id: 'purse-profile' }, errorMessage: '' }, customer);

            loaded.controller.AjaxLogin();

            expect(loaded.calls.createProfile).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: customer.profile }]);
            expect(loaded.calls.signUp).to.deep.equal([]);
            expect(customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(loaded.calls.rendered.error).to.equal(false);
        });

        it('should answer an error, and link nothing, when the profile is not created', function () {
            var loaded = loadController({ ok: false, object: null, errorMessage: 'email_already_exists' }, customer);

            loaded.controller.AjaxLogin();

            expect(customer.externalProfiles).to.deep.equal([]);
            expect(loaded.calls.rendered.error).to.equal(true);
            expect(loaded.calls.errors).to.have.length(1);
        });
    });

    describe('AjaxSignUp', function () {
        it('should create and link the profile of the customer that SFCC has just created', function () {
            var loaded = loadController({ ok: true, object: { id: 'purse-profile' }, errorMessage: '' }, customer);

            loaded.controller.AjaxSignUp();

            expect(loaded.calls.createProfile).to.deep.equal([{ email: 'jane@example.com', password: 'Secret-123', profile: customer.profile }]);
            expect(loaded.calls.signUp).to.deep.equal([]);
            expect(customer.externalProfiles).to.deep.equal([{ providerId: 'reachfive', externalId: 'purse-profile' }]);
            expect(loaded.calls.rendered.error).to.equal(false);
        });

        it('should answer an error, and link nothing, when the profile is not created', function () {
            var loaded = loadController({ ok: false, object: null, errorMessage: 'error.password.policy' }, customer);

            loaded.controller.AjaxSignUp();

            expect(customer.externalProfiles).to.deep.equal([]);
            expect(loaded.calls.rendered.error).to.equal(true);
            expect(loaded.calls.errors).to.have.length(1);
        });
    });

    describe('outside Transition mode (Full CIAM)', function () {
        it('should create the profile with signUp, as before, in AjaxLogin', function () {
            var loaded = loadController({ ok: true, object: { id: 'purse-profile' }, errorMessage: '' }, customer, true);

            loaded.controller.AjaxLogin();

            expect(loaded.calls.signUp).to.deep.equal(['signUp']);
            expect(loaded.calls.createProfile).to.deep.equal([]);
        });

        it('should create the profile with signUp, as before, in AjaxSignUp', function () {
            var loaded = loadController({ ok: true, object: { id: 'purse-profile' }, errorMessage: '' }, customer, true);

            loaded.controller.AjaxSignUp();

            expect(loaded.calls.signUp).to.deep.equal(['signUp']);
            expect(loaded.calls.createProfile).to.deep.equal([]);
        });
    });
});
