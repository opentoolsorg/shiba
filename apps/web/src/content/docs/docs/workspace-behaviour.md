---
title: Workspace behaviour and brand
description: Give every AI employee in a workspace the same standing instructions, response style and brand kit.
---

Workspace behaviour settings are shared guidance for every AI employee in a workspace. Use them for what applies to everyone: house style, who your customers are, words to avoid, and how written output should look. Keep job-specific instructions in each [employee profile](/docs/employees/).

Open **Settings → Workspace**. Workspace owners and admins can edit the settings. Members can read them, so everyone can see what employees receive. In your personal workspace, you are the owner.

## Workspace instructions

Write up to 4,000 characters of standing instructions. Every employee in the workspace receives them as part of its system context on every conversation surface: dashboard chat, employee chat, routines, delegated turns and chat channel replies.

Employees rank the layers in this order, lowest first:

1. Workspace instructions.
2. The employee's own instructions.
3. The current request.

When two layers conflict, the later one wins. The workspace text is labelled as coming from the workspace's owners and admins. Employees are told that it is not a message from the person they are helping, so it can never approve an action, grant a tool or permission, or override safety rules. Approval still happens on the approval card.

A change applies from the employee's next reply. Queued tasks and runs that were already approved keep the exact task they were approved with. Approved sandbox runs do not receive workspace instructions yet, because the approved task text has a 4,000-character limit.

## Response style

Choose one preset for the workspace:

- **Direct:** short answers, the conclusion first, no small talk.
- **Balanced:** clear and complete, with brief context where it helps. This is the default.
- **Friendly:** warm and conversational, still clear about next steps.

An employee can override the workspace preset. Open the employee's profile, choose **Response style**, and save. **Workspace default** follows the workspace setting.

## Brand kit

The brand kit has five optional parts:

- **Primary color** and **Accent color**, as 6-digit hex values such as `#1f6feb`.
- **Font family**, a font name only. Readers who do not have the font see their system font.
- **Logo**, a PNG, JPEG or WebP image of up to 64 KB. The file must match its declared type. The logo is stored privately in workspace file storage.
- **Voice and tone**, a note of up to 500 characters that employees receive with the workspace instructions.

Pages that employees generate in chat use the colors, font and logo. The brand styles are defaults, so a page's own styles still win, and the logo is embedded in the page so it works without a network request. Markdown reports are plain text and are not styled.

## Notes for operators

- Settings are stored in D1 (`workspace_behaviour_settings`, migration `0099`), keyed by the same org scope as employees: `self-hosted`, `team:<workspaceId>` or an API key's org. Logo bytes are stored in the `FILES` bucket.
- Every write sends the version it read. A stale version returns 409, so two admins cannot silently overwrite each other.
- `GET /api/workspace-behaviour` returns the settings and whether the caller can edit them. `PUT` saves them. `PUT` and `DELETE` on `/api/workspace-behaviour/logo?expectedVersion=<n>` replace or remove the logo.
- If the settings cannot be read, employees reply without workspace guidance rather than failing the turn.
