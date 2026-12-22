---
title: Check-ins and weekly digest
description: Get a short summary of what waits on you at the times you choose. You can also get a weekly digest of your runs and decisions.
---

A check-in is a short summary that Shiba sends at times you choose. For example, 9:00 and 15:00 on weekdays. It tells you what changed and what waits on you. You can also get a weekly digest.

Check-ins are off until you turn them on for yourself. In the app, you can set them only in your personal workspace.

## Turn on check-ins

1. Select **Personal workspace** in the workspace menu, then open **Settings → Notifications**.
2. Under **Check-ins**, select **Send me check-ins**.
3. Choose up to four times, in steps of five minutes.
4. Choose the days.
5. Check the time zone. It starts as UTC. Choose **Use** next to it to take your browser's time zone.
6. Choose **Save check-ins**.

These settings cover your personal workspace. The server can keep separate settings for each team workspace, but the app has no page for them yet. While a team is selected, Settings opens **Team** instead.

If Settings says that check-ins are not turned on, Shiba saves your choices but sends nothing. Ask your administrator to turn them on.

## What a check-in contains

- **Approvals waiting on you.** Only requests that you can decide yourself.
- **Finished runs since your last check-in,** with how many completed, failed or were cancelled.
- **Runs that need a look.** Runs that failed, and runs that stopped making progress.
- **Automations scheduled later today** in your time zone.
- **Workspace credits,** when billing is on. A balance of $5 or less is enough to send a check-in on its own.

Each list shows up to three items and the total count. Your first check-in covers the last day. Later ones go back seven days at most.

If there is nothing to report, Shiba sends nothing.

Shiba builds the check-in from its own records. No AI model reads your work to write it. If Shiba cannot read part of the data, the check-in says so.

A check-in only reports. It never approves, retries, cancels or starts anything.

## Where it arrives

Each check-in appears in the notification inbox in Shiba. Shiba also sends it by browser push, Slack direct message or email. You must set those up for your account first. To stop one of them, change your notification channels. You can keep check-ins on.

A check-in can arrive up to 30 minutes late. Shiba never sends the same one twice.

## Weekly digest

The app offers the digest in your personal workspace, where you are the owner.

1. Open **Settings → Notifications**.
2. Under **Check-ins**, select **Send me the weekly digest**.
3. Choose a day and a time, then choose **Save check-ins**.

The digest covers the last seven days:

- runs completed
- approvals decided, with how many were approved and rejected
- median time from a request to its approval
- estimated time saved

Shiba sends no digest for a week with no completed runs and no decisions.

Shiba keeps the 25 most recent decisions in each approval queue. When a queue is full, the digest says that its approval figures cover only those decisions.

### How the time-saved estimate works

The estimate is the number of completed runs multiplied by a number of minutes. The default is 15 minutes, so 12 completed runs give about 3 hours.

This is an assumption. Shiba does not measure how long the work takes a person. The digest always calls the figure an estimate and shows the calculation.

You can change the minutes under **Time-saved estimate** in **Settings → Notifications**.

## For administrators

Set `SHIBA_CHECKINS=1` on the deployment to send check-ins and digests. They run on the five-minute scheduled job and need the database migration `0100_proactive_checkins.sql`.

## Related

- [Settings](/docs/settings/): your other notification choices.
- [Approvals](/docs/approval-gates/): decide the requests that a check-in lists.
- [Automations](/docs/automations/): schedule the work that a check-in shows for later today.
