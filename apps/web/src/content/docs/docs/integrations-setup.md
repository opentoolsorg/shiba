---
title: Set up integrations
description: Turn on app sign-ins for your Shiba installation with Composio, so your team can connect Notion, Gmail, HubSpot and other apps.
---

This guide is for the person who runs your Shiba installation. It turns on the service that signs your team in to apps.

The featured apps are:

- **Sales and marketing:** Stripe, HubSpot, Google Ads and Meta Ads.
- **Files and messages:** Notion, Google Drive, Gmail, Outlook, Google Calendar and Slack.
- **Code:** GitHub.

Until you set up the service, **Apps → Advanced → Accounts and access** shows a **Set up integrations** card. The apps then show **Needs setup**, and nobody can connect them. The rest of Shiba works.

This service gives employees access to app data. It does not connect the Shiba bot to a chat app. For that, see [Slack setup](/docs/slack-setup/).

## Set up Composio

Composio is the default for new installations. You need a Composio account and its API key.

1. Add the key as a Worker secret. From the repository root, run:

   ```sh
   npx wrangler secret put COMPOSIO_API_KEY --config apps/backend/wrangler.jsonc
   ```

   If you deploy with bootstrap, set `COMPOSIO_API_KEY` in the root `.env` file instead. See [Configuration](/docs/configuration/).

2. In Shiba, open **Apps** and choose **Connect** on one app.
3. Sign in. The app shows its own consent screen. For an app that uses an API key, type the key on Composio's page, never in Shiba.
4. Grant one employee access to that account, then run a small read. See [Connections and tools](/docs/connections/).

On the first connect, Shiba uses your own OAuth app when Composio has one for that app. If not, it makes an auth config in Composio for the shared OAuth app or for an API key.

- **An app with no shared OAuth app:** create an auth config with your own OAuth app in Composio first.
- **An app that you want to keep off:** disable its auth config in Composio. Shiba does not make a new one around it.
- **A service that Composio does not have:** use a [custom API](/docs/custom-apis/).

### Let the team ask for an app

In a team workspace, owners and admins connect apps. Any member can look through the list, ask for an app and vote for a request. Owners and admins see open requests on the Apps page and on Home. They connect the app, mark it as added, or answer **Not now** with a short note. A request never connects an account and never gives an employee access.

### Settings

| Name | Kind | What it does |
| --- | --- | --- |
| `COMPOSIO_API_KEY` | Secret | Lets Shiba list apps, make an app's auth config on its first connect, start sign-ins and run approved actions through Composio. |
| `CONNECTOR_PROVIDER` | Variable | Chooses the service. The repository sets it to `composio`. |
| `COMPOSIO_API_BASE_URL` | Variable | Optional. Replaces the Composio API address, for tests. It must be an HTTPS address, or HTTP on your own machine. |

`CONNECTOR_PROVIDER` takes these values:

| Value | Result |
| --- | --- |
| `composio` | Shiba uses Composio. |
| `none` | App integrations are off. Any other unknown value does the same. |
| Not set | Shiba uses Composio. |

## Move from OpenConnector

Shiba no longer supports the OpenConnector service. An installation that still uses it must move to Composio.

1. Remove `CONNECTOR_PROVIDER`, or set it to `composio`.
2. Add the secret `COMPOSIO_API_KEY`, and deploy.
3. In each team workspace, an owner or admin disconnects the old shared accounts. Until then, the same app cannot be shared again.
4. Ask each person to connect their apps again. Old accounts do not move to Composio.
5. Set the access of each employee again for the new accounts.
6. Remove the old access in each app's own settings, and delete the OpenConnector Worker. Shiba does not do this for you.

## What an employee still needs

A connected account does not let an employee act. For each action, Shiba checks the account and the employee's access. An action that needs approval waits for a person to approve its exact contents. This is the same with every service.

## Related

- [Connections and tools](/docs/connections/)
- [Permissions and roles](/docs/permissions/)
- [Configuration](/docs/configuration/)
