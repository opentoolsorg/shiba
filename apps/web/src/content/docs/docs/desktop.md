---
title: Desktop app
description: Install Shiba Desktop, connect it to your server, pair this computer, and run tasks that need local access.
---

Shiba Desktop is the same dashboard in a desktop window, with three additions: a tray menu that reports what this computer is doing, notifications for approvals and local runs, and a supervised local daemon so a task can run on the machine in front of you.

The app adds no authority. Signing in, approving work, and publishing results all work the same way they do in a browser. See [Your computers](/docs/remote-access/) for the pairing model and [Approvals and control](/docs/approval-gates/) for what each approval covers.

| What the app gives you | What it does not change |
| --- | --- |
| A window that keeps the dashboard open, plus a tray that shows local run state. | Approvals. Every run still waits for the approval that mints it. |
| Native notifications for pending approvals and finished local runs. | Permissions. The app signs in as you and holds no separate grant. |
| A daemon that runs local tasks and restarts after a crash. | Credentials. Model tokens stay on the Worker, never on this machine. |
| A local browser window for you to approve an exact origin in. | Agent control of your desktop. The app cannot drive other apps. |

## Get the app

The macOS build ships as an unsigned GitHub release. Download `Shiba-<version>-arm64.dmg` or `Shiba-<version>-x64.dmg` from the [releases page](https://github.com/opentoolsorg/shiba/releases), or the matching `.zip`. The `-arm64` build is for Apple silicon and the `-x64` build is for Intel Macs. No Windows or Linux package is attached to a release yet; build those from source below.

Unsigned means this project has no Apple Developer ID and does not notarize the app. Apple has not reviewed this build, macOS cannot verify who made it, and the first launch is blocked. Expect this:

| What you see on first launch | What to do |
| --- | --- |
| On macOS 15 and later: "Apple could not verify 'Shiba' is free of malware that may harm your Mac or compromise your privacy", with **Done** and **Move to Trash** | Select **Done**, open **System Settings → Privacy & Security**, scroll to **Security**, select **Open Anyway** next to Shiba, authenticate, then select **Open**. macOS remembers the choice for this copy of the app. |
| On macOS 14 and earlier: "'Shiba' cannot be opened because the developer cannot be verified" | In Finder, Control-click **Shiba** in Applications, select **Open**, then select **Open** again in the dialog. |
| "'Shiba' is damaged and can't be opened. You should move it to the Trash" | Delete that copy and download it again from GitHub Releases. If a fresh copy from the official release shows the same warning and you choose to trust it, clear quarantine for that copy only: `xattr -dr com.apple.quarantine /Applications/shiba.app`, then open the app. |

macOS may repeat the block after you update macOS or move the app. The same steps clear it again. These steps allow one app on your machine; they do not add a signature, and nothing else about the app changes. The app itself is the same dashboard the hosted server serves, and every run still needs the same approval.

To build the app from source instead:

```bash
pnpm install
pnpm --filter @shiba/desktop start
```

`start` builds the app and opens it on the machine you run it from. To produce installers, run `pnpm --filter @shiba/desktop dist`. They land in `apps/desktop/release/`. Building needs Node 22.23.4 or later and the repository checkout. A locally built macOS app is ad-hoc signed the same way as the release, so it runs on Apple silicon, and Gatekeeper treats it as unidentified in the same way when it carries a quarantine flag.

## Install by platform

| Platform | Package | Notes |
| --- | --- | --- |
| macOS (Apple silicon and Intel) | Unsigned `.dmg` and `.zip` from the GitHub release | Ad-hoc signed only: no Developer ID, no notarization. Gatekeeper blocks the first launch until you allow the app in **System Settings → Privacy & Security**. |
| Windows x64 | NSIS `.exe` installer | Not one-click, so you can choose the install directory. Adds a Start menu entry and a desktop shortcut named **Shiba**. A per-user install lands under `%LOCALAPPDATA%\Programs\Shiba`. |
| Linux | `AppImage` | Configured as the only Linux target. No Linux build runs in CI today, so a Linux package has to be built locally. |

The app registers the `shiba://` URL scheme when it is packaged. Linux tray behaviour depends on your desktop environment's status notifier support.

## First run

The first launch opens **Shiba Desktop setup**, a small window titled **Connect to Shiba**. Choose where your work runs:

- **Shiba Cloud** for the hosted service at `app.tryshiba.dev`.
- **Self-hosted server** for a deployment you run.

Enter the **Server address**, such as `https://shiba.example.com`, and select **Continue**. A bare host name gets `https://` added. Only loopback addresses may use plain `http://`, and only in a build that runs from source; an installed app accepts `https://` only.

The window stores one thing: the server address, in `config.json` in the app's data directory with owner-only permissions. On macOS that directory is `~/Library/Application Support/Shiba`. Your account, provider credentials, and approvals stay on the server.

To point the app at a different server later, use **Change Shiba URL…** in the tray or **File → Change Shiba URL…** in the app menu. The window rebuilds and the local daemon probe restarts. A server that cannot be reached returns you to the setup window with its error code, and the tray reports **Offline · retrying**.

## Sign in

Sign-in happens inside the app window. The window may load your Shiba origin, Cloudflare Access, and the identity providers Shiba supports: Google, GitHub, Microsoft, and Slack. Any other link opens in your system browser, and pop-ups always open in the browser.

That matters for sign-in methods that open a pop-up: the pop-up completes in your browser, and the app window is not part of that session. A redirect-style sign-in, where the provider returns to the server and the server returns to the app, completes inside the window.

Team rooms work the same for every member. Local runs and approval notifications need a deployment operator account. A signed-in member who is not an operator sees **Local runs need an operator account** in the tray and gets no approval notifications. Room messages and mentions never appear as desktop notifications, for any account.

## Pair this computer

Pairing is the browser flow described in [Your computers](/docs/remote-access/), and the app does not shortcut it. Inside the app window, the Remote Access page says so: "To pair this machine, open this Shiba in your browser and use Add computer there." The app never mints a pairing token.

1. Open your Shiba server in a browser and select **Add computer**.
2. Run the one-time command on this machine. It needs a Shiba repository checkout and Node 22.23.4 or later.
3. Wait for the computer to appear in the list, then check the tray.

If you leave that first daemon running, the app's own daemon cannot take over and the tray reports **Another daemon is running**. Stop the command-line daemon, then choose **Retry**.

The app can miss a pairing made while it was running. Restart the app, or wake the machine from sleep, to pick it up.

To stop running work on this machine, select **Disconnect this computer** in the tray. The tray item **Connect this computer…** opens Remote Access; it does not pair anything by itself.

## The tray

The tray icon carries one status line, then the menu. On macOS the icon follows the system menu bar theme; on Windows and Linux it is a colour image.

| Status | Meaning |
| --- | --- |
| **Sign in to Shiba** | The window has no usable session. |
| **Local runs disabled on this Shiba** | This deployment does not enable local runs. |
| **Local runs need an operator account** | You are signed in as a team member. Team rooms still work. |
| **Not connected** | No pairing for this computer yet. |
| **Paired to another Shiba** | The pairing belongs to a different server. |
| **Starting…** | The daemon is starting. |
| **Connected · idle** | Paired and ready. |
| **Running** | A local task is in progress. |
| **Offline · retrying** | Heartbeats are failing; the daemon keeps retrying. |
| **Revoked · reconnect** | The pairing was revoked on the server. Pair again. |
| **Another daemon is running** | A second daemon holds the lock. Stop one of them. |
| **Daemon crashed · View logs** | The daemon stopped after repeated failures. |

Below the status, the menu offers:

- **Harnesses** when the daemon reports them. A harness listed as `agy (listed only)` is detected but cannot run locally.
- **Open Shiba** and **Approvals**.
- **Quick Panel**, **Dictate**, and **Take Screenshot…**, each with its keyboard shortcut shown beside it.
- **Retry** after a conflict or a crash.
- **Disconnect this computer** while connected, or **Connect this computer…** to open Remote Access.
- **Notifications** and **Start at login**, both on by default.
- **Change Shiba URL…**, **View logs**, **Check for updates**, and **Quit**.

Starting at login applies to a packaged build and starts the app normally; there is no hidden start.

On macOS, closing the window hides it and the app keeps running in the tray. On Windows and Linux, closing the last window quits the app. Quitting during a local run asks for confirmation, because quitting stops the run and reports it failed.

## Notifications

With **Notifications** on, the app tells you about two kinds of event.

An approval that needs you appears as **Approval needed**. The app checks for approvals every 30 seconds and stays silent for approvals that were already pending when it started. A click opens the approvals list. The app never approves or rejects anything.

A finished local run appears as **Local run finished**, with a second message, **Local run couldn't report its result**, when the server rejects the result. A click opens Settings → Activity.

Notifications never include repository names.

## Send a message with the quick panel

The quick panel is a small window that stays on top of other windows and posts one message to a team workspace's group chat without opening the dashboard.

Press **Ctrl+Shift+Space** (**⌘⇧Space** on macOS), or select **Quick Panel** in the tray or in **File**. Choose the workspace and the group chat, type a message, then press **Enter** or select **Send**. Select **Attach file** to add a file and **Screenshot** to capture the screen. The panel remembers the last group chat you used in each workspace. **Esc** stops a recording in progress, and hides the panel when nothing is recording.

The panel checks who is signed in each time it opens, and **Send** waits for that check. Your draft stays while you are signed in. When you sign out, or another person signs in on this computer, the draft and its attachment are cleared.

The panel sends only to team workspace group chats. An account with no team workspace sees "The quick panel sends to a team chat" and an **Open Shiba** button instead of the composer. Until you type something, an attachment alone cannot be sent, and the panel shows "Write a message to send with the attachment." Sending a message starts no employee run and needs no approval.

## Dictate a message

Press **Alt+Shift+D** (**⌥⇧D** on macOS), or select **Dictate** in the tray, in **File**, or in the quick panel. The panel opens and starts recording; a status line reads "Listening… press the dictation shortcut or Stop when you are done." Press the shortcut again, select the **Stop dictation** button, or press **Esc** to finish. The app uploads the recording to your Shiba server, which transcribes it and puts the text in the message box. Edit the transcript before you send it.

The recording goes to `/api/voice/transcribe` on your server, which uses a Workers AI speech-to-text model. A recording is limited to 25 MB and a failed transcription says why. Shiba records only while you have started dictation, and a recording stops when the panel is hidden. macOS asks once for microphone access.

## Capture a screenshot

Press **Alt+Shift+S** (**⌥⇧S** on macOS), select **Take Screenshot…** in the tray or in **File**, or select **Screenshot** in the quick panel or in a group chat's message box. A capture overlay covers the screen:

- Drag to select an area.
- Select **Window…** to pick another window, or **Whole screen**.
- Press **Esc** or select **Cancel** to stop.

The image is attached to your message in the quick panel or in the group chat, and nothing is sent until you select **Send**. A capture is saved as PNG, or as JPEG when the PNG would exceed 20 MiB; a capture larger than that is refused.

On macOS the first capture asks for Screen Recording permission. If you turned it off, turn Shiba back on in **System Settings → Privacy & Security → Screen & System Audio Recording**, then quit and reopen Shiba. A screenshot the dashboard asks for must follow your own click in the Shiba window: a page cannot take one on its own, only one capture runs at a time, and a second request within ten seconds is refused with "Wait a few seconds before taking another screenshot."

If another app already owns one of these three shortcuts, that shortcut does nothing in Shiba; the tray and **File** menu entries still work.

## Run a task on this computer

Local runs use the same composer as any other task. Switch the thread to **Work** mode, open the run target, and choose **Local (Paired computer)**; if several computers qualify, choose one from the **Computer** list. Then send the task and approve the run card. The confirmation reads "Queued — approve the run card to execute on this computer."

A computer is eligible when its heartbeat is recent, it is not offline, and its harness is one the daemon can run: OpenCode, Claude Code, or Codex. Local runs cannot take environment variables, attachments, or repository setup.

The harness CLIs must be installed and signed in on this machine, because the daemon uses them directly. For Claude Code, Settings → Providers offers **Sign in with Claude Code**, which runs `claude auth login` on this computer and reports back. The daemon inherits your login shell environment, minus the variables it needs for its own connection.

See [Task settings](/docs/task-settings/) for the rest of the composer and [Your computers](/docs/remote-access/) for status and revocation.

## The local browser window

**File → Open Local Browser** opens a separate window named **Shiba Local Browser**. It is a window for you, not a tool for an agent: the dashboard has no control bridge to it, and no employee can open it.

1. Enter the site address and select **Review site**.
2. Read the consent text, then select **Approve and open**.
3. Drive the page yourself, or hand one visible button to Shiba by entering its exact label and selecting **Click button**.
4. Select **Stop** when you finish.

Approval covers one exact origin. Any request to another origin is cancelled, and navigating the main frame to another site stops the session and revokes the approval. Pop-ups, downloads, HTTP authentication prompts, browser permissions, and WebRTC are all denied. The window keeps its own temporary site data and is cleared when you stop; it never reads your normal browser cookies.

The window reports that native window control is unavailable. It cannot capture or control other applications, and it does not persist logins.

## Logs, updates, and uninstall

**View logs** opens the app's log directory. `main.log` and `daemon.log` rotate at 5 MB each, keeping one previous file.

**Check for updates** runs the same check the app runs at launch and every six hours in a packaged build. This channel publishes no update feed. On failure, `main.log` records a JSON entry with `"event":"update-check"` and `"state":"failed"`. Download the next release manually and repeat the first-launch steps if macOS blocks it.

To remove the app, delete the application and then delete its data directory:

- macOS: quit the app, then remove `~/Library/Application Support/Shiba`.
- Windows: uninstall Shiba from Settings → Apps, then remove `%APPDATA%\Shiba`.
- Linux: delete the AppImage and the data directory the app created for it.

Deleting the data directory forgets the server address. It does not revoke a pairing; revoke that in [Your computers](/docs/remote-access/).

## Links the app handles

Packaged builds open two kinds of `shiba://` link:

- `shiba://open/<view>` opens a dashboard view, using the same view names the dashboard uses.
- `shiba://pr?url=https://github.com/<owner>/<repo>/pull/<number>` opens that pull request in your system browser.

Any other `shiba://` link is ignored.
