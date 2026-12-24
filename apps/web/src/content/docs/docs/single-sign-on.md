---
title: Single sign-on
description: Let your team sign in to Shiba with your company identity provider through OpenID Connect, and control which email domains can use it.
---

This page is for the person who runs a Shiba installation. It shows how to add a company sign-in button with OpenID Connect (OIDC).

One installation can use one OIDC provider. The setting applies to every workspace in the installation.

Know these limits before you start:

- Single sign-on signs in people who already have a Shiba account. It does not create accounts.
- It does not add anyone to a workspace and does not make anyone an admin.
- It does not turn off sign-in with email and password.
- Your provider must send `email_verified: true`. Microsoft Entra does not normally send it, so Entra sign-in does not work yet.

## Set it up

1. Create an OIDC web application in your identity provider. See [Identity provider examples](#identity-provider-examples).
2. Add this redirect address to the application. Replace the first part with your own `BETTER_AUTH_URL`:

   ```text
   https://shiba.example.com/api/auth/callback/sso
   ```

3. Set the values in the table below on the backend Worker. Store the client secret as a Worker secret and never commit it:

   ```sh
   npx wrangler secret put SSO_OIDC_CLIENT_SECRET --config apps/backend/wrangler.jsonc
   ```

4. Follow [Verify sign-in](#verify-sign-in).

**If you deploy with bootstrap:** the deploy does not pass the `SHIBA_SSO_ENABLED` and `SSO_` settings to the Worker yet. Setting them in `.env` alone has no effect. Add the names to `OPERATOR_VARS` in `scripts/stage-config.ts` first, and the secret names to `apps/backend/worker-secrets.json`.

### Settings

| Setting | Value |
| --- | --- |
| `BETTER_AUTH_SECRET` | Turns on the built-in sign-in. At least 32 characters. |
| `BETTER_AUTH_URL` | The public address of your dashboard, such as `https://shiba.example.com`. |
| `SHIBA_SSO_ENABLED` | `1` turns on single sign-on. |
| `SSO_OIDC_ISSUER` | The HTTPS issuer address, without `/.well-known/openid-configuration`. Not needed with a preset. |
| `SSO_OIDC_PRESET` | Optional. `google-workspace` is the only preset. It uses `https://accounts.google.com`. |
| `SSO_OIDC_CLIENT_ID` | The client ID from your provider. |
| `SSO_OIDC_CLIENT_SECRET` | The client secret from your provider. |
| `SSO_OIDC_DISPLAY_NAME` | Optional name on the button. The default is `Company SSO`, or `Google Workspace` with that preset. |
| `SSO_ALLOWED_DOMAINS` | Email domains that can sign in, separated by commas, such as `example.com,subsidiary.example.com`. |

Set a preset or an issuer, not both. If they do not match, single sign-on stays off. The same happens with an unknown preset or a missing value.

`SSO_AUTO_JOIN` has no effect in this version.

## Who can sign in

Shiba checks these points at each sign-in:

- **The domain is allowed.** The match is exact: `example.com` does not cover `team.example.com`. If you set no domain, only the owner account can use single sign-on.
- **The provider confirms the email.** It must return a signed ID token with `email` and `email_verified: true`.
- **The Shiba account exists and its email is verified.** The email must be the same in both places.

The first owner account can sign in from any domain. Create it with the normal setup first, then verify its email address. To do that, open **Apps** in a team workspace and choose **Send verification email**. You can also open a team room, select **Work**, then **Check my account verification**.

Everyone else needs an invitation first:

1. [Invite the person](/docs/team-workspaces/#invite-a-person) to a team workspace.
2. They create an account from the invitation, verify their email address and accept.
3. After that, they can use the company sign-in button.

## Identity provider examples

Each example uses the redirect address above and a web application with a client secret. Also limit the application to your own company in the provider. Do not rely only on the domain list in Shiba.

### Okta

1. Create an OIDC **Web Application** with the authorization code grant.
2. Assign the people or groups that can use Shiba.
3. Set `SSO_OIDC_ISSUER` to your authorization server, such as `https://your-company.okta.com/oauth2/default`.
4. Copy the client ID and secret to the Worker settings.

See [Okta's issuer guide](https://support.okta.com/help/s/article/use-of-the-issuer-located-under-the-openid-connect-id-token-app-settings).

### Google Workspace

1. In Google Cloud, create an OAuth client for a web application and add the redirect address.
2. Set up the consent screen for the people in your organization.
3. Set `SSO_OIDC_PRESET=google-workspace` and leave `SSO_OIDC_ISSUER` empty.
4. Copy the client ID and secret to the Worker settings.
5. Set `SSO_ALLOWED_DOMAINS` to your Workspace domains. An internal consent screen does not replace this check.

See [Google's OpenID Connect guide](https://developers.google.com/identity/openid-connect/openid-connect).

### Microsoft Entra

**Entra sign-in does not work yet.** Entra does not normally send `email_verified`, and Shiba refuses a sign-in without it.

The values are here for reference. Register an application with a **Web** redirect address. The issuer is `https://login.microsoftonline.com/<tenant-id>/v2.0`, with your own tenant ID and not `common`. See [Microsoft's OpenID Connect guide](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc).

### Authentik

1. Create an OAuth2/OIDC provider and an application, with the authorization code flow.
2. Set the exact redirect address.
3. Use one issuer for each provider, and set `SSO_OIDC_ISSUER=https://auth.example.com/application/o/<application-slug>/`.
4. Include the `openid`, `email` and `profile` scope mappings.
5. Copy the client ID and secret to the Worker settings.

See [Authentik's OAuth2 provider guide](https://docs.goauthentik.io/add-secure-apps/providers/oauth2).

## Verify sign-in

1. Open `/api/auth/social-providers` on your dashboard address. It must show `sso` with `enabled: true`.
2. On the sign-in page, select **Continue with Company SSO**, or the name that you set.
3. Sign in with an account that is allowed.
4. Try an account from another domain. Shiba must answer "Your email domain is not allowed to sign in with SSO."

Always test with your real provider. The tests in the repository use a mock provider. They cannot check your user list, your claims or your redirect address.

### If the button does not show

Open `/api/setup/status` and read the `sso` entry. It lists the names of the settings and never their values:

| Field | Meaning |
| --- | --- |
| `enabled` | The sign-in is ready. |
| `configured` | These settings are fine. |
| `missing` | These settings are empty or not valid. `AGENT_AUDIT` here means that the database binding is missing. |
| `conflicting` | The preset and the issuer do not match. Remove one. |

If nothing is missing or conflicting, check that `SHIBA_SSO_ENABLED` is `1`. While it is on, the setup doctor reports the same problems.

## Related

- [Work with your team](/docs/team-workspaces/) to invite people.
- [Permissions and roles](/docs/permissions/) for what each person can do after sign-in.
- [Configuration](/docs/configuration/) for the other Worker settings.
- [Security and privacy](/docs/security/) for how sign-in is protected.
