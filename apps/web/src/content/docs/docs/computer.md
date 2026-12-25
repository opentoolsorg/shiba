---
title: Cloud computer
description: Give one approved cloud run a temporary desktop, watch its screen, take control for a manual step, and find the recording afterwards.
---

A cloud computer is a temporary Linux desktop with a browser, inside one approved cloud run. Use it when a task needs a screen and you want to watch or step in. It starts when the run starts. When the run ends, the desktop, its browser profile and any unsaved files are deleted. An AI employee can keep some files for its next task. See [Files that an employee keeps](/docs/context-and-memory/#files-that-an-employee-keeps).

## Request a computer

1. In a private thread, write the task and select **Turn into task**. Then choose **Cloud** as the run target.
2. Turn on **Cloud computer** and choose a display size: 1024×768, 1280×800, 1440×900 or 1920×1080.
3. Send the task. The approval card says **Uses a cloud computer**.
4. Review and approve the task.

The approval fixes the computer and its display size. Nobody can add or change them later without a new approval.

## Share a computer in a room

You and your team can use the same computer as the employee.

1. In a shared room, open **Work** and choose the employee.
2. Choose **Cloud sandbox** and turn on **Cloud computer**.
3. Send the request, then review and approve it in the room.

Everyone in the room can watch the screen on the task. Each person who can request work in that room can take control, one at a time. They then have the same access as the task: its approved repository, its allowed hosts and its model account. Approve a computer only in a room where you trust those people.

Only the account that owns the installation can start cloud work. People who joined by invitation can watch and help, but they cannot start a computer.

## Watch the screen

Open **Computer** on the running task. Shiba streams the screen at up to five frames a second. If the stream is not available, the view takes a new picture about every two seconds.

Only a person who is allowed to see the run can open its screen. Up to 20 people can watch one screen at the same time.

## Take control

1. Choose a **Manual step** if one fits: sign-in, CAPTCHA, payment or other.
2. Select **Take control**. Select the screen, then click, type or scroll.
3. Select **Done — return to agent** when you finish.

The employee's screen tools are refused while you have control. They are not queued for later. Your control ends after about 60 seconds without input, and watching does not extend it. The employee's other work continues while you have control.

The run's receipts record each take-over and hand-back.

**Warning:** Do not type passwords, access tokens, recovery codes, card codes or other secrets into the desktop. Everyone who can see the run can see the screen, and the screen is recorded.

## Ask Chat about the desktop

Select **Use this run’s cloud computer for this message** before you send a Chat message. It applies to that one message and that one run.

Chat asks you to confirm each click, drag, key press, typed text, app launch and group of actions. An action that submits a form, buys something or deletes something must also say so and be confirmed.

## Find the recording

After a successful run, Shiba tries to save two private files to **Outputs**:

- the final screenshot
- an MP4 recording of the desktop, up to 8 MB, with a chapter for each action

The recording includes what you did while you had control. A failed recording does not fail the run. Screenshots that an employee takes on purpose can also appear in **Outputs**.

For a task in a team workspace, find these files in the **Library** of that workspace. Only the person who asked for the task sees them.

## Network and credential limits

The desktop can reach only the hosts allowed for the approved run. The sandbox denies other outbound traffic. GitHub access is still limited to the approved repository. Shiba adds model and GitHub credentials outside the desktop, so they are not stored in it.

The browser starts with a fresh profile and no saved logins. For an app that needs an account, use [Connections and tools](/docs/connections/).

Take-over does not isolate the desktop from code in the same sandbox. Approve only code that you would let run there.

A cloud computer is not available:

- for team workspace work that does not come from a shared room, such as a team routine
- on a sandbox provider other than Cloudflare
- with a model route that keeps a login inside the container, such as Codex device sign-in or an Antigravity subscription
- when the run has environment variables
- when the installation sets `SHIBA_SANDBOX_EGRESS_ALLOWLIST` or `SHIBA_SANDBOX_ENV_PASSTHROUGH`

## Costs

The desktop uses container CPU and memory only in runs that ask for it. Normal container and storage charges apply. See [Runtime costs and limits](/docs/runtime-limits/).

If you host Shiba, note that all cloud runs use the same sandbox image. That image includes the desktop software, so it is larger for every run.

## Other ways to use a computer

- A **shared computer** is a separate offline desktop for people in a team room. It never joins a run and takes no input from an employee.
- [Your own computer](/docs/remote-access/) can run approved tasks after you pair it. A cloud computer does not connect to it or use its logins.
- [Browser live view](/docs/browser/) opens one website in Chat, without a run.
