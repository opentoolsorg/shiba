---
title: Work with your team
description: Keep personal and team work separate, share context deliberately, and grant employees only the access they need.
---

A team workspace brings people, AI employee profiles, and shared work into one place. Membership, shared context, connected accounts, and permission to act are separate controls.

## Choose the right workspace

Use the workspace switcher before creating an employee, saving a skill, or starting team work. Personal records stay in your personal scope; team records belong to the selected workspace.

When your account belongs to a team workspace, Shiba verifies your memberships and opens the remembered or first organization workspace instead of silently starting in the personal workspace. Choosing **Personal** is an explicit choice and is remembered for that browser, so private work remains available without hiding team workspaces.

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

The MCP view follows the same workspace scope. Server registrations, catalog connections, tool review, and client principal listings carry the selected workspace to the Worker, which verifies membership again on every request. Members can read servers shared with the workspace; dashboard registration and changes need an owner or admin role. An API credential cannot use the browser workspace selector to change its organization.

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

An employee's **Goals** section can carry team-owned outcome plans. A ready workspace-file goal can request execution directly: Shiba creates a dedicated shared room with only the requesting person and the exact pinned employee, then queues the room-handoff approval there. The room is not opened to the whole workspace automatically. Goal status is visible to authorized workspace viewers, while detailed output and shared deliverables stay behind room access. Team repository execution is not implemented yet. Read [Employee goals](/docs/employee-goals/) for the exact approval, retry, and review contract.

Start with one employee and one reviewable task before expanding the workflow. Multiple profiles do not establish an unattended team or automatic handoffs between employees. Named employee-to-employee coordination is review-only and cannot currently be enabled for execution. Optional funded text sessions, personal execution, and shared computers are separate paths with their own limits; see [Product status](/docs/product-status/).

Next: [Set up an AI employee](/docs/employees/), [reuse skills](/docs/skills/), or [understand approvals](/docs/approval-gates/).

## Send to a team chat from Shiba Desktop

Shiba Desktop can send a message to a team workspace's group chat without opening the main window.

1. Press **Ctrl+Shift+Space** (**⌘⇧Space** on macOS), or select **Quick Panel** in the tray or the **File** menu.
2. Choose the team workspace and the group chat.
3. Type your message, then press **Enter** or select **Send**.

To dictate, press **Alt+Shift+D** (**⌥⇧D** on macOS) or select **Dictate**. The quick panel opens and records until you press the shortcut again or select **Stop**. Shiba then sends the recording to your Shiba server, which turns it into text with a Workers AI speech-to-text model, and puts the transcript in the message box. Edit the transcript before you send it.

To add a screenshot, press **Alt+Shift+S** (**⌥⇧S** on macOS), select **Take Screenshot…**, or select **Screenshot** in the quick panel or in a group chat's message box. Then drag to select an area, select **Window…** to choose a window, or select **Whole screen**. Press **Esc** to cancel. The screenshot is attached to your message, and nothing is sent until you select **Send**.

Shiba records audio and captures the screen only when you use one of these controls. On macOS, the system asks once for microphone access and once for Screen Recording access. If you turned Screen Recording off, turn Shiba back on in **System Settings > Privacy & Security > Screen & System Audio Recording**, then quit and reopen Shiba.

If another app already uses one of these shortcuts, the shortcut does not work in Shiba, but the tray and menu items still do.

For installation, sign-in, pairing this computer, the tray, and local runs, see [Desktop app](/docs/desktop/).
