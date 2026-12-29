'use strict';

/**
 * The API provides the operation to let developers handle the profile lifecycle. In order to use the API you have to obtain a long lived access token
 * Documentation here : https://developers.reach5.co/en/api-rest
 * */

/* eslint-disable no-use-before-define */
/* eslint-disable indent */

/**
 * API Includes
 * */
var LocalServiceRegistry = require('dw/svc/LocalServiceRegistry');
var URLUtils = require('dw/web/URLUtils');
var Logger = require('dw/system/Logger');

/**
 * Script Modules
 */
var reachFiveHelper = require('~/cartridge/scripts/helpers/reachFiveHelper');
var reachfiveSettings = require('*/cartridge/models/reachfiveSettings');

/**
 * Constructs and configures a service with a callback.
 * @param {string} serviceName Service Name
 * @param {Object} [substObj] Replaceable value object
 * @returns {dw.svc.HTTPService} Service Object
 */
function configureService(serviceName, substObj) {
    return LocalServiceRegistry.createService(serviceName, {
        createRequest: function (svc, params) {
            svc.setAuthentication('NONE');
            svc.addHeader('Content-type', 'application/json');
            svc.addHeader('charset', 'UTF-8');

            var svcUrl = svc.configuration.credential.URL;

            if (svcUrl) {
                svcUrl = svcUrl.replace('{reach5Domain}', reachfiveSettings.reach5Domain);

                if (substObj && Object.keys(substObj).length !== 0) {
                    Object.keys(substObj).forEach(function (key) {
                        if (String.prototype.indexOf.call(svcUrl, '{' + key + '}') !== -1) {
                            svcUrl = svcUrl.replace('{' + key + '}', substObj[key]);
                        } else {
                            // A value without a placeholder is a query parameter, such as the `fields` of
                            // `GET /api/v2/users/{user_id}`, whose URL has no `?`.
                            var separator = String.prototype.indexOf.call(svcUrl, '?') === -1 ? '?' : '&';
                            svcUrl += separator + key + '=' + encodeURIComponent(substObj[key]);
                        }
                    });
                }

                svc.setURL(svcUrl);
            }

            var jsonArgs = JSON.stringify(params);
            return jsonArgs;
        },
        parseResponse: function (svc, client) {
            // A deletion answers 204, without a body.
            if (client.statusCode === 204) {
                return null;
            }
            var jsonResponse = client.text;
            var objResponse = JSON.parse(jsonResponse);
            return objResponse;
        },
        filterLogMessage: filterLogMessage
    });
}

/**
 * Masks the secrets of a request or a response in the communication log of the services, which shows the bodies on
 * the instances where it is enabled: passwords, client secrets, authorization codes and tokens. The fields are matched
 * by the end of their name, so that a new token or password field is masked too: `password`, `old_password`,
 * `client_secret`, `access_token`, `provider_access_token`, `refresh_token`, `id_token`, and also `tkn` and `code`.
 * The personal data stay readable: they are needed to diagnose a call, and are not credentials.
 * @param {string} message Log message
 * @returns {string} The message without the secrets
 */
function filterLogMessage(message) {
    if (!message) {
        return message;
    }
    var secretKey = '(?:[A-Za-z_]*(?:password|secret|token)|tkn|code)';
    return String(message)
        // JSON body: "password":"..."
        .replace(new RegExp('("' + secretKey + '"\\s*:\\s*")(?:[^"\\\\]|\\\\.)*"', 'g'), '$1****"')
        // Form body or query string: password=...
        .replace(new RegExp('((?:^|[&?\\s])' + secretKey + '=)[^&\\s]*', 'g'), '$1****');
}

/**
 * @description Merge 2 objects in one result with overriding
 * @param {Object} obj1 - first redefinable object to merge
 * @param {Object} obj2 = second object to merge
 * @returns {Object} result of the merging
 */
function mergeObjects(obj1, obj2) {
    var result = obj1;
    var keys = Object.keys(obj2);

    keys.forEach(function (key) {
        result[key] = obj2[key];
    });

    return result;
}

/**
 * @function
 * @description Call Service Registry ReachFive. This method is not exposed
 * @return {string} response.auth.accessToken
 * */
/* function generateToken() {
    var requestParams = {
        grant_type: 'client_credentials',
        client_id: reachFiveHelper.getReachFiveApiKey(),
        client_secret: reachFiveHelper.getReachFiveClientSecret()
    };
    // Service Call
    var service = configureService('reachfive.rest.auth');
    var result = service.call(requestParams);
    return result.object.access_token;
} */

/**
 * @function
 * @description Get an access token with the client credentials of the ReachFive API key
 * @return {string|null} The access token, or null if the token call fails
 * */
function generateToken() {
    var requestObj = {
        grant_type: 'client_credentials',
        client_id: reachFiveHelper.getReachFiveApiKey(),
        client_secret: reachFiveHelper.getReachFiveClientSecret()
    };
    var result = oauthToken(requestObj);
    return (result.ok && result.object) ? result.object.access_token : null;
}

/**
 * @function
 * @description Call Service to have access_token for management API
 * @return {Object} result Obj with ok, object (the token response), token (the access token) and errorMessage
 * */
function generateTokenForManagementAPI() {
    var requestObj = {
        grant_type: 'client_credentials',
        client_id: reachFiveHelper.getReachFiveManagementApiKey(),
        client_secret: reachFiveHelper.getReachFiveManagementClientSecret(),
        scope: reachFiveHelper.getReachFiveManagementScope()
    };
    var result = oauthToken(requestObj);
    // Callers send `result.token` as the Bearer token of Management API requests.
    result.token = result.object && result.object.access_token;
    return result;
}

/**
 * @function
 * @description Call Service Registry ReachFive. This method is not exposed
 * @param {Object} customFields Custom Fields
 * @return {string} response.auth.accessToken
 * */
function exchangeAuthorizationCodeForIDToken(customFields) {
    var requestObj = {
        code: customFields.code,
        client_id: reachFiveHelper.getReachFiveApiKey(),
        client_secret: reachFiveHelper.getReachFiveClientSecret(),
        grant_type: 'authorization_code',
        return_provider_token: reachfiveSettings.isReachFiveReturnProviderToken,
        redirect_uri: customFields.redirectUrl || URLUtils.https('ReachFiveController-CallbackReachFiveRequest').toString()
    };
    return oauthToken(requestObj).object;
}

/**
 * @function
 * @description Retrieve new access_token with refresh_token
 * @param {Object} refreshToken Refresh token
 * @return {Object} response.auth.accessToken
 * */
function retrieveAccessTokenWithRefresh(refreshToken) {
    var requestObj = {
        client_id: reachFiveHelper.getReachFiveApiKey(),
        client_secret: reachFiveHelper.getReachFiveClientSecret(),
        grant_type: 'refresh_token',
        refresh_token: refreshToken
    };
    return oauthToken(requestObj);
}

/**
 * @function
 * @description Call Service to trigger the verification email sending
 * @param {string} managementToken Management API token
 * @param {string} reachFiveExternalID ReachFive external profile ID
 * @return {Object} Result Obj which contains response result with errorMessage if error
 * */
function sendVerificationEmail(managementToken, reachFiveExternalID) {
    var service = configureService('reachfive.verifyemail.post', { user_id: reachFiveExternalID });
    service.addHeader('Authorization', 'Bearer ' + managementToken);

    var serviceResult = service.call();
    var result = {
        ok: serviceResult.ok,
        errorMessage: (!serviceResult.ok) ? serviceResult.error + ' ' + serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Call Service to trigger the verification phone sending
 * @param {string} managementToken Management API token
 * @param {string} reachFiveExternalID ReachFive external profile ID
 * @return {Object} Result Obj which contains response result with errorMessage if error
 * */
function sendVerificationPhone(managementToken, reachFiveExternalID) {
    var service = configureService('reachfive.verifyphone.post', { user_id: reachFiveExternalID });
    service.addHeader('Authorization', 'Bearer ' + managementToken);

    var serviceResult = service.call();
    var result = {
        ok: serviceResult.ok,
        errorMessage: (!serviceResult.ok) ? serviceResult.error + ' ' + serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Call Service to update ReachFive profile
 * @param {Object} requestObj Request Object with new login
 * @return {Object} Result Obj which contains response result with errorMessage if error
 * */
function updateEmail(requestObj) {
    var service = configureService('reachfive.updateemail.post');
    service.setRequestMethod('POST');
    service.addHeader('Authorization', 'Bearer ' + session.privacy.access_token);

    var serviceResult = service.call(requestObj);
    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Call Service to update ReachFive phone
 * @param {Object} requestObj Request Object with new login
 * @return {Object} Result Obj which contains response result with errorMessage if error
 * */
function updatePhone(requestObj) {
    var service = configureService('reachfive.updatephone.post');
    service.setRequestMethod('POST');
    service.addHeader('Authorization', 'Bearer ' + session.privacy.access_token);

    var serviceResult = service.call(requestObj);
    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Call Service to update ReachFive profile
 * @param {Object} requestObj Request Object with profile data
 * @param {string} managementToken Management API token
 * @param {string} reachFiveExternalID Reach Five external profile ID
 * @return {Object} Result Obj which contains response result with errorMessage if error
 * */
 function updateProfile(requestObj, managementToken, reachFiveExternalID) {
    var service = configureService('reachfive.updateprofile.put', { user_id: reachFiveExternalID });
    service.setRequestMethod('PUT');
    service.addHeader('Authorization', 'Bearer ' + managementToken);

    var serviceResult = service.call(requestObj);
    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.error + ' ' + serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Call Service to update ReachFive profile by Identity API
 * @param {Object} requestObj Request Object with profile data
 * @return {Object} Result Obj which contains response result with errorMessage if error
 * */
 function updateProfileIdentityAPI(requestObj) {
    var service = configureService('reachfive.update.profile.post');
    service.setRequestMethod('POST');
    service.addHeader('Authorization', 'Bearer ' + session.privacy.access_token);

    var serviceResult = service.call(requestObj);
    var servResObject;

    try {
        servResObject = JSON.parse(serviceResult.errorMessage);
    } catch (error) {
        servResObject = serviceResult.object;
    }

    var result = {
        ok: serviceResult.ok,
        object: servResObject,
        errorMessage: (!serviceResult.ok) ? serviceResult.error + ' ' + serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Call Service to get ReachFive profile info
 * @param {string} profileFields Comma separated profile user fields
 * @return {Object} Result Obj which contains response result or errorMessage if error
 * */
function getUserProfile(profileFields) {
    var service = configureService('reachfive.userinfo.get', { profile_fields: profileFields });
    service.setRequestMethod('GET');
    service.addHeader('Authorization', 'Bearer ' + session.privacy.access_token);

    var serviceResult = service.call();
    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.error + ' ' + serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Creates the Purse Identity profile of a customer that SFCC has just authenticated or registered.
 *
 * The profile is created with the Management API, not with `POST /identity/v1/signup`: the signup endpoint can then
 * be closed on every first-party Identity client of the account, so that nobody can create a profile with the email of
 * an SFCC customer who is not migrated yet, then link it to that customer through the callback.
 *
 * It never throws, a service missing from Business Manager included: the customer is already logged in on SFCC.
 * @param {string} login - customer login name
 * @param {string} password - customer password
 * @param {Object} profile - Customer profile
 * @return {Object} Result Obj: `object.id` holds the profile ID, `errorMessage` the error when the profile was not
 * created
 * */
function createProfile(login, password, profile) {
    try {
        var managementToken = generateTokenForManagementAPI();
        if (!managementToken.ok) {
            return { ok: false, object: null, errorMessage: managementToken.errorMessage };
        }

        var userData = {
            given_name: profile.firstName,
            family_name: profile.lastName,
            email: login,
            // In clear text: Purse Identity applies the password policy of the account, then hashes it.
            password: password,
            consents: {
                newsletter: {
                    granted: false,
                    consent_type: 'opt-in'
                }
            }
        };

        if (profile && profile.phoneHome) {
            userData.phone_number = profile.phoneHome;
        }

        var service = configureService('reachfive.users.post', { fields: 'id' });
        var createResult = callManagementService(service, 'POST', managementToken.token, userData);
        if (!createResult.ok) {
            return { ok: false, object: null, errorMessage: createResult.errorMessage };
        }
        if (!createResult.object || !createResult.object.id) {
            return { ok: false, object: null, errorMessage: 'No profile ID in the response of POST /api/v2/users' };
        }

        return { ok: true, object: { id: createResult.object.id }, errorMessage: '' };
    } catch (e) {
        return { ok: false, object: null, errorMessage: e.message };
    }
}

/**
 * Errors of Purse Identity that come from the configuration of the cartridge, not from a rule of the account: the
 * Identity client is unknown, or is not a first-party client.
 */
var CONFIGURATION_ERRORS = ['invalid_client', 'unauthorized_client'];

/**
 * @function
 * @description Tells whether Purse Identity refused a login with a rule of the account, such as an Access Control
 * rule, the login of unverified identifiers forbidden, a captcha or a suspended profile: an HTTP 4xx answer, except
 * 429 (rate limit) and the errors of the configuration of the cartridge (`invalid_client`, `unauthorized_client`),
 * which would refuse every customer. A 5xx answer, a timeout or a missing service is an outage, not a refusal.
 * @param {Object} loginResult - Result of `passwordLogin`
 * @return {boolean} True when Purse Identity refused the login
 * */
function isLoginRefused(loginResult) {
    if (!loginResult || loginResult.ok) {
        return false;
    }
    var code = loginResult.errorCode;
    if (!(code >= 400 && code < 500) || code === 429) {
        return false;
    }
    var error = null;
    try {
        error = JSON.parse(loginResult.errorMessage).error;
    } catch (e) {
        // Not a JSON answer of Purse Identity: the HTTP code alone decides
    }
    return CONFIGURATION_ERRORS.indexOf(error) === -1;
}

/**
 * @function
 * @description Creates the Purse Identity profile of a customer with the signup (`POST /identity/v1/signup`), which
 * returns the one-time token too. Used outside Transition mode only, where the signup stays open.
 * @param {string} login - customer login name
 * @param {string} password - customer password
 * @param {Object} profile - Customer profile
 * @return {Object} Result Obj which contains response result or errorMessage if error
 * */
function signUpWithIdentityApi(login, password, profile) {
    var requestParams = {
        client_id: reachfiveSettings.reach5ApiKey,
        scope: 'openid profile email phone',
        data: {
            given_name: profile.firstName,
            family_name: profile.lastName,
            email: login,
            password: password,
            consents: {
                newsletter: {
                    granted: false,
                    consent_type: 'opt-in'
                }
            }
        }
    };

    if (profile && profile.phoneHome) {
        requestParams.data.phone_number = profile.phoneHome;
    }

    var service = configureService('reachfive.signup.post');
    service.setRequestMethod('POST');

    var serviceResult = service.call(requestParams);

    return {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : ''
    };
}

/**
 * @function
 * @description Creates the Purse Identity profile of a customer that SFCC has just authenticated or registered, and
 * gets the one-time token that opens the Purse Identity session.
 *
 * In Transition mode, the profile is created with the Management API (see `createProfile`), then the customer is
 * logged in: the signup can then be closed on the account. Purse Identity treats this login as a plain login, not as a
 * login after signup. When it fails, the profile is still created and returned, without `tkn`, so that it is linked to
 * the customer. `loginRefused` then tells the caller whether Purse Identity refused the login with a rule of the
 * account (see `isLoginRefused`), or could not be reached.
 *
 * Outside Transition mode (Full CIAM), the signup stays open and is used as before.
 * @param {string} login - customer login name
 * @param {string} password - customer password
 * @param {Object} profile - Customer profile
 * @return {Object} Result Obj: `object.id` holds the profile ID, `object.tkn` the one-time token, or null when the
 * login failed, `object.loginRefused` whether Purse Identity refused that login (Transition mode), `errorMessage` the
 * error when the profile was not created
 * */
function signUp(login, password, profile) {
    if (!reachfiveSettings.isReachFiveTransitionActive) {
        return signUpWithIdentityApi(login, password, profile);
    }

    var createResult = createProfile(login, password, profile);
    if (!createResult.ok) {
        return createResult;
    }

    var profileId = createResult.object.id;
    var loginResult;
    try {
        loginResult = passwordLogin({ email: login, password: password });
    } catch (e) {
        loginResult = { ok: false, object: null, errorMessage: e.message };
    }

    var tkn = (loginResult.ok && loginResult.object && loginResult.object.tkn) || null;
    if (!tkn) {
        Logger.getLogger('loginReachFive').error('[reachFiveInterface.signUp] Purse Identity profile {0} was created, but the login that follows failed: {1}', profileId, loginResult.errorMessage || 'no tkn in the response');
    }

    return {
        ok: true,
        object: { id: profileId, tkn: tkn, loginRefused: !tkn && isLoginRefused(loginResult) },
        errorMessage: ''
    };
}

/**
 * Update Reach Five password for account.
 * @param {string} email customer mail
 * @param {string} newPassword new customer password
 * @param {string} oldPassword old customer password
 * @param {string} clientId Api client Id
 * @returns {Object} Service Object
 */
function updatePassword(email, newPassword, oldPassword, clientId) {
    var requestParams = {
        client_id: clientId || reachFiveHelper.getReachFiveApiKey(),
        email: email,
        password: newPassword,
        old_password: oldPassword
    };

    // Service Call
    var service = configureService('reachfive.updatepassword.post');
    service.setRequestMethod('POST');
    service.addHeader('Authorization', 'Bearer ' + session.privacy.access_token);

    var serviceResult = service.call(requestParams);

    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Retrieve an access token (authorization code flow)
 * @param {Object} requestObj Object with request fields
 * @return {Object} result Obj which contains response.auth.accessToken or errorMessage
 * */
function oauthToken(requestObj) {
    var requestParams = {
        client_id: reachfiveSettings.reach5ApiKey,
        client_secret: reachfiveSettings.reach5ClientSecret
    };

    var keys = Object.keys(requestObj);

    if (keys.length) {
        keys.forEach(function (key) {
            requestParams[key] = requestObj[key];
        });
    }

    // Service Call
    var service = configureService('reachfive.rest.auth');
    var serviceResult = service.call(requestParams);

    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @description User logs in with a password
 * @param {Object} requestFields request fields object
 * @returns {Object} request result, with `errorCode` the HTTP status code when the call failed
 */
function passwordLogin(requestFields) {
    var baseFields = {
        client_id: reachfiveSettings.reach5ApiKey
    };

    var requestObj = mergeObjects(baseFields, requestFields);

    var service = configureService('reachfive.passwordlogin.post');
    service.setRequestMethod('POST');

    var serviceResult = service.call(requestObj);

    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : '',
        // HTTP status code of the failed call, to tell a refusal of Purse Identity from an outage
        errorCode: (!serviceResult.ok) ? serviceResult.error : null
    };

    return result;
}

/**
 * @function
 * @description Delete the user on Reachfive
 * @param {Object} customer Customer
 * @return {Object} request result
 */
function deleteUser(customer) {
    var managementToken = generateTokenForManagementAPI();
    if (!managementToken.ok) {
        return { ok: false, errorMessage: managementToken.errorMessage };
    }

    var clientId = reachFiveHelper.getReachFiveExternalID(customer);
    if (clientId) {
        var service = configureService('reachfive.deleteuser', { user_id: clientId });
        service.setRequestMethod('DELETE');
        service.addHeader('Authorization', 'Bearer ' + managementToken.token);

        var serviceResult = service.call();
        var result = {
            ok: serviceResult.ok,
            errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : null
        };
        return result;
    }
    return null;
}

/**
 * @function
 * @description get reachfive user fields
 * @param {string} clientId Client ID
 * @return {Object} request result
 */
function getUserFields(clientId) {
    var managementTokenObj = generateTokenForManagementAPI();
    if (!clientId || !managementTokenObj.ok) {
        return { ok: false, errorMessage: 'Missing userId or failed to obtain management token' };
    }

    var managementToken = managementTokenObj.token;
    var service = configureService('reachfive.getuser', { user_id: clientId });
    service.setRequestMethod('GET');
    service.addHeader('Authorization', 'Bearer ' + managementToken);
    service.addHeader('Content-type', 'application/json');

    var serviceResult = service.call();
    var result = {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : ''
    };

    return result;
}

/**
 * @function
 * @description Calls a Management API service with a Management API token
 * @param {dw.svc.HTTPService} service Service to call
 * @param {string} method HTTP method
 * @param {string} managementToken Management API token
 * @param {Object} [body] Request body
 * @return {Object} request result
 */
function callManagementService(service, method, managementToken, body) {
    service.setRequestMethod(method);
    service.addHeader('Authorization', 'Bearer ' + managementToken);

    var serviceResult = service.call(body);

    return {
        ok: serviceResult.ok,
        object: serviceResult.object,
        errorMessage: (!serviceResult.ok) ? serviceResult.errorMessage : ''
    };
}

/**
 * @function
 * @description Gets fields of a Purse Identity profile with the Management API
 * @param {string} managementToken Management API token
 * @param {string} userId Purse Identity profile ID
 * @param {string} fields Fields to return, such as `has_password,identities{user_id,provider}`
 * @return {Object} request result
 */
function getManagementUser(managementToken, userId, fields) {
    var service = configureService('reachfive.getuser', { user_id: userId, fields: fields });
    return callManagementService(service, 'GET', managementToken);
}

/**
 * @function
 * @description Merges two Purse Identity profiles with the Management API. The first profile is kept,
 * and receives the identities of the second one.
 * @param {string} managementToken Management API token
 * @param {string} userId Purse Identity profile kept
 * @param {string} mergedUserId Purse Identity profile merged into it
 * @param {string} fields Fields of the merged profile to return, such as `id,identities{user_id,provider}`
 * @return {Object} request result
 */
function mergeManagementUsers(managementToken, userId, mergedUserId, fields) {
    var service = configureService('reachfive.mergeusers.post', { user_id1: userId, user_id2: mergedUserId, fields: fields });
    // The profiles are in the URL, so the JSON body is empty.
    return callManagementService(service, 'POST', managementToken, {});
}
/* Expose Methods */
exports.generateTokenForManagementAPI = generateTokenForManagementAPI;
exports.exchangeAuthorizationCodeForIDToken = exchangeAuthorizationCodeForIDToken;
exports.retrieveAccessTokenWithRefresh = retrieveAccessTokenWithRefresh;
exports.generateToken = generateToken;
exports.updateEmail = updateEmail;
exports.updatePhone = updatePhone;
exports.updateProfile = updateProfile;
exports.updateProfileIdentityAPI = updateProfileIdentityAPI;
exports.sendVerificationEmail = sendVerificationEmail;
exports.getUserProfile = getUserProfile;
exports.createProfile = createProfile;
exports.isLoginRefused = isLoginRefused;
exports.signUp = signUp;
exports.updatePassword = updatePassword;
exports.oauthToken = oauthToken;
exports.passwordLogin = passwordLogin;
exports.deleteUser = deleteUser;
exports.getUserFields = getUserFields;
exports.getManagementUser = getManagementUser;
exports.mergeManagementUsers = mergeManagementUsers;
exports.filterLogMessage = filterLogMessage;
exports.sendVerificationPhone = sendVerificationPhone;
