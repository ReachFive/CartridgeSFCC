'use strict';

/* eslint-env mocha */
var chai = require('chai');
var proxyquire = require('proxyquire').noCallThru();

var expect = chai.expect;

/**
 * Loads reachFiveInterface, recording the callbacks of the services it creates.
 * @returns {Object} The interface and the callbacks of each service, by service name
 */
function loadInterface() {
    var callbacks = {};
    var reachFiveInterface = proxyquire('../../cartridges/int_reachfive/cartridge/scripts/interfaces/reachFiveInterface', {
        'dw/svc/LocalServiceRegistry': {
            createService: function (serviceName, serviceCallbacks) {
                callbacks[serviceName] = serviceCallbacks;
                return {
                    setRequestMethod: function () {},
                    addHeader: function () {},
                    call: function () {
                        // The token call succeeds, so that the profile creation reaches its own service.
                        if (serviceName === 'reachfive.rest.auth') {
                            return { ok: true, object: { access_token: 'management-token' } };
                        }
                        return { ok: false, errorMessage: 'stop' };
                    }
                };
            }
        },
        'dw/web/URLUtils': { https: function () { return 'https://storefront/callback'; } },
        'dw/system/Logger': { getLogger: function () { return { error: function () {} }; } },
        '~/cartridge/scripts/helpers/reachFiveHelper': {
            getReachFiveApiKey: function () { return 'key'; },
            getReachFiveClientSecret: function () { return 'secret'; },
            getReachFiveManagementApiKey: function () { return 'key'; },
            getReachFiveManagementClientSecret: function () { return 'secret'; },
            getReachFiveManagementScope: function () { return 'manage:users'; }
        },
        '*/cartridge/models/reachfiveSettings': {}
    });
    return { reachFiveInterface: reachFiveInterface, callbacks: callbacks };
}

var filterLogMessage = loadInterface().reachFiveInterface.filterLogMessage;

// Every credential that the services of reachFiveInterface send or receive.
var SECRET_FIELDS = {
    password: 'profile creation (POST /api/v2/users), password login, password grant, password update',
    old_password: 'password update',
    client_secret: 'every /oauth/token call',
    code: 'authorization code exchange',
    access_token: '/oauth/token response',
    provider_access_token: '/oauth/token response, with return_provider_token',
    refresh_token: '/oauth/token request and response',
    id_token: '/oauth/token response',
    tkn: 'password login response'
};

// Fields needed to diagnose a call, which must stay readable.
var READABLE_FIELDS = ['id', 'email', 'given_name', 'phone_number', 'postal_code', 'client_id', 'grant_type', 'scope',
    'token_type', 'expires_in', 'redirect_uri', 'consent_type', 'error', 'error_message_key', 'error_description'];

describe('reachFiveInterface.filterLogMessage', function () {
    Object.keys(SECRET_FIELDS).forEach(function (field) {
        it('should mask `' + field + '` in a JSON body (' + SECRET_FIELDS[field] + ')', function () {
            var message = filterLogMessage('{"id":"purse-profile","' + field + '":"S3cr3t-value"}');

            expect(message).to.equal('{"id":"purse-profile","' + field + '":"****"}');
        });

        it('should mask `' + field + '` in a form body (' + SECRET_FIELDS[field] + ')', function () {
            var message = filterLogMessage('grant_type=x&' + field + '=S3cr3t-value&scope=openid');

            expect(message).to.equal('grant_type=x&' + field + '=****&scope=openid');
        });
    });

    it('should mask a credential field added later, by the end of its name', function () {
        var message = filterLogMessage('{"provider_refresh_token":"a","new_password":"b","api_secret":"c"}');

        expect(message).to.equal('{"provider_refresh_token":"****","new_password":"****","api_secret":"****"}');
    });

    it('should leave readable the fields needed to diagnose a call', function () {
        var body = {};
        READABLE_FIELDS.forEach(function (field) { body[field] = 'value-of-' + field; });
        var message = JSON.stringify(body);

        expect(filterLogMessage(message)).to.equal(message);
    });

    it('should mask a JSON value holding escaped quotes, with spaces around the colon', function () {
        var message = filterLogMessage('{"password" : "Se\\"cret", "email":"jane@example.com"}');

        expect(message).to.equal('{"password" : "****", "email":"jane@example.com"}');
    });

    it('should mask a form body that starts with a secret, and a query string', function () {
        expect(filterLogMessage('password=abc&email=jane')).to.equal('password=****&email=jane');
        expect(filterLogMessage('https://identity/callback?code=abc&state=xyz')).to.equal('https://identity/callback?code=****&state=xyz');
    });

    it('should mask every occurrence, in a message holding the request and the response', function () {
        var message = filterLogMessage('{"password":"a"} {"tkn":"b","access_token":"c"}');

        expect(message).to.equal('{"password":"****"} {"tkn":"****","access_token":"****"}');
    });

    it('should leave an empty message as it is', function () {
        expect(filterLogMessage('')).to.equal('');
        expect(filterLogMessage(null)).to.equal(null);
        expect(filterLogMessage(undefined)).to.equal(undefined);
    });

    it('should be the log filter of the services of the interface', function () {
        var loaded = loadInterface();

        loaded.reachFiveInterface.createProfile('jane@example.com', 'S3cr3t', { firstName: 'Jane', lastName: 'Doe' });
        loaded.reachFiveInterface.passwordLogin({ email: 'jane@example.com', password: 'S3cr3t' });
        loaded.reachFiveInterface.oauthToken({ grant_type: 'authorization_code', code: 'abc' });

        expect(loaded.callbacks['reachfive.users.post'].filterLogMessage('{"email":"jane@example.com","password":"S3cr3t"}')).to.equal('{"email":"jane@example.com","password":"****"}');
        expect(loaded.callbacks['reachfive.passwordlogin.post'].filterLogMessage('{"password":"S3cr3t"}')).to.equal('{"password":"****"}');
        expect(loaded.callbacks['reachfive.rest.auth'].filterLogMessage('code=abc&client_secret=def')).to.equal('code=****&client_secret=****');
    });
});
