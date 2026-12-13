---
title: Settings
description: Find every account, workspace and deployment setting, and know which ones change state and which only report it.
---

Settings collects account controls, workspace controls, and read-only deployment status in one page. Open it from the account menu at the bottom of the icon rail, or press `Alt+7`.

The Settings panel on the left has a search box and two lists. The **Settings directory** jumps to nearby areas of the dashboard: Integrations, Mailbox, Activity, Analytics, Providers, MCP, and Remote Access. The groups below it hold the settings themselves.

Many pages are read-only on purpose. A status page reports what the deployment proves; changing that value belongs to whoever runs Shiba. Settings never grant approval, and a saved preference does not widen what an employee may do.

## Settings

| Page | What it does |
| --- | --- |
| **Overview** | Category cards that link to accounts, repositories, providers, connected apps, connections, employee access, and the workspace. |
| **Repositories** | Save the repositories you work against, for suggestions only. The list is stored in this browser for the signed-in account and does not connect GitHub. |
| **Environments** | Read-only. Each row is a boolean the deployment reports for gateway access, Slack, automations, and mailbox. |
| **Slack** | Read-only readiness for Slack credentials, approvers, and repository routing, with links to manage employees, rooms, and approvals. |
| **Slack import** | Import one Slack channel's history into a collaboration room. Needs Slack configured for the workspace. |
| **Models** | Read-only deployment status, plus per-role model pins that a dashboard override can save. |
| **Sandbox** | The sandbox provider the deployment selects, in the order Task, Agent, Organization, Deployment. |

## Workspace

These pages read the workspace you selected in the workspace switcher.

| Page | What it does |
| --- | --- |
| **Workspace** | Your role in the personal workspace, and the team workspaces you belong to. Owners and admins also set [workspace behaviour and brand](/docs/workspace-behaviour/) here, and you can export or wipe your own memory. |
| **Members** | Members, roles, and pending invitations. Only owners and admins see the invitation list. |
| **Connections** | App accounts you own and app accounts shared with the workspace, with their reported state. |
| **Billing** | Credit balance, spend, and top-up history. |
| **Usage** | Runs, tokens, and reported cost for up to the last 14 days, with spending limits. |
| **Integrations** | Read-only readiness of the connector service, and whether GitHub publishing is configured. |

## Features

| Page | What it does |
| --- | --- |
| **Automations** | Read-only. Whether automations are enabled, and the emergency stop state. |
| **Mailbox** | Read-only. Mailbox address, outbound binding, and delivery health. |
| **Notifications** | Mentions, thread replies, and employee approvals, saved as you toggle them, plus browser push. Also your [check-in](/docs/check-ins/) times and, for owners and admins, the weekly digest and its time-saved estimate. The page states that preferences do not grant approval. |

## Deployment

**Deployment** is read-only. It shows the serving host, the dashboard package, and which experimental features the deployment enables. Each flag is named with the environment variable that controls it, so you can pass that name to whoever runs Shiba.

## Account and access

| Page | What it does |
| --- | --- |
| **Account** | Your identity and sign-in method. On the built-in dashboard login you can change your display name and password, revoke active sessions, and sign out. On Cloudflare Access or an open deployment, account controls live with that provider. |
| **API keys** | Mint bearer keys for the `/api/v1` API. A key is shown once at creation. Revoke a key and it stops working; keys are not restored. |
| **Webhooks** | Add an HTTPS endpoint that receives `run.completed`, and check deliveries. The signing secret is shown once. |
| **Connected apps** | External MCP clients you authorized through OAuth, with a revoke control. |
| **Appearance** | Theme: Dark, Light, or System. The choice is stored in this browser. |

## Workspace administration

**Team** manages the workspace, its members, its invitations, and its roles. **Workspace facts** and **Admin** are operator views: they need deployment-operator authority, and workspace membership alone does not provide it.

**Groups**, **Sharing**, and **Archived** ask for a team workspace to display, and inside a team workspace they ask for the personal workspace instead. They are not usable on this build, so nothing is lost by leaving them alone.

## Related

- [Permissions and roles](/docs/permissions/) for what a role allows and what only a deployment operator can do.
- [Your computers](/docs/remote-access/) for Remote Access, which appears in the Settings directory.
- [Product status](/docs/product-status/) for features that are not finished.
