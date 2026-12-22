---
title: Desktop app
description: Install Shiba Desktop, connect it to your server, send messages and screenshots with shortcuts, and run approved tasks on your own computer.
---

Shiba Desktop is the Shiba dashboard in its own window. It adds a tray menu, notifications, keyboard shortcuts and a small background program, the daemon, that runs local tasks. Use it if you work in Shiba every day or want tasks to run on your own computer.

> **There is no download yet.** The releases page has no release. Until the first one, [build the app from source](#build-from-source).

The app gives you no extra rights. You sign in, approve work and publish results as you do in a browser.

| What the app adds | What stays the same |
| --- | --- |
| A window that stays open, and a tray menu that shows local run status. | Every run still waits for its own approval. |
| Notifications for new approvals and finished local runs. | The app signs in as you and holds no rights of its own. |
| A daemon that runs local tasks and restarts after a crash. | Model keys saved in Shiba stay on the server. Local tasks use the tools you signed in to on this computer. |
| A separate local browser window that you control. | An employee cannot control your desktop or other apps. |

## Install the app

The macOS steps apply when the first release is there. To use the app now, go to [Build from source](#build-from-source).

### macOS

1. Open the [releases page](https://github.com/opentoolsorg/shiba/releases).
2. Download `Shiba-<version>-arm64.dmg` for a Mac with Apple silicon, or `Shiba-<version>-x64.dmg` for an Intel Mac. The same builds are also there as `.zip` files.
3. Open the file and move **Shiba** to **Applications**.
4. Open Shiba. macOS blocks the first launch, so follow the table below.

The macOS app ships as an unsigned GitHub release. The project has no Apple Developer ID and does not notarize the app. So Apple has not checked this build, and macOS cannot confirm who made it. Download it only from the official releases page.

| What you see | What to do |
| --- | --- |
| macOS 15 or later: "Apple could not verify 'Shiba' is free of malware that may harm your Mac or compromise your privacy" | Select **Done**. Open **System Settings → Privacy & Security**, scroll to **Security**, and select **Open Anyway** next to Shiba. Enter your password, then select **Open**. |
| macOS 14 or earlier: "'Shiba' cannot be opened because the developer cannot be verified" | In Finder, Control-click **Shiba** in **Applications** and select **Open**. Select **Open** again. |
| "'Shiba' is damaged and can't be opened. You should move it to the Trash" | Delete that copy and download it again from the releases page. If a new copy shows the same message and you choose to trust it, run the command below. |

This command removes the download block from this one app. Use it only for a copy from the official releases page:

```bash
xattr -dr com.apple.quarantine /Applications/Shiba.app
```

macOS can block the app again after a macOS update or after you move the app. The same steps open it again. They allow one app and do not add a signature.

### Windows and Linux

Releases are set up to include the macOS app only. Build the app from source on Windows or Linux.

| System | What you get |
| --- | --- |
| Windows (x64) | An `.exe` installer. You choose the folder. It adds a Start menu entry and a desktop shortcut named **Shiba**. |
| Linux | An `AppImage` file. The tray icon depends on your desktop environment. |

### Build from source

You need Node.js 22.23.4 or later, pnpm 12 or later, and a copy of the repository.

```bash
pnpm install
pnpm --filter @shiba/desktop start
```

`start` builds the app and opens it. To make an installer for your system, run `pnpm --filter @shiba/desktop dist`. The files go to `apps/desktop/release/`.

## Connect the app to your server

The first time you open an installed app, it shows **Connect to Shiba**.

1. Choose **Shiba Cloud** for the hosted service at `app.tryshiba.dev`, or **Self-hosted server** for your own. Access to the hosted service is by invitation.
2. For your own server, enter the **Server address**, such as `https://shiba.example.com`. If you type only the host name, the app adds `https://`.
3. Select **Continue**.

An installed app accepts only `https://` addresses. A build that runs from source opens the hosted service at first, and it also accepts `http://localhost`.

To use a different server later, select **Change Shiba URL…** in the tray or the **File** menu. If the server does not load, the app returns to this page and shows the error code.

## Sign in

Sign in inside the app window. The window can open your Shiba server, Cloudflare Access, and the sign-in pages of Google, GitHub, Microsoft and Slack. Every other link opens in your normal browser.

A sign-in that opens a pop-up finishes in your browser, and the app window stays signed out. Use a sign-in method that stays in the same window.

Local runs are for deployment operators, the people who run the Shiba installation. If you are not one, the tray shows **Local runs need an operator account** after you sign in. Approval notifications also stay off. The dashboard and team rooms in the window still work. Room messages and mentions never appear as desktop notifications.

## Pair this computer

Pair the computer in your browser. The app cannot pair itself.

1. Open your Shiba server in a browser. Go to **Remote Access** and select **Add computer**.
2. Run the one-time command on this computer. It needs a copy of the Shiba repository and Node.js 22.23.4 or later.
3. Wait until the computer appears in the list.
4. Stop the command, for example with Ctrl+C. Only one daemon can run at a time.
5. Restart Shiba Desktop, because it does not notice a new pairing while it is open. The tray then shows **Connected · idle**.

If the tray shows **Another daemon is running**, the command from step 2 is still active. Stop it, then select **Retry**.

To stop work on this computer, select **Disconnect this computer** in the tray. For the full pairing guide, see [Your computers](/docs/remote-access/).

## Read the tray status

| Status | What it means |
| --- | --- |
| **Sign in to Shiba** | The app has no session that can use local runs. |
| **Local runs disabled on this Shiba** | The server does not allow local runs. |
| **Not connected** | This computer is not paired yet. |
| **Paired to another Shiba** | This computer is paired with a different server. |
| **Starting…** | The daemon is starting. |
| **Connected · idle** | Paired and ready. |
| **Running** | A local task is in progress. |
| **Offline · retrying** | The daemon cannot reach the server, or it is restarting. |
| **Revoked · reconnect** | Someone revoked the pairing on the server. Pair again. |
| **Another daemon is running** | A second daemon is active. Stop one of them, then select **Retry**. |
| **Daemon crashed · View logs** | The daemon failed too many times. Read the logs, then select **Retry**. |

The menu below the status has these items:

- **Harnesses** lists the coding tools the daemon found. A tool with `(listed only)` cannot run local tasks.
- **Open Shiba** and **Approvals** open the dashboard.
- **Quick Panel**, **Dictate** and **Take Screenshot…** start the actions described below.
- **Connect this computer…** opens **Remote Access**. It does not pair the computer.
- **Notifications** and **Start at login** are both on until you turn them off.
- **Change Shiba URL…**, **View logs**, **Check for updates** and **Quit** manage the app.

On macOS, the app stays in the menu bar when you close the window. On Windows and Linux, closing the window quits the app.

If you quit during a local run, the app asks you first. Quitting stops the run, and Shiba reports it as failed.

## Get notifications

- **Approval needed** means a new request waits for a decision. Shiba checks every 30 seconds. It does not notify you about requests that waited before the app started.
- **Local run finished** means a local task ended. **Local run couldn't report its result** means the server refused the result.

Select a notification to open the right page. Notifications never show repository names, and the app never approves or rejects anything.

## Use the shortcuts

| Action | Windows and Linux | macOS |
| --- | --- | --- |
| Quick Panel | **Ctrl+Shift+Space** | **⌘⇧Space** |
| Dictate | **Alt+Shift+D** | **⌥⇧D** |
| Take Screenshot… | **Alt+Shift+S** | **⌥⇧S** |

The same actions are in the tray and in the **File** menu. If another app already uses a shortcut, that shortcut does nothing in Shiba. The menu items still work.

### Send a message with the quick panel

The quick panel is a small window that stays on top of other windows. It sends one message to a group chat in a team workspace.

1. Open the panel.
2. Choose the workspace and the group chat. The panel remembers the last group chat that you chose in each workspace.
3. Type a message. Select **Attach file** or **Screenshot** to add one file.
4. Press **Enter** or select **Send**.

You need a team workspace. A file needs a message with it. Press **Esc** to hide the panel.

The panel checks who is signed in each time it opens, and **Send** waits for that check. Your draft stays while you are signed in. When you sign out, or another person signs in on this computer, the panel clears the draft and its file.

### Dictate a message

1. Start dictation. The panel opens and records at once.
2. Speak, then press the shortcut again, press **Esc**, or select **Stop dictation**.
3. Check the text in the message box, then send it.

The app sends the recording to your Shiba server. The server turns it into text with a Workers AI speech model. A recording can be up to 25 MB. Shiba records only while dictation is on, and it stops when the panel closes. macOS asks once for microphone access.

### Take a screenshot

1. Start the capture. The screen shows an overlay.
2. Drag to select an area, or select **Window…** or **Whole screen**. Press **Esc** to cancel.
3. The image goes into the quick panel. Nothing is sent until you select **Send**.

In the app window, a group chat has its own **Screenshot** button. That image goes into the chat's message box. A page cannot take a screenshot on its own. It needs your click, and it can ask only once every ten seconds.

An image can be up to 20 MiB. Shiba saves a PNG, or a JPEG when the PNG is too large.

On macOS, the first capture asks for Screen Recording access. If you refused it, open **System Settings → Privacy & Security → Screen & System Audio Recording**. Turn on Shiba there. Then quit and open Shiba again.

## Run a task on this computer

Before you start, pair the computer. Install OpenCode, Claude Code or Codex on it, and sign in to that tool. The daemon uses the tool and its account directly. For Claude Code, you can sign in from **Settings → Providers** with **Sign in with Claude Code**.

> **A local task runs as you.** A local task can use your files and your login environment on this computer. Read the exact request before you approve it.

1. Open a thread in your personal workspace and prepare the task. In a chat, select **Turn into task**. It works only in your personal workspace.
2. Open the **Cloud** or **Local** selector and choose **Local (Paired computer)**. If you have more than one, choose the computer.
3. Send the task.
4. Read the approval card, then approve it. The task starts on your computer.

You can choose a computer that is online and has the coding tool that the task uses. A local task cannot use environment variables, attachments or repository setup. See [Task settings](/docs/task-settings/) for the other options.

## Open a site in the local browser

**File → Open Local Browser** opens a separate window named **Shiba Local Browser**. It is for you. An employee cannot open it, and the dashboard cannot control it.

1. Enter the address and select **Review site**.
2. Read the text, then select **Approve and open**.
3. Use the page yourself. Or enter the exact label of a visible button and select **Click button**.
4. Select **Stop** when you finish.

Your approval covers one site address only. If the page goes to another site, the session stops. The window blocks pop-ups, downloads, permission requests and requests to other sites, so some sites do not work in it. It never uses your normal browser cookies, and it clears its own data when you stop.

## Update, find logs or uninstall

**Updates.** The app checks for an update at launch and every six hours. The release setup does not include the file that this check needs, so the app cannot update itself. Download the next version from the releases page and repeat the first-launch steps.

**Logs.** Select **View logs** to open the folder. `main.log` and `daemon.log` keep up to 5 MB each, plus one older file.

**Uninstall.** Revoke the pairing in [Your computers](/docs/remote-access/) first, because removing the app does not revoke it. Then:

| System | Steps |
| --- | --- |
| macOS | Quit the app. Delete it from **Applications**, then delete `~/Library/Application Support/Shiba`. |
| Windows | Uninstall Shiba from **Settings → Apps**, then delete `%APPDATA%\Shiba`. |
| Linux | Delete the AppImage and the app's data folder. |

The data folder holds the server address, the window position, your tray settings, the logs and the sign-in session. Pairing data is separate, in `~/.shiba-local`. Delete that folder too if you no longer use this computer with Shiba.

## Open Shiba from a link

An installed app opens two kinds of link and ignores every other `shiba://` link:

- `shiba://open/<view>` opens a dashboard page, such as `shiba://open/approvals`.
- `shiba://pr?url=https://github.com/<owner>/<repo>/pull/<number>` opens that pull request in your browser.

## Related

- [Your computers](/docs/remote-access/)
- [Approvals and control](/docs/approval-gates/)
- [Remote access setup](/docs/remote-access-setup/) for the person who runs the server
