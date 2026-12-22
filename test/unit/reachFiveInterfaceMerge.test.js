'use strict';

/* eslint-env mocha */
var chai = require('chai');
var proxyquire = require('proxyquire').noCallThru();

var expect = chai.expect;

describe('reachFiveInterface.mergeManagementUsers', function () {
    it('should POST to the merge URL of the two profiles, with the fields to return', function () {
        var request = { headers: {} };
        var reachFiveInterface = proxyquire('../../cartridges/int_reachfive/cartridge/scripts/interfaces/reachFiveInterface', {
            'dw/svc/LocalServiceRegistry': {
                createService: function (serviceName, callbacks) {
                    var svc = {
                        configuration: { credential: { URL: 'https://{reach5Domain}/api/v2/users/{user_id1}/merge/{user_id2}' } },
                        addHeader: function (name, value) { request.headers[name] = value; },
                        setURL: function (url) { request.url = url; },
                        setRequestMethod: function (method) { request.method = method; },
                        setAuthentication: function () {},
                        call: function (body) {
                            request.service = serviceName;
                            request.body = callbacks.createRequest(svc, body);
                            return { ok: true, object: { id: 'original-profile' } };
                        }
                    };
                    return svc;
                }
            },
            'dw/web/URLUtils': {},
            'dw/system/Logger': { getLogger: function () { return { warn: function () {} }; } },
            'dw/customer/CustomerMgr': {},
            'dw/system/Site': {},
            'dw/crypto/Encoding': {},
            'dw/util/Bytes': {},
            '~/cartridge/scripts/helpers/reachFiveHelper': {},
            '*/cartridge/models/reachfiveSettings': { reach5Domain: 'identity.example.com' }
        });

        var result = reachFiveInterface.mergeManagementUsers('management-token', 'original-profile', 'social-profile', 'id,identities{user_id,provider}');

        expect(result.ok).to.equal(true);
        expect(request.service).to.equal('reachfive.mergeusers.post');
        expect(request.method).to.equal('POST');
        expect(request.url).to.equal('https://identity.example.com/api/v2/users/original-profile/merge/social-profile'
            + '?fields=' + encodeURIComponent('id,identities{user_id,provider}'));
        expect(request.headers.Authorization).to.equal('Bearer management-token');
        expect(request.body).to.equal('{}');
    });
});
