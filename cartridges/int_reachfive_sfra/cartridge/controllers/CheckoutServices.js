'use strict';

var server = require('server');
server.extend(module.superModule);

var csrfProtection = require('*/cartridge/scripts/middleware/csrf');
var Transaction = require('dw/system/Transaction');
var reachfiveSettings = require('*/cartridge/models/reachfiveSettings');
var LOGGER = require('dw/system/Logger').getLogger('loginReachFive');

server.prepend(
    'LoginCustomer',
    server.middleware.https,
    csrfProtection.validateAjaxRequest,
    function (req, res, next) {
        if (reachfiveSettings.isReachFiveEnabled && reachfiveSettings.isReachFiveTransitionActive) {
            var coRegisteredCustomerForm = server.forms.getForm('coRegisteredCustomer');

            var reachfiveCache = {
                loginEmail: coRegisteredCustomerForm.email.value,
                loginPassword: coRegisteredCustomerForm.password.value
            };

            res.setViewData({ reachFiveCache: reachfiveCache });
        }
        return next();
    }
);

// The Purse Identity part runs in an append, so that its route:BeforeComplete handler runs after the one of the base
// route, which writes the JSON response: a refused login can then replace that response with an error.
server.append('LoginCustomer', function (req, res, next) {
    if (reachfiveSettings.isReachFiveEnabled && reachfiveSettings.isReachFiveTransitionActive) {
        this.on('route:BeforeComplete', function (req, res) { // eslint-disable-line no-shadow
            var viewData = res.getViewData();
            var customerLoginResult = viewData.customerLoginResult;
            var authenticatedCustomer = customerLoginResult && customerLoginResult.authenticatedCustomer;

            // No login result when the base route rejected the form before logging in
            if (customerLoginResult && !customerLoginResult.error && authenticatedCustomer) {
                var apiHelper = require('*/cartridge/scripts/helpers/reachfiveApiHelper');
                var ReachfiveSessionModel = require('*/cartridge/models/reachfiveSession');

                var email = viewData.reachFiveCache.loginEmail;
                var password = viewData.reachFiveCache.loginPassword;
                var profile = authenticatedCustomer.profile;
                var authResult;
                var errorMessagePrefix = '[CheckoutService-LoginCustomer] ReachFive profile ['
                    + email
                    + '] was not created because of:';

                var customerReachFiveProfile = apiHelper.getCustomerReachFiveExtProfile(authenticatedCustomer);
                var alreadyMigrated = !!customerReachFiveProfile;

                if (customerReachFiveProfile) {
                    errorMessagePrefix = '[CheckoutService-LoginCustomer] ReachFive profile ['
                        + email
                        + '] was not logged in because of:';

                    authResult = apiHelper.loginWithPassword(email, password);
                } else {
                    var credentialsObject = {
                        email: email,
                        password: password
                    };

                    authResult = apiHelper.signUp(credentialsObject, profile);

                    if (authResult.ok) {
                        var reachFiveProviderId = reachfiveSettings.reachFiveProviderId;

                        Transaction.wrap(function () {
                            customerReachFiveProfile = authenticatedCustomer.createExternalProfile(reachFiveProviderId, authResult.object.id);
                        });
                    }
                }

                var loginRefused = alreadyMigrated
                    ? require('*/cartridge/scripts/interfaces/reachFiveInterface').isLoginRefused(authResult)
                    : authResult.ok && authResult.object.loginRefused;

                if (loginRefused) {
                    // Purse Identity refused the login, of a customer already migrated or just after the creation of
                    // the profile: the profile stays linked, but the customer is logged out of SFCC too (see
                    // Account-Login). The error shows as a wrong password does.
                    if (!authResult.ok) {
                        LOGGER.error(errorMessagePrefix + authResult.errorMessage);
                    }
                    require('dw/customer/CustomerMgr').logoutCustomer(false);
                    require('*/cartridge/scripts/helpers/reachFiveHelper').setReachFiveConversionCookie();
                    res.json({
                        error: true,
                        fieldErrors: [],
                        serverErrors: [],
                        customerErrorMessage: require('dw/web/Resource').msg('reachfive.login.refused', 'reachfive', null),
                        // The checkout follows the redirectUrl of the base route (shipping stage) before it reads the
                        // error: without this, it would leave the customer stage and show no error.
                        redirectUrl: null
                    });
                } else if (authResult.ok) {
                    var reachfiveSession = new ReachfiveSessionModel();

                    reachfiveSession.one_time_token = authResult.object.tkn;
                } else {
                    LOGGER.error(errorMessagePrefix + authResult.errorMessage);
                }
            }

            delete viewData.reachFiveCache;
        });
    }
    return next();
});

module.exports = server.exports();
