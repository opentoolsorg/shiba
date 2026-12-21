---
title: Workspace behaviour and brand
description: Give every AI employee in a workspace the same standing instructions, response style and brand kit, and know who can change them.
---

Workspace behaviour settings guide every AI employee in a workspace. Use them for what applies to all of them: your house style, who your customers are, and words to avoid. Keep instructions for one job in the [employee profile](/docs/employees/).

## Set the behaviour

1. Select the workspace in the workspace switcher.
2. Open **Settings → Workspace**.
3. Fill in the instructions, the response style and the brand kit.
4. Choose **Save behaviour settings**. The logo saves when you upload it.

A change applies from the next reply of each employee.

In a team workspace, owners and admins can edit these settings. Members can read them, so everyone sees what the employees receive.

> **Personal workspaces share one set.** All personal workspaces on one Shiba installation use the same behaviour settings. A change there affects other people who use a personal workspace on that installation. Use a team workspace when each group needs its own settings.

## Workspace instructions

Write up to 4,000 characters. Every employee receives them in chat, in routines and in chat channel replies. An employee also receives them for work that another employee passes on.

When instructions conflict, the later one in this list wins:

1. Workspace instructions.
2. The employee's own instructions.
3. The current request.

Workspace instructions are guidance only. They can never approve an action, give a tool or a permission, or change a safety rule. You still approve on the approval card.

> **Note.** Approved runs do not receive workspace instructions yet. If a run must follow a rule, write the rule in the task. A task that you already approved does not change.

## Response style

Choose one style for the workspace:

| Style | What replies are like |
| --- | --- |
| **Direct** | Short answers, the conclusion first, no small talk. |
| **Balanced** | Clear and complete, with brief context where it helps. This is the default. |
| **Friendly** | Warm and conversational, still clear about next steps. |

To use another style for one employee, open its profile, choose **Response style**, and save. **Workspace default** follows the workspace again.

## Brand kit

Every part is optional.

| Part | What you can enter |
| --- | --- |
| **Primary color** and **Accent color** | A 6-digit hex value, such as `#1f6feb`. |
| **Font family** | The name of one font, up to 80 characters. A reader who does not have the font sees their system font. |
| **Voice and tone** | A note of up to 500 characters. Employees receive it with the workspace instructions. |
| **Logo** | A PNG, JPEG or WebP image of up to 64 KB. Shiba stores it privately. |

Web pages that employees create in chat use the colors, font and logo. If a page sets its own styles, those styles win. Shiba leaves the logo out when the page would become larger than 128 KB. Markdown reports are plain text, so they have no brand styles.

## For developers and hosts

| Request | What it does |
| --- | --- |
| `GET /api/workspace-behaviour` | Returns the settings, and whether the caller can edit them. |
| `PUT /api/workspace-behaviour` | Saves the settings. The body includes `expectedVersion`. |
| `PUT /api/workspace-behaviour/logo?expectedVersion=<n>` | Replaces the logo. |
| `DELETE /api/workspace-behaviour/logo?expectedVersion=<n>` | Removes the logo. |

- Each write sends the version that it read. An old version returns `409`, so two people cannot overwrite each other.
- API keys can read the settings but cannot change them.
- The settings are in the D1 table `workspace_behaviour_settings`. The logo is in the `FILES` bucket.
- If Shiba cannot read the settings, employees still reply, but without the workspace guidance.

## Related

- [AI employees](/docs/employees/)
- [Skills](/docs/skills/)
- [Settings](/docs/settings/)
