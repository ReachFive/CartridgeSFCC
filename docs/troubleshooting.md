# Troubleshooting

## Storefront

| Symptom | Cause | Fix |
|---|---|---|
| The login tab is empty: no widget | `GET /identity/v1/config` fails. Run the `curl` of [Purse Identity console](purse-identity-console.md#checking-the-configuration) | See the rows below for the error it returns |
| `403 origin_not_allowed` | The storefront origin is not allowed on the Identity client | Add `https://<storefront>` to **Allowed Origins (CORS)** |
| `401 invalid_client` on `/identity/v1/config` | The client does not exist on this domain, or the request used `clientId` instead of `client_id` | Check `reach5Domain` and `reach5ApiKey` |
| No social button | No provider is configured on the account | Add the provider in **Settings > Providers** |
| `error.logout.redirectUrl.notAllowed` when logging out | The `Login-Logout` URL is not allowed | Add it to **Settings > Security > SSO > Allowed logout callback URLs** |
| Kakao shows `KOE006` | The Kakao app does not know `https://<account>.reach5.net/login/callback` | Add it to the redirect URIs of the REST API key in Kakao Developers |
| Kakao asks for consent again | The Purse Identity profile of that Kakao identity was deleted: the deletion unlinks it on the Kakao side | Expected once |
| An account created on the storefront is not on Purse Identity | The profile creation failed: the SFCC customer is created and logged in on SFCC only | Look for `ReachFive profile ... was not created because of:` in the logs (see [Server logs](#server-logs)) |
| In Transition mode, the login of an SFCC customer not migrated yet fails with `Invalid email or password`, and the SFCC customer exists | The login page shows the Purse Identity widget, which logs in on Purse Identity directly: the browser holds the conversion cookie of a previous Purse Identity login | Log in from a new private window, which shows the SFCC form |
| *CSRF Token Mismatch* after `We could not complete your login`, when logging in again from the same page | Purse Identity refused the login: the customer was logged out, which changed the SFCC session, and the token of the form no longer matches | Expected. Reload the page: it shows the Purse Identity widget, which gives the reason of the refusal |
| The basket looks empty after `We could not complete your login` at checkout | The customer was logged out: the basket stays attached to their account | Expected. It comes back at the next successful login |

## Server logs

See [Business Manager](business-manager.md#logs) to read them.

| Message | Cause | Fix |
|---|---|---|
| `service=reachfive.rest.auth status=ERROR errorCode=401` with `invalid_client` | Wrong client ID or secret in the site preferences. A Management call failing this way, such as a profile creation, means the Management client: login never uses it | Copy the ID and the secret again, with the copy button of the console |
| `ReachFive profile ... was not created because of:` with `error.password.policy` | The SFCC password does not follow the password policy of the Purse Identity account | Align the two password policies. The customer stays logged in on SFCC only |
| `ReachFive profile ... was not created because of:` with `Undefined consents with keys newsletter` | The cartridge sends a `newsletter` consent at profile creation, and the Purse Identity account does not define it | Enable the **Consents** feature on the account, and create an opt-in consent with the `newsletter` key (see [Transition mode](purse-identity-console.md#transition-mode)) |
| `ReachFive profile ... was not created because of:` with `email_already_exists` | A Purse Identity profile already has this email, but the SFCC customer is not linked to it | Check in the console how that profile was created, and that the signup is closed (see [Transition mode](purse-identity-console.md#transition-mode)) |
| `[reachFiveInterface.signUp] Purse Identity profile ... was created, but the login that follows failed` | Purse Identity refused the login (the login of unverified identifiers is forbidden on the account, a captcha or an Access Control rule protects the login, the profile was suspended for a leaked password): the customer is logged out and the form shows `reachfive.login.refused`. Or Purse Identity could not be reached, or answered `invalid_client` / `unauthorized_client` (check `reach5ApiKey`): the customer stays logged in on SFCC | See [Transition mode](purse-identity-console.md#transition-mode) |
| `[Account-Login] ReachFive profile[...] was not logged in because of:` (or `[CheckoutService-LoginCustomer]`) | The login of a customer already migrated failed on Purse Identity. In Transition mode, refused by a rule of the account (HTTP 4xx): the customer is logged out and the form shows `reachfive.login.refused`. Outage, or `invalid_client` / `unauthorized_client`: the customer stays logged in on SFCC | See [Transition mode](purse-identity-console.md#transition-mode) |
| `ReachFive profile ... was not created because of:` with an error about the service `reachfive.users.post` | `services.xml` was not imported after the upgrade | Import it (see [Services](business-manager.md#services)) |
| `Check reachfive client preferences scope for "offline_access"` | No refresh token | Add `offline_access` to the scopes of the Identity client |
| A service that is not found | The service is missing from Business Manager | Import `services.xml` (see [Services](business-manager.md#services)) |
| `No state data` | The callback does not find the state of the request | Known issue, the callback then redirects to `Account-Show` |

## Deployment

| Symptom | Cause | Fix |
|---|---|---|
| `make deploy`: `copy failed: HTTP 401` | The API client has no WebDAV permission on `/cartridges` | See [Prerequisites](deployment.md#prerequisites) |
| `make versions`: `Cannot read code versions` | The API client has no OCAPI Data permission on `/code_versions`, or the token expired | Add the permission, or run `make auth` |
| `make delete` or `make prune`: `Access to resource 'DELETE /data/v19_5/code_versions/...' isn't allowed for the current client` | The API client has no `delete` method on `/code_versions/*` | Add it in Open Commerce API Settings (see [Prerequisites](deployment.md#prerequisites)), save, wait a few minutes |
| `Authorization missing or invalid` | The sfcc-ci token expired: it lasts about 30 minutes | Run `make auth` again |
| `make auth`: `Authentication failed` | Wrong client ID or password in `.env` | Run `make env` again |
| A change is not on the storefront | It is not committed: `make deploy` packages `HEAD` | Commit, then deploy again |
