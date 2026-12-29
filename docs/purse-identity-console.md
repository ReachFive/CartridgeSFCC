# Purse Identity console

The cartridges use one Purse Identity account. Its domain, `<account>.reach5.net`, goes in the `reach5Domain` site
preference. In the examples below, `<storefront>` is the storefront host as the browser sees it after the SFCC
redirects, for example `abcd-001.my.commercecloud.salesforce.com`, and `<site>` is the site ID, such as `RefArch`.

## Identity client

The browser SDK and the storefront server share this client: `reach5ApiKey` and `reach5ClientSecret`.

| Setting | Value |
|---|---|
| Type | First-party Identity client |
| Token Endpoint Authentication Method | `Post`: the server sends the secret in the body of `/oauth/token` |
| Scopes | `openid`, `profile`, `email`, `phone`, `full_write`, `offline_access` |
| Allowed Origins (CORS) | `https://<storefront>` |
| Allowed Callback URLs | `https://<storefront>/on/demandware.store/Sites-<site>-Site/<locale>/ReachFiveController-CallbackReachFiveRequest`<br>`https://<storefront>/on/demandware.store/Sites-<site>-Site/<locale>/Login-Show` (link of the password reset email) |
| Enable Refresh Tokens | on: the cartridge renews the session with `grant_type=refresh_token` |
| Disable ROPC flow | off: `Account-SaveProfileSocialReachfive` uses `grant_type=password` |
| Enforce scope | off: that password grant asks for a `test` scope, which an enforced scope may refuse |

`offline_access` is required: without it, no refresh token is issued, and the logs show `Check reachfive client
preferences scope for "offline_access"`.

## Management client

The storefront server calls the Management API with this client: `reach5ManagementApiKey`,
`reach5ManagementClientSecret` and `reach5ManagementScope`. It creates the profile of an SFCC customer on Purse
Identity (see [Transition mode](#transition-mode)), and runs the account link form, profile updates, verification
emails, user deletion and the synchronization jobs. Login does not use it.

| Setting | Value |
|---|---|
| Type | Management client |
| Token Endpoint Authentication Method | `Post` |
| Permissions | `read:users`, `manage:users` |
| Allowed Origins, Allowed IP addresses | empty: only the storefront server calls it |

`reach5ManagementScope` holds the same permissions, separated by a space: `read:users manage:users`.

## Transition mode

With **ReachFive Transition mode** on `Yes` ([Site preferences](business-manager.md#site-preferences)), SFCC stays the
primary system: the cartridge creates the Purse Identity profile of an SFCC customer when SFCC authenticates or
registers them. It creates the profile with the Management API (`POST /api/v2/users`, with the password), then logs
the customer in (`POST /identity/v1/password/login`) to open the Purse Identity session. It never calls
`POST /identity/v1/signup` in Transition mode. Outside Transition mode (Full CIAM), the profile of an SFCC customer is
still created with the signup, which stays open.

| Route | Creation | Login that follows |
|---|---|---|
| `Account-Login` (SFRA), when **ReachFive Login utilities** is `Yes` | first login of a customer not linked yet | yes, by the server |
| `Account-SubmitRegistration` (SFRA), in Transition mode | registration form | yes, by the server |
| `CheckoutServices-LoginCustomer` (SFRA), in Transition mode | login at checkout | yes, by the server |
| `Order-CreateAccount` (SFRA) | account creation after an order | no |
| `ReachFiveController-AjaxLogin` and `-AjaxSignUp` (SiteGenesis) | login and registration forms | yes, by the browser |

The account must then forbid the email and password signup, or anyone could create a profile with the email of an SFCC
customer who is not migrated yet, and the callback would link it to that customer:

- **Signup closed on every first-party Identity client of the account**, not only on the client of the cartridge: a
  profile created through another client can be used on this storefront too. Set the `password` method of their
  authentication policy to `login_only`. Until that policy is enforced on the account, configure on the signup a
  captcha that can never be solved. The password login stays allowed, and the Management API is not affected.
- **No channel of the account in Full CIAM** while one is in Transition mode: Full CIAM needs the signup. All the
  channels of the account move from Transition mode to Full CIAM together. A channel where the cartridge is disabled
  is not affected.
- **Widget without signup**: keep `allowSignup: false` in the `load-social-connect-login` preference, its default
  value.
- **Management client** with the `manage:users` permission (see [Management client](#management-client)).
- **`newsletter` consent**: the cartridge creates the profile with a `newsletter` consent (`granted: false`), as the
  former signup did, and Purse Identity rejects a consent the account does not define. Enable the **Consents** feature
  of the account, and create an opt-in consent with the `newsletter` key.

Consequences:

- The password must follow the password policy of the account. When it does not, the profile is not created: the
  customer is logged in on SFCC only, and the creation is tried again at their next login.
- Purse Identity sends no signup email (welcome or verification): SFCC stays the primary system and sends its own. The
  signup email of Purse Identity becomes available when the account moves to Full CIAM.
- Purse Identity emits a `managed_user_created` event, not a `signup` event: the pre-event webhooks and the Access
  Control rules of the signup do not run, those of the login do.
- When Purse Identity refuses the login that follows the creation (HTTP 4xx, except 429: an Access Control rule, a
  captcha, a profile suspended by the data breach detection, the login of unverified identifiers forbidden), the
  profile stays linked, but the customer is logged out of SFCC too, and the form shows an error
  (`reachfive.login.refused` in `reachfive.properties`). The conversion cookie is set, so that the next login goes
  through the Purse Identity widget, which shows the reason. This applies to `Account-Login`,
  `Account-SubmitRegistration` and `CheckoutServices-LoginCustomer` (SFRA). `Account-Login` and
  `CheckoutServices-LoginCustomer` apply it to the customers already migrated too: otherwise, a second attempt would
  log them in on SFCC. The rule applies in Transition mode only. On SiteGenesis,
  the browser logs in on Purse Identity after `AjaxLogin` and `AjaxSignUp`: a refused login keeps the customer logged
  in on SFCC.
  The logout changes the SFCC session: a new attempt from the same page, without reloading it, shows the *CSRF Token
  Mismatch* page of SFRA, as any form sent after a change of session; reloading the page shows the Purse Identity
  widget. At checkout, the basket stays attached to the customer account: the page no longer shows it, and it comes
  back at the next successful login.
- When Purse Identity cannot be reached for that login (HTTP 5xx or 429, timeout, missing service), or answers
  `invalid_client` or `unauthorized_client` (a wrong Identity client in the site preferences), the profile stays
  linked and the customer stays logged in on SFCC: the Purse Identity session opens at their next login.
- The one-time token of the login holds the IP of the storefront server, not the IP of the browser that uses it.
  Purse Identity logs the mismatch, as for the customers already migrated, whose login goes through the server too.
- The login that follows the creation is a plain login, not a login after signup. With **Forbid unverified identifiers
  login** (or an Access Control rule on the login of unverified identifiers), it fails while the email is not verified,
  and Purse Identity sends no verification email: every customer migrated by the cartridge is logged out, then cannot
  log in on Purse Identity. Do not enable it on such accounts. The settings about the login after signup never apply.

## Logout URL

**Settings > Security > SSO > Allowed logout callback URLs**, at the account level, not on a client:

```
https://<storefront>/on/demandware.store/Sites-<site>-Site/<locale>/Login-Logout
```

## Social providers

The widget shows the providers configured on the account (**Settings > Providers**), nothing else.

Each provider redirects to `https://<account>.reach5.net/login/callback`, which must be registered on the provider side.
For KakaoTalk, in [Kakao Developers](https://developers.kakao.com): **App > Platform Key > REST API key > Kakao Login
Redirect URI**. The REST API key is the client ID of the provider in the console. A key holds at most 10 redirect URIs.

A KakaoTalk app that has not passed the Kakao review only accepts its team members. Adding a member needs the owner or
an administrator of the app, not an editor.

## Checking the configuration

The SDK loads the configuration of the client from the storefront origin. The same request shows whether the domain,
the client and the origin match:

```sh
curl -s -H 'Origin: https://<storefront>' 'https://<account>.reach5.net/identity/v1/config?client_id=<Identity client ID>'
```

A `200` response lists the scopes and the `social_providers`. See [Troubleshooting](troubleshooting.md) for the errors.
The parameter is `client_id`, not `clientId`: with `clientId`, every client looks unknown.
