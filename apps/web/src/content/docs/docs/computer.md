---
title: Agent cloud computer
description: Watch and temporarily control the desktop of an approved cloud run.
---

A cloud computer is a temporary Linux desktop in one approved Cloudflare sandbox run. It has a browser and starts only when the run starts. The desktop, browser profile and unsaved files are destroyed with the sandbox; it never stays on between runs.

## Request and approve a computer

1. In a private task thread, choose **Cloud**, enable **Cloud computer**, and choose a display size before sending your task.
2. Review the task and its **Uses a cloud computer** label on the approval card. The display size is frozen with the approval, so neither the desktop nor its dimensions can be added or changed silently later.
3. Open **Computer** on the running task. The view samples the screen about every two seconds when open. It isn't a live video stream. After a successful run, Shiba also tries to save an MP4 proof-of-work recording with action chapters and the final screenshot to private **Outputs**; recording failure does not fail the run.
4. Select **Take control**, choose the manual step when relevant, and press **Done — return to agent** when finished. The agent's screen tools are refused during takeover rather than queued. Sending input extends the roughly one-minute idle deadline; merely watching the screen does not. Takeover pauses screen tools only, not the agent's other work.

Only a person authorized to see the run can open its screen or take control. Takeover and hand-back appear in the run's receipts. Live frames aren't saved automatically. Explicit agent screenshots can appear as private files in **Outputs**. To ask Chat about the running desktop, select **Use this run’s cloud computer for this message** before sending. This applies to one message and one run. Chat asks for confirmation before clicks, typing, key presses, or a batched screen action. Agent actions that submit a form, buy, or delete must explicitly declare that risk and carry confirmation before the desktop driver accepts them. Inside the sandbox, the approved run's desktop helper coordinates control; takeover isn't an isolation boundary against code running in that sandbox.

## Network and credential limits

The desktop doesn't grant Internet access beyond the hosts selected for the approved run. The sandbox denies other outbound traffic. GitHub access is still limited to the approved repository, and Shiba attaches model and GitHub credentials at egress, not in the desktop. The browser starts with a fresh profile and no saved logins.

Don't type passwords, access tokens, recovery codes or other secrets into the desktop. The screen is visible to authorized run viewers, and the cloud computer isn't a password vault. Use [Connections & tools](/docs/connections/) for accounts that require credentials. The cloud computer is unavailable in shared rooms, on other sandbox providers, with routes that keep a login inside the container (including Codex device auth and Antigravity subscription), or when per-run environment variables or deployment-wide extra egress hosts or environment passthrough are configured.

The sandbox image includes Xvfb, the openbox lightweight window manager, Chromium, and ffmpeg. The desktop layers added about 371 MB compressed in a local amd64 build. All cloud runs use the larger image, but the desktop processes start and use container CPU and memory only for opted-in runs. Container and storage charges still follow the [runtime costs and limits](/docs/runtime-limits/).

## Other ways to use a computer

- A **shared computer** is a separately reviewed, offline desktop for people. It never attaches to a run or accepts agent input.
- A [paired computer](/docs/remote-access/) is your own machine running a Shiba daemon. The cloud computer doesn't connect to your machine or use its logins.
