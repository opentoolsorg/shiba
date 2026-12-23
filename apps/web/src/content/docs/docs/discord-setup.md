---
title: Discord setup
description: Connect a self-hosted Shiba to your Discord server, choose who can approve work, and test the first request in a channel.
---

This guide is for the person who runs Shiba. For everyday use, see [Discord](/docs/discord/).

## What you get

- People send a task with `/shiba`, or by mentioning the bot.
- The **Run with Shiba** command turns an existing message into a task.
- Approval buttons, progress and results appear in the same channel.
- Only the people you list can approve.

## What you need

- Permission to add an app to the Discord server.
- Access to your deployment's secrets. See [Configuration](/docs/configuration/).
- Your email in `DASHBOARD_APPROVERS`. Only those people can connect a server.
- GitHub access that can open pull requests. Repository tasks from Discord ask for one. See [GitHub setup](/docs/github-setup/).
- A connected model. See [Model authentication](/docs/model-auth/).

| Setting | Needed | What it is for |
| --- | --- | --- |
| `DISCORD_PUBLIC_KEY` | Yes | Checks that requests come from Discord |
| `DISCORD_BOT_TOKEN` | Yes | Posts cards and results, and receives mentions |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Yes | Let you connect a server from the dashboard |
| `DISCORD_APPROVERS` | Yes | Discord user IDs that can approve, separated by commas. Empty means nobody. |
| `DISCORD_CHANNEL_REPOS` | No | A JSON map from channel ID to a GitHub address, such as `{"123456789012345678":"https://github.com/owner/repo"}` |
| `DISCORD_AGENT_HARNESS` | No | The agent for Discord tasks. If it is not set, Shiba uses `AGENT_HARNESS`. |
| `DISCORD_OAUTH_REDIRECT_URI` | No | Only when the callback address differs from your dashboard address |

## Steps

### 1. Create the app and save its keys

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Copy the application ID, the public key and the client secret.
3. Create the bot and copy its token.
4. Add this address to the app's OAuth2 redirects:

   ```text
   https://your-shiba.example.com/api/discord/installations/callback
   ```

5. Save the settings above in your deployment, then deploy. Use the application ID as `DISCORD_CLIENT_ID`. Never paste a token or a secret in a chat or a task.

### 2. Set the endpoint

1. If a login service protects your Shiba address, let `/api/discord/interactions` through. Shiba checks the signature itself.
2. In the Discord portal, set the **Interactions Endpoint URL** to:

   ```text
   https://your-shiba.example.com/api/discord/interactions
   ```

Discord tests this address when you save it. Deploy the public key first, or the test fails.

### 3. Connect your server

1. In Shiba, switch to your personal workspace. Discord setup is not in a team workspace.
2. Open **Apps**, open **Advanced**, choose **Accounts and access**, then **Review app setup**.
3. Find **Discord** and choose **Connect a server**.
4. Select the server in Discord and allow the bot.

Shiba asks to view channels, read message history, and send messages in channels and threads. It registers both commands in that server for you. It answers only in servers that you connected this way, not in direct messages.

### Optional: register the command yourself

You can leave `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` out, both together. Then you install the app and register the command with your own tool. Mentions do not work in this setup, and any server with the app can send requests.

Register a `shiba` command with these text options:

| Option | Required | What it holds |
| --- | --- | --- |
| `task` | Yes | The work to request |
| `repo` | No | A GitHub address. Leave it out in a mapped channel. |

## Check that it works

1. In a test channel, run `/shiba` with a small task and a repository.
2. Check the repository and the task on the card. A long task continues in the next messages.
3. Ask someone who is not on the list to press **Approve**. Shiba must refuse.
4. Press **Reject**. No work should start.
5. Send a new request, approve it and read the result in the channel.
6. Mention the bot with a task. A card should appear as a reply. After a deploy, mentions can take about five minutes to start.

## If it fails

| What you see | What to do |
| --- | --- |
| Discord does not accept the endpoint URL | Check `DISCORD_PUBLIC_KEY`, then check that no login page blocks the path. |
| **Missing deployment settings** in Shiba | Add the settings that the message names, then deploy. |
| `Discord didn't finish connecting the server` | Check the redirect address and your place in `DASHBOARD_APPROVERS`. Try again within ten minutes. |
| `/shiba` is missing | Choose **Reconnect** next to the server. |
| `This server is not connected to Shiba.` | Connect the server from the dashboard. |
| `Discord installation setup is incomplete.` | Set both the client ID and the client secret, or neither. |
| `You are not on the approver list.` | Add that person's numeric user ID to `DISCORD_APPROVERS`. |
| `Failed to queue the task` | Read the reason. It often means that GitHub publishing is not set up. |

To stop, choose **Disconnect** next to the server. The bot leaves the server and stops answering there.

Discord requests do not appear in the dashboard's approval list. Decide them in the channel.

## Related

- [Discord](/docs/discord/): how your team sends and approves tasks
- [Approvals](/docs/approval-gates/): what an approval allows
- [Chat commands](/docs/chat-commands/): stop work or quiet a channel
