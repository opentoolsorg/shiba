---
title: Telegram setup
description: Connect a Telegram bot to a self-hosted Shiba, choose who can approve work, and test the first request in a real chat with your team.
---

This guide is for the person who runs Shiba. For everyday use, see [Telegram](/docs/telegram/).

## What you get

- People send a task with `/shiba` in a private chat or a group.
- Approval buttons, progress and results appear in the same chat.
- Only the people you list can approve.

## What you need

- A Telegram account, to create the bot.
- Access to your deployment's secrets. See [Configuration](/docs/configuration/).
- GitHub access that can open pull requests. Repository tasks from Telegram ask for one. See [GitHub setup](/docs/github-setup/).
- A connected model. See [Model authentication](/docs/model-auth/).

| Setting | Needed | What it is for |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Yes | The bot's token |
| `TELEGRAM_WEBHOOK_SECRET` | Yes | Checks that updates come from Telegram |
| `TELEGRAM_APPROVERS` | Yes | Telegram user IDs that can approve, separated by commas. Empty means nobody. |
| `TELEGRAM_CHAT_REPOS` | No | A JSON map from chat ID to a GitHub address, such as `{"-1001234567890":"https://github.com/owner/repo"}` |
| `TELEGRAM_AGENT_HARNESS` | No | The agent for Telegram tasks. If it is not set, Shiba uses `AGENT_HARNESS`. |
| `SHIBA_TELEGRAM_FREE_TEXT` | No | Set `1` to accept requests without `/shiba` |

## Steps

1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`. Copy the token.
2. Create the webhook secret with `openssl rand -hex 32`. Telegram allows letters, digits, `_` and `-`.
3. Save the token, the secret and the approver IDs in your deployment, then deploy. Never paste the token or the secret in a chat or a task.
4. If a login service protects your Shiba address, let `/api/telegram/webhook` through. Shiba checks the secret itself.
5. Tell Telegram where to send updates. Set both values in your shell first:

   ```sh
   curl "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
     --data-urlencode "url=https://your-shiba.example.com/api/telegram/webhook" \
     --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
     --data-urlencode 'allowed_updates=["message","callback_query"]'
   ```

   Pass the secret only as `secret_token`. Never add it to the webhook URL.

6. Add the bot to the group where your team wants to use it.

### Optional: accept plain messages

Set `SHIBA_TELEGRAM_FREE_TEXT=1` to accept a request without the command.

- In a private chat, every message to the bot is a request.
- In a group, a message counts only when it mentions `@YourBot` or replies to the bot.

Each request still needs approval, and `/shiba` keeps working. You can leave BotFather's privacy mode on.

The bot cannot read earlier messages. Shiba sees only the message that asks for the task.

## Check that it works

1. Send `/help` to the bot. It answers with the command format.
2. Send `/shiba https://github.com/owner/repo <task>` with a small task.
3. Check the repository and the task on the card.
4. Ask someone who is not on the list to press **Approve**. Shiba must refuse.
5. Press **Reject**. No work should start.
6. Send a new request, approve it and read the result in the chat.

## If it fails

Ask Telegram for the last delivery error:

```sh
curl "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getWebhookInfo"
```

| What you see | What to do |
| --- | --- |
| Delivery error `503` | The bot token or the webhook secret is not set on the Worker. |
| Delivery error `401` | The secret in Shiba differs from the one you gave to `setWebhook`. Register the webhook again. |
| A redirect or a login page | Your login service blocks the webhook path. |
| `You are not on the approver list.` | Add that person's numeric user ID to `TELEGRAM_APPROVERS`. |
| `No repository` | Add the address to the request, or map the chat in `TELEGRAM_CHAT_REPOS`. |
| `Failed to queue the task` | Read the reason. It often means that GitHub publishing is not set up. |
| The bot ignores a group message | Use `/shiba`, or turn on plain messages and mention the bot. |

Telegram requests do not appear in the dashboard's approval list. Decide them in the chat.

## Related

- [Telegram](/docs/telegram/): how your team sends and approves tasks
- [Approvals](/docs/approval-gates/): what an approval allows
- [Chat commands](/docs/chat-commands/): stop work or quiet a chat
