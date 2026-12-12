---
title: Chat commands
description: Stop work, pick a quicker or more thorough reply, and quiet Shiba in a thread, the same way in every chat app.
---

Chat commands are short words you send Shiba to control a thread instead of giving it a task. They work the same in Slack, Discord, Microsoft Teams, Telegram and the dashboard chat. A command never starts work and never creates an approval.

Your administrator turns chat commands on for Slack, Discord, Teams and Telegram. In the dashboard they are always available.

## Send a command

Send the command as the whole message, starting with `!`:

```text
!stop
```

Anything else in the message makes it a normal task, so `!stop the build from failing` is a task, not a command.

Where Shiba has a slash command, you can also send the command word after it:

| App | Without `!` |
| --- | --- |
| Telegram | `/shiba stop` |
| Discord | `/shiba task: stop` (only you see the answer) |
| Teams | `@Shiba shiba stop` |

In Discord and Teams channels, mention Shiba with the command, for example `@Shiba !stop`. In Slack, send the command as a reply in the task's thread, or mention Shiba with it. Slack's `/shiba` slash command has no thread, so it only explains where to send a command.

## Commands

| Command | What it does |
| --- | --- |
| `!stop` | Cancels the work running in this thread. Only people who can approve work in that app can stop it. |
| `!fast` | The next task you send in this thread uses low reasoning effort, for a quicker answer. |
| `!deep` | The next task you send in this thread uses high reasoning effort, for a more thorough answer. |
| `!mute` | Shiba stops answering follow-up messages in this thread unless someone mentions it. |
| `!unmute` | Shiba answers follow-ups in this thread again. |
| `!help` | Lists these commands. |

### Stop

`!stop` cancels every approved task in the thread that is still queued or running, including the helpers it started. A task that is still waiting for approval isn't affected: press **Reject** on its card instead. If nothing is running, Shiba says so.

In the dashboard, `!stop` stops the reply that is being written. To cancel a task, use **Cancel** on its run card.

### Fast and deep

`!fast` and `!deep` change only the next task sent in the same thread. The choice is shown on that task's approval card, and it still needs approval before it runs. After that task is queued, the thread goes back to its usual setting.

If the agent that runs the task has no reasoning effort setting at that level, Shiba leaves the setting as it is. In the dashboard, the reasoning effort picker shows the choice for your next task and then switches back.

### Mute and unmute

In Slack, Shiba answers replies in a thread it has joined. `!mute` stops that for the thread until someone sends `!unmute`. Mentioning Shiba still works while a thread is muted. You can also add the :checkered_flag: reaction to any message in the thread to mute it.

In Discord, Teams and Telegram, Shiba only answers when you address it, so muting changes nothing there. Muting doesn't apply to the dashboard chat, which only answers your own messages.
