---
title: Check-ins and weekly digest
description: Get a short summary of what is waiting on you at the times you choose, and a weekly summary of the workspace for owners and admins.
---

A check-in is a short summary Shiba sends you at times you choose, for example 9:00 and 15:00 on weekdays in your own time zone. It tells you what changed and what is waiting on you so you do not have to open every page to find out. Owners and admins can also get a weekly digest of the workspace.

Check-ins are off by default for everyone. You turn them on for yourself.

## What a check-in contains

Shiba builds each check-in from its own records. No model reads your work to write it, so it never guesses or summarises in its own words. A check-in can list:

- **Approvals waiting on you.** Only requests you can decide yourself, the same ones the Approvals page lets you approve or reject.
- **Runs that finished since your last check-in,** with how many completed, failed or were cancelled.
- **Runs that need a look:** runs that failed, and runs still marked as working that have stopped making progress.
- **Tasks waiting on you:** team tasks in review with you as reviewer, or tasks that list you as the person they are waiting on.
- **Automations scheduled later today** in your time zone. Team workspace check-ins leave these out, unless your deployment stores automations per workspace.
- **Workspace credits,** for owners and admins when billing is on. A low or used-up balance is worth a check-in on its own; a healthy balance is only mentioned alongside other news.

If there is nothing to report, Shiba sends nothing. The next check-in then covers the time since the empty one.

A check-in only reports. It never approves, retries, cancels or starts anything. Use the links in Shiba to act on what it lists.

## Turn on check-ins

1. Open **Settings → Notifications**.
2. Under **Check-ins**, select **Send me check-ins**.
3. Choose up to four times. Times use a five-minute step.
4. Choose the days, and check the time zone. **Use** sets it to your browser's time zone.
5. Select **Save check-ins**.

Settings apply to the workspace selected in the workspace switcher. Your personal workspace and each team workspace keep separate check-in settings.

## Where check-ins arrive

Each check-in appears in the dashboard notification inbox. It is also sent through the notification channels you already set up for yourself: browser push, and Slack direct message or email where those are registered for your account. The notification channel preferences you already have apply, so you can turn off a channel without turning off check-ins.

A check-in can arrive up to about half an hour after its time if the deployment's scheduled job runs late; it is never sent twice for the same time.

## Weekly digest for owners and admins

Owners and admins can select **Send me the weekly digest** and choose a day and time. The digest covers the last seven days:

- runs completed
- approvals decided, approved and rejected
- median time from an approval request to its approval
- **estimated** time saved

### How the time-saved estimate works

The estimate is completed runs multiplied by a number of minutes per run. Shiba does not measure how long the work would have taken a person, so the digest always calls this figure an estimate and shows the calculation, for example "12 completed runs × 15 min per run, the default assumption".

Owners and admins set the minutes per completed run under **Time-saved estimate** in **Settings → Notifications**. The default is 15 minutes until someone changes it. In a team workspace the setting is shared by the workspace; in a personal workspace it is yours.

Approval figures come from the recent decisions Shiba keeps for each approval queue. When a queue is full, the digest says that older decisions may be missing.

## For operators

Check-ins only send when the deployment sets `SHIBA_CHECKINS=1`. Until then, members can save their choices and Settings says that check-ins are not turned on yet. Check-ins run on the existing five-minute scheduled job and need migration `0100_proactive_checkins.sql`.
