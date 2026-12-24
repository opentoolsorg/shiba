---
title: Routines and reminders
description: Schedule a report that repeats, choose where Shiba posts it, and ask an employee to remind you later in the same conversation.
---

A routine repeats a task on a schedule, such as a weekday summary of open support tickets. A reminder is one message that an employee posts later in the same conversation.

A task routine never skips approval. Each scheduled run waits for a person to approve it. Shiba posts the report only after the approved run finishes.

Open task routines from your personal workspace. The app does not show them while a team workspace is selected.

## Team routines

An employee in a team workspace can write a result at a set time. A team routine starts without a new approval. It has no connected apps, no web access and no files.

## Create a report routine

1. Open **More → All tasks** and choose **Routines**.
2. Choose **New report routine**.
3. Enter a name and describe what the report must cover.
4. Choose a **Cadence**: **Daily**, **Weekdays**, **Weekly**, **Monthly** or **Custom cron**.
5. Set the time and the time zone.
6. Optional: choose the employee whose instructions the routine uses.
7. Optional: add places to post the report.
8. Choose **Create routine**.

**Custom cron** takes a five-field expression that runs at most once every five minutes. A monthly routine skips a month that does not have the chosen date.

By default, a routine skips a run while the previous one still waits for approval. Clear **Skip while the previous run is waiting for approval** to change that.

### Repeat a task you already ran

Open a completed task and choose **Repeat this…**. The composer has the same button for a task that you are writing.

### Pause a routine

Use the switch on the routine. A paused routine asks for nothing until you turn it on again. A pause does not cancel a request that already waits for approval, or a run in progress.

## Run only when a web page changes

Enter a public HTTPS address in **Watch URL** when you create the routine. Shiba reads the page at each scheduled time.

- The first read is only a baseline and asks for nothing.
- After that, Shiba asks for a run only when the page changes.
- If nothing changed or the read failed, the routine shows the reason as **Last skip**.

The page must be 16 KB or smaller, and must open without a sign-in or a redirect. Do not put a password or token in the address.

## Choose where the report goes

The routine's history always keeps the report. Choose **Edit delivery** to also post it to up to five places:

| Place | What you enter | What you can choose |
| --- | --- | --- |
| Slack channel or DM | The channel ID, for example `C0123ABCD` | A channel you are in, or your own direct message with Shiba |
| Teams conversation | The conversation key, which starts with `teams:` | A conversation where Shiba already replies, in a workspace you belong to |
| Email | An email address | Your own address. For a routine in a team workspace, also a member's address |

Shiba does not post to a Slack channel that you share with another organization.

Shiba checks your access when you save, and again before each report. If your access has changed, it does not send the report. The routine shows **Not sent** and the reason. Shiba posts each report at most once to each place.

A posted report holds up to 3,500 characters. Shiba posts nothing when the run fails, or when the employee has no update to give.

Your administrator must turn on posting outside Shiba. Ask them if Shiba refuses a Slack, Teams or email place.

## Test a routine first

1. Choose **Start test run** on the routine.
2. Open **Needs you** and approve the test run.
3. Read the result under **Test runs**.

The test run does the task once and refuses every write: repository changes, pull requests and connector writes. Shiba lists each refused write, so you see what the routine tried to do. A test run posts no report outside Shiba and does not change the schedule. You can test a paused routine.

## Ask for a reminder

Ask an employee in a dashboard thread, or in Slack, Teams, Discord or Telegram. For example:

- "Remind us on Friday at 10:00 to check whether the invoice was paid."
- "Remind me tomorrow, but only if nobody has answered."

The employee sets the reminder in that conversation. A reminder is only a message. It does not start work, ask for approval or give access.

- You can set a reminder from one minute to one year ahead.
- One conversation can hold 15 scheduled reminders.
- Shiba posts a reminder within about five minutes of its time.
- With "only if nobody has answered", Shiba posts only when nobody wrote after you set the reminder. If Shiba cannot tell, it does not post.

To cancel one, open **All tasks → Routines** and choose **Cancel** under **Upcoming reminders**. You can also ask the employee to cancel it.

If an employee cannot set a reminder, ask your administrator to turn reminders on.

## For administrators

Both features are off by default.

| Setting | What it turns on |
| --- | --- |
| `SHIBA_ROUTINE_DELIVERY=1` | Reports posted to Slack, Teams and email. Reports inside Shiba work without it. |
| `SHIBA_CONVERSATION_REMINDERS=1` | Reminders: the employee tools, the list and the delivery. |

Reports by email need the deployment's outbound email binding. Reports to Teams need a connected Microsoft Teams.

## Related

- [Automations](/docs/automations/): start work from a recipe, a GitHub event or a Slack message.
- [Approvals](/docs/approval-gates/): what to check before you approve a run.
- [Automation reference](/docs/automation-reference/): schedules, webhooks and limits for developers.
