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

There is no public signed download yet. A signed macOS release needs an Apple Developer account that this project does not have, and no desktop release is published today. [Product status](/docs/product-status/) says the same thing, and it is the page to check before you plan around the app.

You can still build the app and use it:

```bash
pnpm install
pnpm --filter @shiba/desktop start
```

`start` builds the app and opens it unofficially on the machine you run it from. To produce an installer, run `pnpm --filter @shiba/desktop dist`. The installers land in `apps/desktop/release/`. Building needs Node 22.23.4 or later and the repository checkout.

A build that is not signed behaves like any unsigned desktop app. macOS refuses to open it until you clear the quarantine flag or ad-hoc sign it; the repository's `dist:local` script ad-hoc signs a local macOS build so it runs on Apple silicon. Windows treats the installer as coming from an unknown publisher. Both are consequences of an unsigned build, not of the app.

## Install by platform

| Platform | Package | Notes |
| --- | --- | --- |
| macOS (Apple silicon and Intel) | `.dmg` and `.zip` | Hardened runtime and notarization are configured; signing credentials come from the build environment only. |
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

If your deployment issues a dashboard session to deployment operators only, a signed-in member who is not an operator sees the tray stay on **Sign in to Shiba**. The same session limitation turns off approval notifications, because the approval poll cannot read `/api/computers`.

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

**Check for updates** runs the same check the app runs at launch and every six hours in a packaged build. With no published release, the check has nothing to find. An unsigned macOS build cannot update itself.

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
