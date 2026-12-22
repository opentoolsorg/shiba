---
title: Your computers
description: Pair your own computer with Shiba, run approved tasks on it, read its status, and revoke its access when you no longer need it.
---

Use **Remote Access** to pair a computer that you want Shiba to work on. You can then send an approved task to that computer instead of the cloud.

Open the account menu at the bottom of the icon rail and select **Remote access**. You can also find it in the Settings directory, or go to `/settings/?tab=remote`.

Only deployment operators can see and manage paired computers. A paired computer belongs to the whole installation, not to one workspace. A workspace owner or admin who is not a deployment operator sees this note: "Paired computers are managed by deployment operators and are not listed for your account."

If the page says **Remote access is off on this deployment**, local runs are off. Ask your Shiba operator to turn them on with the [setup guide](/docs/remote-access-setup/).

## Before you pair

**Warning:** A local task runs as your user on that computer. It is not isolated like a cloud sandbox. Pair only a computer where you would run the repository's code yourself.

The computer needs:

- a checkout of the Shiba repository, and Node.js 22.23.4 or later
- `git`, with access to the repositories you want to use
- at least one of OpenCode, Claude Code or Codex, installed and signed in

## Connect a computer

1. Open **Remote Access** in a browser. The [desktop app](/docs/desktop/) cannot pair itself.
2. Select **Add computer**, then **Copy command**.
3. Run the command from the Shiba checkout on the computer you want to pair.
4. Wait for the computer to appear in the list. Check its status and its agents.

The command works once and expires after 15 minutes. If it expires, close the window and select **Add computer** again. Never share the command or show it in a screenshot, because it holds the pairing token.

## Run a task locally

1. Open a thread in your personal workspace. **Turn into task** works only there. Write the task, select **Turn into task** and choose the repository.
2. Open the **Cloud** or **Local** selector and choose **Local (Paired computer)**.
3. Choose OpenCode, Claude Code or Codex, and an online computer that has it.
4. Send the task. Review and approve the exact request before work starts.
5. Review the returned changes in the thread, as you would for a cloud task.

Pairing a computer never approves work on it. Every local task needs its own approval.

Shiba clones the repository into its own folder on that computer, `~/.shiba-local/`. It does not work in a folder that you already have open. Shiba does not delete that copy when the task ends.

A local task cannot take environment variables, attachments or repository setup.

## Understand the status

| Status | What it means |
| --- | --- |
| Idle | The computer is connected and has no active task. |
| Busy | It is running a task. A new task waits. |
| Offline | Shiba has not heard from it for more than 75 seconds. Check that it is awake, online and running Shiba. |

Status can be up to about 40 seconds behind. For progress, look at the task's thread. An agent in the list is installed, but its sign-in might not be ready.

## Disconnect a computer

Select **Revoke** beside the computer, then **Confirm revoke**. In Shiba Desktop, you can also select **Disconnect this computer** in the tray menu.

If the computer is online, it stops its current task and disconnects within a few seconds. If it is offline, it can keep working until it reconnects. Check active work before you retire a computer. Revoking does not delete any files on it.

## One list for every computer

Remote Access also lists other things that an employee or a team room can use as a computer:

| Item | What it is | How to end it |
| --- | --- | --- |
| Paired computer | A computer you connected above | **Revoke** removes the pairing |
| Shared computer | An offline desktop in a team room, shown inside a team workspace | **Stop**, for its owner or funder only |
| Browser profile | A site where an employee has saved cookies | **Revoke** removes that site. Shiba never shows the cookies |

This part of the page only lists and ends items. It does not start a computer or change who may use one.

The page checks at most 25 rooms and 50 employees. If a workspace has more, a notice says how many are not listed. If one lookup fails, the page shows a message and a retry, and keeps the other items.

## Agent Host is not ready yet

Agent Host is a newer way to connect a Mac or a server. It is not ready in the dashboard yet. An operator can pair a host only through the API, as described in [Computer setup](/docs/remote-access-setup/#connect-with-agent-host). A paired host then appears in this list, and you can revoke it here. For normal use, pair with **Add computer**.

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

- [Computer setup](/docs/remote-access-setup/) covers operator settings, the command line and connection errors.
- [Desktop app](/docs/desktop/) covers the tray, notifications and local tasks in the app.
- [Cloud computer](/docs/computer/) gives a cloud run its own temporary desktop instead.
