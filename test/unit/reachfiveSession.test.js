const chai = require('chai');
const sinon = require('sinon');
var proxyquire = require('proxyquire').noCallThru();
var Encoding = require('dw-api-mock/dw/crypto/Encoding');
var Site = require('dw-api-mock/dw/system/Site');
var ReachfiveSession = proxyquire('../../cartridges/int_reachfive/cartridge/models/reachfiveSession', {
    'dw/crypto/Encoding': Encoding,
    'dw/system/Site': Site,
    'dw/system/Logger': require('dw-api-mock/dw/system/Logger')
});

// Thi is a mock of the Demandware global object
require('dw-api-mock/demandware-globals');
require('app-module-path').addPath(process.cwd() + '/cartridges');

const expect = chai.expect;

describe('ReachfiveSession', function () {
    let session;

    beforeEach(function () {
        session = {
            privacy: {}
        };
        global.session = session;
    });

    afterEach(function () {
        delete global.session;
    });

    it('should initialize session with authRespObj', function () {
        const authRespObj = {
            access_token: 'access_token',
            refresh_token: 'refresh_token',
            provider_access_token: 'provider_access_token',
            token_type: 'Bearer',
            expires_in: '3600'
        };
        // we do like this because of mocking the Encoding, see, dw/crypto/Encoding from dw-api-mock
        authRespObj.id_token = `header.${JSON.stringify(authRespObj)}.signature`;

        new ReachfiveSession(authRespObj); // eslint-disable-line no-new

        expect(session.privacy.access_token).to.equal(authRespObj.access_token);
        expect(session.privacy.refresh_token).to.equal(authRespObj.refresh_token);
        expect(session.privacy.provider_access_token).to.equal(authRespObj.provider_access_token);
    });

    it('should initialize session with authRespObj evenIf verylong googleId img', function () {
        // Test limit of 2000 for string https://salesforcecommercecloud.github.io/b2c-dev-doc/docs/current/scriptapi/html/index.html?target=class_dw_system_Session.html
        const min = 97; // ASCII Code of 'a'
        const max = 122; // ASCII Code of 'z'
        const randomChar = () => String.fromCharCode(Math.floor(Math.random() * (max - min + 1)) + min);
        const someLongString = Array.from({ length: 2000 }, (_, i) => i).map(randomChar).join('');
        const authRespObj = {
            access_token: 'access_token',
            refresh_token: 'refresh_token',
            provider_access_token: 'provider_access_token',
            token_type: 'Bearer',
            expires_in: '3600',
            picture: someLongString
        };
        // we do like this because of mocking the Encoding, see, dw/crypto/Encoding from dw-api-mock
        authRespObj.id_token = `header.${JSON.stringify(authRespObj)}.signature`;

        const reachfiveSession = new ReachfiveSession(authRespObj);

        expect(session.profile_picture).to.equal(undefined);
        expect(reachfiveSession.access_token).to.equal(authRespObj.access_token);
        expect(reachfiveSession.refresh_token).to.equal(authRespObj.refresh_token);
        expect(reachfiveSession.provider_access_token).to.equal(authRespObj.provider_access_token);
    });

    it('should split name if kakao provider and sitePref is True', function () {
        const authRespObj = {
            access_token: 'access_token',
            refresh_token: 'refresh_token',
            provider_access_token: 'provider_access_token',
            token_type: 'Bearer',
            expires_in: '3600',
            name: '최혜선',
            auth_type: 'kakaotalk'
        };
        var idToken = `header.${JSON.stringify(authRespObj)}.signature`;
        authRespObj.id_token = idToken;

        sinon.stub(Site, 'getCurrent').returns({
            ID: 'bystub',
            customPreferences: {
                isReachFiveEnableKakaoTalkNameSplit: true
            },
            getCustomPreferenceValue: (key) => {
                if (key === 'isReachFiveEnableKakaoTalkNameSplit') {
                    return true;
                }
                return 'grr';
            }
        });

        const reachfiveSession = new ReachfiveSession(authRespObj);

        Site.getCurrent.restore();

        expect(reachfiveSession.profile.given_name).to.equal('혜선');
        expect(reachfiveSession.profile.family_name).to.equal('최');
    });

    it('shouldn\'t split name if kakao provider and sitePref undifined or false', function () {
        const authRespObj = {
            access_token: 'access_token',
            refresh_token: 'refresh_token',
            provider_access_token: 'provider_access_token',
            token_type: 'Bearer',
            expires_in: '3600',
            name: '최혜선',
            auth_type: 'kakaotalk'
        };
        var idToken = `header.${JSON.stringify(authRespObj)}.signature`;
        authRespObj.id_token = idToken;

        const reachfiveSession = new ReachfiveSession(authRespObj);

        expect(reachfiveSession.profile.firstName).to.equal(undefined);
        expect(reachfiveSession.profile.lastName).to.equal(undefined);
    });

    it('should keep the one-time token until it is read once', function () {
        const reachfiveSession = new ReachfiveSession();

        reachfiveSession.one_time_token = 'one-time-token';

        expect(reachfiveSession.isOneTimeTkn()).to.equal(true);
        expect(reachfiveSession.one_time_token).to.equal('one-time-token');
        expect(reachfiveSession.isOneTimeTkn()).to.equal(false);
    });

    it('should not redirect to Purse Identity when the profile was created without one-time token', function () {
        // signUp returns `tkn: null` when the login after the creation fails.
        const reachfiveSession = new ReachfiveSession();

        reachfiveSession.one_time_token = null;

        expect(reachfiveSession.isOneTimeTkn()).to.equal(false);
    });
});
