---
title: Work with your team
description: Keep personal and team work separate, share context deliberately, and grant employees only the access they need.
---

A team workspace brings people, AI employee profiles, and shared work into one place. Membership, shared context, connected accounts, and permission to act are separate controls.

## Choose the right workspace

Use the workspace switcher before creating an employee, saving a skill, or starting team work. Personal records stay in your personal scope; team records belong to the selected workspace.

The [owner-private memory source library](/docs/context-and-memory/) is an exception to workspace-scoped records: changing the selected workspace does not turn those sources into team memory.

Check the workspace name when something seems missing. Switching workspaces does not move private conversations, skills, or account credentials into the team.

## Invite people deliberately

Use **Team** to manage the workspace and its members. The available invitation and management controls depend on your role. Workspace administration is separate from deployment administration; see [Permissions and roles](/docs/permissions/).

The **Invitations** badge counts pending invitations. Past outcomes remain visible in **Invitation activity**.

Joining a workspace does not automatically grant the member every connected account, the operator's computer, or the operator's model credentials and billing. Execution and app access still need their own configured permissions.

An invite-only account can open the shared employee roster after accepting an invitation. Workspace owners and admins can choose its primary employee.
If that employee is archived or deleted, the picker and room router fall back to the earliest active employee the caller can chat with. If no eligible employee remains, the room router stays silent.

## Share the context a task needs

Use the collaboration-room controls to share work with the intended audience. Check who can read the room before adding notes or reviewing a saved task there.

Opening a saved task for review in a room presents its brief before use. Confirm the destination and contents. Using it creates an editable copy, not a move or a synchronized task; later setup edits do not update that copy. Sharing a brief does not start execution or grant access to the private sources behind it.

An employee profile is a reusable role, not an automatic bridge between everyone's private conversations. Keep sensitive personal information out of shared instructions unless that audience should receive it.

## Connect team-owned tools

A workspace app account has its own owner/admin setup and consent. It does not reuse a member's private account just because they joined the team.

Grant access to the specific member, employee, and resources needed for the job. A connection, a grant, and an action approval each serve a different purpose. See [Connections and tools](/docs/connections/).

An owner or admin can choose **Check connection** on a shared account. Shiba asks the connector service whether the account is still active and authorized. It runs no action in the app and changes nothing there. The card then shows **Connection works** or **Check failed**, how long ago the check ran, and the reason. Shiba probes the account as the manager who shared it, so any owner or admin gets the same answer. A pass holds for a day: after that the card asks you to check again. A pass also stops counting as soon as the integration service no longer reports the account as ready, and the card then shows a failed check. Reconnecting or disconnecting clears the result. If the manager who shared the account is no longer an owner or admin, the check reports that sharing is paused instead of passing. Checks are rate limited for each account and across the workspace. A check over the limit returns 429 and changes nothing. Members cannot run the check.

### Decide who can share

In **Settings → Sharing**, owners and admins control **Members can share skills, MCP servers and connectors**. The setting is on by default. Members see the setting but cannot change it. When it is off, only owners and admins can share these items with the workspace:

- **Skills:** a member's request to move a skill to the workspace, or to create one at workspace scope, returns 403.
- **MCP servers:** a member's new server is private by default. A member's request to create a workspace-visible server, or to change an existing server to workspace visibility, returns 403 `workspace_sharing_restricted`. A member can still make their own server private.
- **Connectors:** a member's request to share an app account with the workspace returns 403 `workspace_sharing_restricted`.

Owners and admins are unaffected, and their new MCP servers stay workspace-visible by default. Turning the setting off does not unshare anything: items already shared with the workspace stay shared until their owner changes them. Sharing never moves credentials. A shared item keeps running on its owner's connection, and every use still needs its own grant and approval.

Today a member signed in to a team workspace cannot write instruction skills, register MCP servers, or consent to a workspace app account, so those actions need an owner or admin whether this setting is on or off. For MCP servers, the setting also applies to a team workspace API key without admin scope.

## Review work together

Keep the brief, result, and follow-up decisions in the right thread or room. An authorized person still needs to approve the specific workspace run or external action when required.

Start with one employee and one reviewable task before expanding the workflow. Multiple profiles do not establish an unattended team or automatic handoffs between employees. Named employee-to-employee coordination is review-only and cannot currently be enabled for execution. Optional funded text sessions, personal execution, and shared computers are separate paths with their own limits; see [Product status](/docs/product-status/).

Next: [Set up an AI employee](/docs/employees/), [reuse skills](/docs/skills/), or [understand approvals](/docs/approval-gates/).
