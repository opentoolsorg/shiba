---
title: Routines & reminders
description: Schedule recurring reports, choose where they are posted, and let employees follow up later in a conversation.
---

Routines repeat a task on a schedule, such as a weekday summary of open support tickets or a report on the first of each month. Reminders are one-off follow-ups that an employee posts back into the same conversation later.

Neither one skips approval. Every scheduled run still waits for a person to approve it, and a report is posted only after the approved run finishes.

## Create a report routine

1. Open **Tasks** and choose **Routines**.
2. Choose **New report routine** and describe what the report should cover.
3. Pick a cadence. **Weekdays** at 09:00, **Weekly** on Monday at 09:00, and **Monthly** on day 1 cover the common report schedules; **Custom cron** accepts any five-field expression that runs at most every five minutes.
4. Set the time zone and, optionally, the AI employee whose instructions the routine should use.
5. Optionally add places to post the report (see below), then choose **Create routine**.

You can also turn a finished task into a routine with **Repeat this…** on that task.

Use the switch on a routine to pause or resume it. A paused routine requests nothing until you turn it back on.

## Choose where the report goes

The report always appears in the routine's history under **Routines**. With **Edit delivery** you can also post it to up to five of these places:

- **Slack channel or DM** — a channel you are a member of, or your own direct message with Shiba. Shiba does not post a report to a channel shared with another organization.
- **Teams conversation** — a conversation where Shiba already replies, in a workspace you belong to.
- **Email** — your own address, or the address of a member of the routine's team workspace.

Shiba checks these places against your own access when you save them, and checks again before each report is sent. If your access has changed, that report is not sent and the routine's delivery list says why. Each report is posted once per run, even if delivery is retried.

Posting outside Shiba must be turned on for the deployment. Ask your administrator if adding a Slack, Teams or email destination is refused.

## Try a routine without sending it

Choose **Start test run** on a routine to run it once. A test run still needs approval, refuses and records every write, and never posts its report to Slack, Teams or email. Use it to check what the report will say before the schedule starts.

## Ask for a reminder in a conversation

In a dashboard thread, Slack, Teams, Discord or Telegram conversation, ask an employee to follow up later — for example, "remind us on Friday at 10:00 to check whether the invoice was paid" or "nudge me tomorrow if nobody has answered". The employee schedules a reminder in that same conversation.

- A reminder can be set from one minute to one year ahead.
- A conversation can hold up to 15 scheduled reminders at a time.
- **Only if nobody replied** posts the reminder only when nobody wrote in the conversation after it was set.
- Reminders are posted within about five minutes of their time, using the same reply rules as the employee's progress messages in that channel.

A reminder is a message only. It does not start work, request approval or grant access.

**Upcoming reminders** under **Routines** lists the scheduled reminders in your workspace. Choose **Cancel** to remove one before it is posted. Employees can also list and cancel the reminders in the conversation they are working in.

Reminders must be turned on for the deployment. If an employee says it cannot schedule one, ask your administrator.

## For administrators

Both features are off by default.

| Setting | Turns on |
| --- | --- |
| `SHIBA_ROUTINE_DELIVERY=1` | Posting routine reports to Slack, Teams and email. Reports in **Routines** work without it. |
| `SHIBA_CONVERSATION_REMINDERS=1` | The reminder tools for employees, the reminder list and reminder delivery on the cron tick. |

Email delivery uses the deployment's outbound email binding. Teams delivery needs Microsoft Teams to be connected.
