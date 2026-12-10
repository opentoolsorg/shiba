---
title: Remote access
description: Connect your computer and choose it for approved local tasks.
---

Use **Remote Access** to connect a computer you want Shiba to work on. The page shows its connection status and available agents.

Open it from the account menu at the bottom of the icon rail, from the Settings directory, or at `/settings/?tab=remote`. Paired computers belong to the deployment, not to one workspace.

The list is for deployment operators. Every remote access request checks that authority, so a workspace owner or admin who is not a deployment operator still sees "Paired computers are managed by deployment operators and are not listed for your account."

If the page says **Remote access is off on this deployment**, local runs are disabled. Ask your Shiba operator to enable them using the [setup guide](/docs/remote-access-setup/). The Connections card shows the same state as **Operator enablement required; pairing alone does not enable it.**

## Connect a computer

1. Open **Remote Access** in the dashboard, in a browser.
2. Select **Add computer**, copy the command, and run it on the computer you want to connect.
3. Wait for the computer to appear in the list. Check its status and available agents.

Pairing always starts from a browser. The [desktop app](/docs/desktop/) cannot pair itself, and its Remote Access page sends you to this step.

The connect command works once and expires after 15 minutes. If it expires, generate another from **Add computer**.

## Run a task locally

1. Open a thread and choose the repository and task.
2. Open the **Cloud** or **Local** selector and choose **Local (Paired computer)**.
3. Choose an online computer with a compatible agent.
4. Send the task, then review and approve the **exact request** before work starts.

A local run supports the OpenCode, Claude Code, and Codex harnesses. It cannot take environment variables, attachments, or repository setup, because it runs in the folder you already have.

Connecting a computer does not approve work on it. Review the returned changes in the thread, just as you would for a cloud task. Operators can optionally confine supported non-personal local harness commands in Docker; that executor is narrower than cloud sandbox isolation and does not change the approval requirement.

## Understand the status

| Status | What to do |
| --- | --- |
| Idle | The computer is connected and has reported no active task. |
| Busy | Check its current task before sending more work. |
| Offline | Make sure the computer is awake, connected to the internet, and running Shiba. |

Status can take a little time to update. Check the task's thread for progress. A listed agent is not a guarantee that its sign-in or connection is ready.

## Disconnect a computer

Select **Revoke** beside it and confirm. On Shiba Desktop, **Disconnect this computer** is also available from the tray menu.

Revoking access does not guarantee an active process stops immediately. Cancel and check active work before retiring the computer.

## One list for every computer

The Remote Access page lists everything an employee or room can use as a computer, with its state and when it was last seen or updated:

- **Paired computers**: the local machines you connected above. **Revoke** removes the pairing.
- **Shared computers**: offline desktops funded in a team room, shown inside a team workspace. **Stop** appears only for the owner or funder.
- **Browser profiles**: the exact origins an employee holds saved cookie state for. **Revoke** removes that origin. Cookies are never shown.

The page only reads and ends these items. It never starts a computer, funds one, grants a lease or sends input, and it does not change who may do any of that. A failed lookup shows its own message and a retry without hiding the other items, and a refresh that fails keeps the items already listed. The page reads at most 25 rooms and 50 employees; when a workspace has more, a notice says how many are not listed. Switching workspace clears the list before the new one loads.

## Outbound Agent Host status

The newer Ed25519 outbound Agent Host control plane is present as an API/CLI-first vertical slice. The normal dashboard pairing flow documented above remains the supported operator path until phrase approval and folder selection are exposed in the dashboard. Approved Agent Host machines appear in the fleet and can be revoked there, but enrollment currently requires the operator API flow described in the setup reference.

## Setup and troubleshooting

<span id="turn-it-on"></span>
<span id="cloudflare-access"></span>
<span id="pair-a-machine"></span>
<span id="files-on-the-machine"></span>
<span id="heartbeat-and-status"></span>
<span id="revoke-a-machine"></span>
<span id="desktop-app"></span>
<span id="install"></span>
<span id="first-run"></span>
<span id="connect-this-computer"></span>
<span id="tray-states"></span>
<span id="logs"></span>
<span id="notifications"></span>
<span id="start-at-login-and-quitting"></span>
<span id="uninstall"></span>
<span id="security-model"></span>
<span id="limits"></span>

For operator configuration, command-line setup, or connection errors, use the [Remote access setup reference](/docs/remote-access-setup/). For the tray, notifications, and local runs in the desktop app, see [Desktop app](/docs/desktop/).
