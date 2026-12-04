---
title: Set up integrations
description: Turn on app integrations through Shiba's connector provider.
---

App integrations (Stripe, HubSpot, Google Ads, Meta Ads, Notion, Gmail, Google Calendar, Slack, GitHub) run through the configured connector provider. Until it is configured, the Integrations page shows a **Set up integrations** card and lists these apps as "Needs setup". Nothing errors. Apps become connectable only after provider metadata, auth configuration, account consent, and employee grants are separately verified.

## Composio (default)

Set these on the Shiba backend worker:

| Name | Kind | Purpose |
| --- | --- | --- |
| `COMPOSIO_API_KEY` | secret | Lets Shiba read Composio toolkit metadata, create owned Connect Links, and execute approved actions. |
| `CONNECTOR_PROVIDER` | variable | Set explicitly to `composio` for new deployments. If unset, deployments with existing OpenConnector configuration keep the legacy fallback; otherwise unset selects Composio. Set `openconnector` explicitly for the legacy adapter or `none` to disable integrations. |
| `COMPOSIO_API_BASE_URL` | variable | Optional test/self-host override. Production uses the pinned Composio API origin. |

Steps:

1. Add `COMPOSIO_API_KEY` as a Worker secret.
2. Configure the app's OAuth auth config in Composio.
3. Reload the Integrations page, then connect the account from Shiba. The user still sees and approves the external consent screen; connecting an account does not give an employee execution authority.

## Legacy OpenConnector

Set `CONNECTOR_PROVIDER=openconnector` and provide `OPEN_CONNECTOR` or `OPEN_CONNECTOR_URL` plus `OPEN_CONNECTOR_ADMIN_TOKEN` and `OPEN_CONNECTOR_RUNTIME_TOKEN`. This path remains only for existing self-hosted deployments during migration.

No connector provider bypasses Shiba's approval boundary. Employee action execution still requires the current owned account, employee grant, exact frozen arguments, and human approval.
