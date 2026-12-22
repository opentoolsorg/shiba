---
title: Chat commands
description: Stop work, pick a faster or deeper reply for the next task, or mute Shiba in a thread, with short commands in any chat app.
---

Use chat commands to control a thread, not to give Shiba a task. They work in Slack, Discord, Microsoft Teams, Telegram and the dashboard chat. A command never starts work and never creates an approval.

In the dashboard, commands are always on. For the other apps, your administrator sets `SHIBA_CHAT_COMMANDS=1` on the Worker and applies database migration `0098_chat_thread_controls.sql`.

## Send a command

Start with `!` and send the command as the whole message:

```text
!stop
```

If the message holds more words, Shiba reads it as a task. `!stop the build from failing` is a task.

| App | How to send a command |
| --- | --- |
| Slack | Reply in the task's thread with `!stop`, or mention Shiba with it. |
| Discord | `@Shiba !stop`, or `/shiba task: stop`. Only you see the answer to the slash command. |
| Teams | `@Shiba !stop`, or `@Shiba shiba stop`. In a one-to-one chat you do not need the mention. |
| Telegram | `/shiba stop` in a group. In a private chat, `!stop` also works. |
| Dashboard | `!stop` in the message box. |

In Slack, `/shiba stop` does not control a thread. It only tells you where to send the command.

## Pick a command

| Command | What it does |
| --- | --- |
| `!stop` | Cancels the work that runs in this thread. Only people who can approve work in that app can use it. |
| `!fast` | Uses low reasoning effort for the next task in this thread. The answer comes faster. |
| `!deep` | Uses high reasoning effort for the next task in this thread. The answer is more thorough. |
| `!mute` | Shiba stops answering follow-ups in this thread, unless someone mentions it. |
| `!unmute` | Shiba answers follow-ups in this thread again. |
| `!help` | Lists these commands. |

### Stop work

`!stop` cancels every approved task in the thread that waits in the queue or runs. It also cancels the helpers those tasks started. If nothing runs, Shiba says so.

`!stop` does not touch a task that still waits for approval. Choose **Reject** on its card.

In the dashboard, `!stop` stops the reply that Shiba is writing. To cancel a task, choose **Cancel run** on its card.

### Choose fast or deep

`!fast` and `!deep` change only the next task in the same thread. That task still needs approval. Its approval card shows the choice. After Shiba queues the task, the thread goes back to its usual setting.

Some agents have no reasoning effort setting. Shiba then changes nothing.

### Mute a thread

Mute matters in Slack, where Shiba answers replies in a thread it has joined. A mention still works in a muted thread.

You can also mute a Slack thread with the :checkered_flag: reaction on any of its messages. For this, your administrator must add the `reaction_added` event and the `reactions:read` scope to the Slack app. The app manifest in the repository does not include them.

In Discord, Teams and Telegram, Shiba answers only when you address it. Mute changes nothing there. It also changes nothing in the dashboard chat.

## Related

- [Slack](/docs/slack/)
- [Discord](/docs/discord/)
- [Telegram](/docs/telegram/)
- [Approvals](/docs/approval-gates/)
