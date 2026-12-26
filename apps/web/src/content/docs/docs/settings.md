---
title: Settings
description: Find each account, workspace and installation setting in Shiba, and see which pages you can change and which only show a status.
---

Use Settings to manage your account and your workspace, and to check how Shiba is set up. Open **Settings** in the menu.

In a browser, you can also press `Alt+Shift+7` on Windows and Linux, or `Control+7` on a Mac.

The list has seven links: **General**, **Members**, **AI and spending**, **Slack and Teams**, **Account**, **Notifications** and **Appearance**. The other pages are behind **Advanced** at the end of the list. The search box at the top of the list finds a setting by name.

Some pages only show a status. The person who runs Shiba changes those values where Shiba is hosted. A setting never approves an action or gives an employee more access.

## Which pages work in a team workspace

In a team workspace, **Advanced** lists only the pages that work there. If a page asks for your personal workspace, change to it in the workspace switcher.

## Settings

| Page | What you can do |
| --- | --- |
| **Repositories** | Save repositories that the task composer suggests. This list stays in your browser and does not connect GitHub. |
| **Environments** | Read-only. See whether the model gateway, sign-in, Slack, automations and mailbox are set up. |
| **Slack and Teams** | Read-only. See whether Slack credentials, approvers and repository routing are set up. |
| **Models** | Choose the model for each kind of work. The page also shows the values that the installation sets. |
| **Sandbox** | Choose the default sandbox provider, which is the service that runs approved work. A choice on the task or the employee comes first, then this page, then the installation. |

## Workspace

These pages use the workspace that you selected in the workspace switcher.

| Page | What you can do |
| --- | --- |
| **General** | See your role and your team workspaces. Set the [behaviour and brand](/docs/workspace-behaviour/) as an owner or admin. Turn on the **Company brain** as an owner or admin. This card shows only when the person who runs Shiba has turned the feature on. [Export or wipe your own memory](/docs/context-and-memory/#export-or-wipe-your-memory). |
| **Members** | Manage the team workspace, its members, invitations and roles. Only owners and admins see pending invitations. |
| **Connections** | Read-only. See your app accounts, or the accounts shared with the team, and their state. |
| **Billing**, in **AI and spending** | Read-only. See the credit balance, the spend and the top-ups. |
| **Usage**, in **AI and spending** | Read-only. See the spend by person, employee, thread, automation and model. Your personal workspace also shows your spending limits, and the runs, tokens and cost of recent days. |
| **App service** | Read-only. See whether app connections and GitHub publishing are set up. |

To add credits or change a spending limit, see [Costs](/docs/costs/).

## Features

| Page | What you can do |
| --- | --- |
| **Automations** | Read-only. See whether automations are on or stopped. |
| **Mailbox** | Read-only. See the mailbox setup and delivery health. |
| **Notifications** | Choose alerts for mentions, thread replies and employee approvals, and turn on browser push. You can also set your [check-in](/docs/check-ins/) times. If you mute an alert, the approval still waits for you. |

## Deployment

**Deployment** is read-only. It shows the address and version of the dashboard. It also lists optional features and emergency stops, with the name of each setting. It does not show which of them are on, so ask the person who runs Shiba.

## Account and access

| Page | What you can do |
| --- | --- |
| **Account** | See who you are signed in as. With the built-in sign-in, you can change your display name and password, end active sessions, and sign out. With Cloudflare Access, manage your account there. |
| **API keys** | Create keys for the `/api/v1` API. Shiba shows a key only once, so save it like a password. A revoked key stops working and cannot come back. |
| **Webhooks** | Add an HTTPS address that receives the `run.completed` event, and check the deliveries. Shiba shows the signing secret only once. |
| **Connected apps** | See the external MCP apps that you allowed, and remove their access. |
| **Appearance** | Choose Dark, Light or System. The choice stays in your browser. |

## Workspace administration

| Page | What you can do |
| --- | --- |
| **Workspace facts** and **Admin** | For the person who runs Shiba. The owner of a workspace cannot open them with that role alone. **Admin** also shows the paired phones and connected apps of every person, with a button to revoke each one. |
| **Archived** | In a team workspace, see the archived employees, skills and tasks that you have access to. If you manage an employee, you can restore it. An owner or admin can restore skills. You cannot restore a task. |
| **Sharing** | Choose if the workspace allows public links, guest invites and sharing by members. [Invite a guest](/docs/team-workspaces/#show-one-file-or-note-to-a-guest) to one file or note. Only owners and admins can change this page. |
| **Groups** | Not ready yet. You cannot use this page in any workspace. |

## Related

- [Permissions and roles](/docs/permissions/)
- [Costs](/docs/costs/)
- [Your computers](/docs/remote-access/)
- [Product status](/docs/product-status/)
