'use strict';

/* eslint-env mocha */
var chai = require('chai');
var proxyquire = require('proxyquire').noCallThru();

var expect = chai.expect;

var SERVICE_URLS = {
    'reachfive.rest.auth': 'https://{reach5Domain}/oauth/token',
    'reachfive.users.post': 'https://{reach5Domain}/api/v2/users',
    'reachfive.signup.post': 'https://{reach5Domain}/identity/v1/signup',
    'reachfive.passwordlogin.post': 'https://{reach5Domain}/identity/v1/password/login'
};

/**
 * Loads reachFiveInterface with each service answering the result given for it, and records the requests.
 * @param {Object} serviceResults Result of each service call, by service name
 * @param {Array} [missingServices] Services missing from Business Manager: creating them throws
 * @param {boolean} [fullCiam] True to load it outside Transition mode
 * @returns {Object} The interface, the recorded requests and the errors logged
 */
function loadInterface(serviceResults, missingServices, fullCiam) {
    var requests = [];
    var errors = [];
    var reachFiveInterface = proxyquire('../../cartridges/int_reachfive/cartridge/scripts/interfaces/reachFiveInterface', {
        'dw/svc/LocalServiceRegistry': {
            createService: function (serviceName, callbacks) {
                if ((missingServices || []).indexOf(serviceName) !== -1) {
                    throw new Error('Service ' + serviceName + ' not found');
                }
                var request = { service: serviceName, headers: {} };
                var svc = {
                    configuration: { credential: { URL: SERVICE_URLS[serviceName] } },
                    addHeader: function (name, value) { request.headers[name] = value; },
                    setURL: function (url) { request.url = url; },
                    setRequestMethod: function (method) { request.method = method; },
                    setAuthentication: function () {},
                    call: function (params) {
                        request.body = JSON.parse(callbacks.createRequest(svc, params));
                        requests.push(request);
                        return serviceResults[serviceName];
                    }
                };
                return svc;
            }
        },
        'dw/web/URLUtils': {},
        'dw/system/Logger': {
            getLogger: function () {
                return {
                    error: function () { errors.push(Array.prototype.slice.call(arguments)); }
                };
            }
        },
        'dw/customer/CustomerMgr': {},
        'dw/system/Site': {},
        'dw/crypto/Encoding': {},
        'dw/util/Bytes': {},
        '~/cartridge/scripts/helpers/reachFiveHelper': {
            getReachFiveManagementApiKey: function () { return 'management-key'; },
            getReachFiveManagementClientSecret: function () { return 'management-secret'; },
            getReachFiveManagementScope: function () { return 'read:users manage:users'; }
        },
        '*/cartridge/models/reachfiveSettings': {
            isReachFiveTransitionActive: !fullCiam,
            reach5Domain: 'identity.example.com',
            reach5ApiKey: 'identity-key',
            reach5ClientSecret: 'identity-secret'
        }
    });
    return { reachFiveInterface: reachFiveInterface, requests: requests, errors: errors };
}

var PROFILE = { firstName: 'Jane', lastName: 'Doe', phoneHome: '+33612345678' };

var SUCCESS = {
    'reachfive.rest.auth': { ok: true, object: { access_token: 'management-token' } },
    'reachfive.users.post': { ok: true, object: { id: 'purse-profile' } },
    'reachfive.passwordlogin.post': { ok: true, object: { tkn: 'one-time-token' } }
};

/**
 * Copies SUCCESS, replacing the result of one service.
 * @param {string} serviceName Service whose result is replaced
 * @param {Object} serviceResult Its result
 * @returns {Object} The service results
 */
function failing(serviceName, serviceResult) {
    var results = {};
    Object.keys(SUCCESS).forEach(function (name) { results[name] = SUCCESS[name]; });
    results[serviceName] = serviceResult;
    return results;
}

describe('reachFiveInterface.signUp', function () {
    it('should create the profile with the Management API, then log in to get the one-time token', function () {
        var loaded = loadInterface(SUCCESS);

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: 'one-time-token', loginRefused: false }, errorMessage: '' });
        expect(loaded.requests.map(function (request) { return request.service; })).to.deep.equal([
            'reachfive.rest.auth',
            'reachfive.users.post',
            'reachfive.passwordlogin.post'
        ]);
        expect(loaded.requests[0].body).to.include({
            grant_type: 'client_credentials',
            client_id: 'management-key',
            client_secret: 'management-secret',
            scope: 'read:users manage:users'
        });
    });

    it('should send the customer, with the password in clear text, to POST /api/v2/users with the Management token', function () {
        var loaded = loadInterface(SUCCESS);

        loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        var create = loaded.requests[1];
        expect(create.method).to.equal('POST');
        expect(create.url).to.equal('https://identity.example.com/api/v2/users?fields=id');
        expect(create.headers.Authorization).to.equal('Bearer management-token');
        expect(create.body).to.deep.equal({
            given_name: 'Jane',
            family_name: 'Doe',
            email: 'jane@example.com',
            password: 'Secret-123',
            phone_number: '+33612345678',
            consents: { newsletter: { granted: false, consent_type: 'opt-in' } }
        });
    });

    it('should log in with the public Identity client, the email and the password', function () {
        var loaded = loadInterface(SUCCESS);

        loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        var login = loaded.requests[2];
        expect(login.method).to.equal('POST');
        expect(login.url).to.equal('https://identity.example.com/identity/v1/password/login');
        expect(login.headers.Authorization).to.equal(undefined);
        expect(login.body).to.deep.equal({ client_id: 'identity-key', email: 'jane@example.com', password: 'Secret-123' });
    });

    it('should not send a phone number when the customer has none', function () {
        var loaded = loadInterface(SUCCESS);

        loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', { firstName: 'Jane', lastName: 'Doe' });

        expect(loaded.requests[1].body).to.not.have.property('phone_number');
    });

    it('should never call the signup endpoint of the Identity API in Transition mode', function () {
        var loaded = loadInterface(SUCCESS);

        loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        loaded.requests.forEach(function (request) {
            expect(request.url).to.not.contain('/identity/v1/signup');
        });
    });

    it('should fail without creating the profile when the Management token is refused', function () {
        var loaded = loadInterface(failing('reachfive.rest.auth', { ok: false, errorMessage: 'invalid_client' }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: false, object: null, errorMessage: 'invalid_client' });
        expect(loaded.requests).to.have.length(1);
    });

    it('should fail without logging in when the profile is not created', function () {
        var loaded = loadInterface(failing('reachfive.users.post', { ok: false, errorMessage: 'email_already_exists' }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result.ok).to.equal(false);
        expect(result.errorMessage).to.equal('email_already_exists');
        expect(loaded.requests).to.have.length(2);
    });

    it('should return the created profile without token, flagged as refused, when Purse Identity refuses the login', function () {
        var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: false, error: 403, errorMessage: 'login_forbidden' }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: true }, errorMessage: '' });
        expect(loaded.errors).to.have.length(1);
        expect(loaded.errors[0].slice(1)).to.deep.equal(['purse-profile', 'login_forbidden']);
        expect(JSON.stringify(loaded.errors)).to.not.contain('Secret-123');
    });

    [400, 401, 403].forEach(function (code) {
        it('should flag the login as refused when Purse Identity answers ' + code, function () {
            var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: false, error: code, errorMessage: 'refused' }));

            expect(loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE).object.loginRefused).to.equal(true);
        });
    });

    [429, 500, 503].forEach(function (code) {
        it('should not flag the login as refused, as an outage, when Purse Identity answers ' + code, function () {
            var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: false, error: code, errorMessage: 'unavailable' }));

            var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

            expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: false }, errorMessage: '' });
        });
    });

    ['invalid_client', 'unauthorized_client'].forEach(function (error) {
        it('should not flag the login as refused when Purse Identity answers ' + error + ', an error of the configuration', function () {
            var loaded = loadInterface(failing('reachfive.passwordlogin.post', {
                ok: false, error: 401, errorMessage: JSON.stringify({ error: error, error_description: 'Invalid client' })
            }));

            expect(loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE).object.loginRefused).to.equal(false);
        });
    });

    it('should flag the login as refused when Purse Identity answers a JSON error of the account rules', function () {
        var loaded = loadInterface(failing('reachfive.passwordlogin.post', {
            ok: false, error: 403, errorMessage: JSON.stringify({ error: 'login_forbidden', error_message_key: 'error.accessControl.login.forbidden' })
        }));

        expect(loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE).object.loginRefused).to.equal(true);
    });

    it('should not flag the login as refused, as an outage, when the call has no HTTP answer (timeout)', function () {
        var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: false, error: 0, errorMessage: 'timeout' }));

        expect(loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE).object.loginRefused).to.equal(false);
    });

    it('should return tkn null, not refused, and log an error, when the login answers without tkn', function () {
        var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: true, object: {} }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: false }, errorMessage: '' });
        expect(loaded.errors).to.have.length(1);
    });

    it('should fail, without logging in, when the creation answers without profile ID', function () {
        var loaded = loadInterface(failing('reachfive.users.post', { ok: true, object: {} }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result.ok).to.equal(false);
        expect(result.object).to.equal(null);
        expect(result.errorMessage).to.contain('No profile ID');
        expect(loaded.requests).to.have.length(2);
    });

    it('should fail, without logging in, when the creation answers without body', function () {
        var loaded = loadInterface(failing('reachfive.users.post', { ok: true, object: null }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result.ok).to.equal(false);
        expect(loaded.requests).to.have.length(2);
    });

    it('should fail without throwing when a service is missing from Business Manager', function () {
        var loaded = loadInterface(SUCCESS, ['reachfive.users.post']);

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: false, object: null, errorMessage: 'Service reachfive.users.post not found' });
    });

    it('should return the created profile without tkn, not refused, when the login service is missing', function () {
        var loaded = loadInterface(SUCCESS, ['reachfive.passwordlogin.post']);

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: null, loginRefused: false }, errorMessage: '' });
        expect(loaded.errors[0].slice(1)).to.deep.equal(['purse-profile', 'Service reachfive.passwordlogin.post not found']);
    });
});

describe('reachFiveInterface.signUp outside Transition mode (Full CIAM)', function () {
    var SIGNUP_ANSWER = { ok: true, object: { id: 'purse-profile', tkn: 'signup-token' } };

    it('should create the profile with the signup, as before, and return its answer', function () {
        var loaded = loadInterface({ 'reachfive.signup.post': SIGNUP_ANSWER }, [], true);

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: 'signup-token' }, errorMessage: '' });
        expect(loaded.requests.map(function (request) { return request.service; })).to.deep.equal(['reachfive.signup.post']);
        expect(loaded.requests[0].url).to.equal('https://identity.example.com/identity/v1/signup');
        expect(loaded.requests[0].body).to.deep.equal({
            client_id: 'identity-key',
            scope: 'openid profile email phone',
            data: {
                given_name: 'Jane',
                family_name: 'Doe',
                email: 'jane@example.com',
                password: 'Secret-123',
                consents: { newsletter: { granted: false, consent_type: 'opt-in' } },
                phone_number: '+33612345678'
            }
        });
    });

    it('should return the error of the signup', function () {
        var loaded = loadInterface({ 'reachfive.signup.post': { ok: false, errorMessage: 'email_already_exists' } }, [], true);

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: false, object: undefined, errorMessage: 'email_already_exists' });
    });
});

describe('reachFiveInterface.createProfile', function () {
    it('should create the profile without logging in', function () {
        var loaded = loadInterface(SUCCESS);

        var result = loaded.reachFiveInterface.createProfile('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile' }, errorMessage: '' });
        expect(loaded.requests.map(function (request) { return request.service; })).to.deep.equal([
            'reachfive.rest.auth',
            'reachfive.users.post'
        ]);
        expect(loaded.errors).to.have.length(0);
    });

    it('should return the error of the creation', function () {
        var loaded = loadInterface(failing('reachfive.users.post', { ok: false, errorMessage: 'email_already_exists' }));

        var result = loaded.reachFiveInterface.createProfile('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: false, object: null, errorMessage: 'email_already_exists' });
    });
});

describe('reachFiveInterface.passwordLogin', function () {
    it('should return the HTTP status code of a failed call', function () {
        var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: false, error: 403, errorMessage: 'login_forbidden' }));

        var result = loaded.reachFiveInterface.passwordLogin({ email: 'jane@example.com', password: 'Secret-123' });

        expect(result).to.deep.equal({
            ok: false, object: undefined, errorMessage: 'login_forbidden', errorCode: 403
        });
    });

    it('should return no error code when the call succeeds', function () {
        var loaded = loadInterface(SUCCESS);

        var result = loaded.reachFiveInterface.passwordLogin({ email: 'jane@example.com', password: 'Secret-123' });

        expect(result).to.deep.equal({
            ok: true, object: { tkn: 'one-time-token' }, errorMessage: '', errorCode: null
        });
    });
});

describe('reachFiveInterface.isLoginRefused', function () {
    var isLoginRefused = loadInterface(SUCCESS).reachFiveInterface.isLoginRefused;

    it('should not flag a successful login, or no result', function () {
        expect(isLoginRefused({ ok: true, object: { tkn: 'one-time-token' } })).to.equal(false);
        expect(isLoginRefused(null)).to.equal(false);
    });

    // The controllers call it with the result of passwordLogin, for a customer already migrated
    [
        { code: 400, error: 'invalid_request', refused: true },
        { code: 401, error: 'invalid_grant', refused: true },
        { code: 403, error: 'login_forbidden', refused: true },
        { code: 401, error: 'invalid_client', refused: false },
        { code: 403, error: 'unauthorized_client', refused: false },
        { code: 429, error: 'too_many_requests', refused: false },
        { code: 500, error: 'server_error', refused: false },
        { code: 503, error: 'temporarily_unavailable', refused: false },
        { code: 0, error: null, refused: false }
    ].forEach(function (answer) {
        it((answer.refused ? 'should' : 'should not') + ' flag as refused a login answered ' + answer.code + ' ' + answer.error, function () {
            var loaded = loadInterface(failing('reachfive.passwordlogin.post', {
                ok: false,
                error: answer.code,
                errorMessage: answer.error ? JSON.stringify({ error: answer.error }) : 'timeout'
            }));
            var loginResult = loaded.reachFiveInterface.passwordLogin({ email: 'jane@example.com', password: 'Secret-123' });

            expect(isLoginRefused(loginResult)).to.equal(answer.refused);
        });
    });

    it('should flag as refused a 4xx login whose answer is not JSON', function () {
        expect(isLoginRefused({
            ok: false, object: null, errorMessage: 'Forbidden', errorCode: 403
        })).to.equal(true);
    });
});
