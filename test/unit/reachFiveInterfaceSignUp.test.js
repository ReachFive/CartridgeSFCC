'use strict';

/* eslint-env mocha */
var chai = require('chai');
var proxyquire = require('proxyquire').noCallThru();

var expect = chai.expect;

var SERVICE_URLS = {
    'reachfive.rest.auth': 'https://{reach5Domain}/oauth/token',
    'reachfive.users.post': 'https://{reach5Domain}/api/v2/users',
    'reachfive.passwordlogin.post': 'https://{reach5Domain}/identity/v1/password/login'
};

/**
 * Loads reachFiveInterface with each service answering the result given for it, and records the requests.
 * @param {Object} serviceResults Result of each service call, by service name
 * @param {Array} [missingServices] Services missing from Business Manager: creating them throws
 * @returns {Object} The interface, the recorded requests and the warnings logged
 */
function loadInterface(serviceResults, missingServices) {
    var requests = [];
    var warnings = [];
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
                    error: function () { warnings.push(Array.prototype.slice.call(arguments)); }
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
            reach5Domain: 'identity.example.com',
            reach5ApiKey: 'identity-key',
            reach5ClientSecret: 'identity-secret'
        }
    });
    return { reachFiveInterface: reachFiveInterface, requests: requests, warnings: warnings };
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

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: 'one-time-token' }, errorMessage: '' });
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

    it('should never call the signup endpoint of the Identity API', function () {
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

    it('should return the created profile without token, and log a warning, when the login fails', function () {
        var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: false, errorMessage: 'unverified_identifier' }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: null }, errorMessage: '' });
        expect(loaded.warnings).to.have.length(1);
        expect(loaded.warnings[0].slice(1)).to.deep.equal(['purse-profile', 'unverified_identifier']);
        expect(JSON.stringify(loaded.warnings)).to.not.contain('Secret-123');
    });

    it('should return tkn null, and log an error, when the login answers without tkn', function () {
        var loaded = loadInterface(failing('reachfive.passwordlogin.post', { ok: true, object: { mfa_required: true } }));

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: null }, errorMessage: '' });
        expect(loaded.warnings).to.have.length(1);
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

    it('should return the created profile without tkn when the login service is missing', function () {
        var loaded = loadInterface(SUCCESS, ['reachfive.passwordlogin.post']);

        var result = loaded.reachFiveInterface.signUp('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: true, object: { id: 'purse-profile', tkn: null }, errorMessage: '' });
        expect(loaded.warnings[0].slice(1)).to.deep.equal(['purse-profile', 'Service reachfive.passwordlogin.post not found']);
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
        expect(loaded.warnings).to.have.length(0);
    });

    it('should return the error of the creation', function () {
        var loaded = loadInterface(failing('reachfive.users.post', { ok: false, errorMessage: 'email_already_exists' }));

        var result = loaded.reachFiveInterface.createProfile('jane@example.com', 'Secret-123', PROFILE);

        expect(result).to.deep.equal({ ok: false, object: null, errorMessage: 'email_already_exists' });
    });
});

describe('reachFiveInterface.filterLogMessage', function () {
    var filterLogMessage = loadInterface(SUCCESS).reachFiveInterface.filterLogMessage;

    it('should mask the password of a JSON body', function () {
        var message = filterLogMessage('{"email":"jane@example.com","password":"Se\\"cret-123","given_name":"Jane"}');

        expect(message).to.equal('{"email":"jane@example.com","password":"****","given_name":"Jane"}');
    });

    it('should mask the secrets and tokens of a JSON body', function () {
        var message = filterLogMessage('{"client_secret": "abc", "old_password":"x", "access_token":"t1", "refresh_token":"t2", "id_token":"t3", "tkn":"t4", "id":"purse-profile"}');

        expect(message).to.not.match(/abc|"x"|t1|t2|t3|t4/);
        expect(message).to.contain('"id":"purse-profile"');
    });

    it('should mask the secrets of a form body', function () {
        var message = filterLogMessage('grant_type=client_credentials&client_id=key&client_secret=abc&scope=read');

        expect(message).to.equal('grant_type=client_credentials&client_id=key&client_secret=****&scope=read');
    });

    it('should mask the password of a form body that starts with it', function () {
        expect(filterLogMessage('password=abc&email=jane')).to.equal('password=****&email=jane');
    });

    it('should leave a message without secret, or an empty one, as it is', function () {
        expect(filterLogMessage('{"id":"purse-profile"}')).to.equal('{"id":"purse-profile"}');
        expect(filterLogMessage('')).to.equal('');
        expect(filterLogMessage(null)).to.equal(null);
    });

    it('should be the log filter of every service it configures', function () {
        var callbacks;
        var reachFiveInterface = proxyquire('../../cartridges/int_reachfive/cartridge/scripts/interfaces/reachFiveInterface', {
            'dw/svc/LocalServiceRegistry': {
                createService: function (serviceName, serviceCallbacks) {
                    callbacks = serviceCallbacks;
                    return {
                        setRequestMethod: function () {},
                        call: function () { return { ok: false, errorMessage: 'stop' }; }
                    };
                }
            },
            'dw/web/URLUtils': {},
            'dw/system/Logger': { getLogger: function () { return { error: function () {} }; } },
            'dw/customer/CustomerMgr': {},
            'dw/system/Site': {},
            'dw/crypto/Encoding': {},
            'dw/util/Bytes': {},
            '~/cartridge/scripts/helpers/reachFiveHelper': {},
            '*/cartridge/models/reachfiveSettings': {}
        });

        reachFiveInterface.passwordLogin({ email: 'jane@example.com', password: 'Secret-123' });

        expect(callbacks.filterLogMessage('{"password":"Secret-123"}')).to.equal('{"password":"****"}');
    });
});
