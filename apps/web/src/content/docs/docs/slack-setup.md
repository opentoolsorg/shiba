---
title: Slack setup
description: Install the Shiba app in your Slack workspace, choose who can approve work, and connect each channel to its own repository.
---

This guide is for the person who runs Shiba. For everyday use, see [Slack](/docs/slack/). To give one AI employee its own Slack app, see [Put an employee in Slack](/docs/slack-employees/).

## What you get

- People ask for coding tasks and files by mentioning the bot, sending it a direct message or using `/shiba`.
- One AI employee can answer questions in a channel. [Put an employee in Slack](/docs/slack-employees/#let-it-answer-a-channel-of-the-shared-app) has the steps.
- Approval cards, progress and results appear in the same conversation.
- Only the people you list can approve.
- Finished files can be attached to the thread.

## What you need

- Permission to install an app in your Slack workspace.
- A copy of the Shiba repository, for the app manifest.
- Access to your deployment's secrets. See [Configuration](/docs/configuration/).
- GitHub access that can open pull requests. Repository tasks from Slack ask for one. See [GitHub setup](/docs/github-setup/).
- A connected model. See [Model authentication](/docs/model-auth/).

<span id="configure-access"></span>

| Setting | Needed | What it is for |
| --- | --- | --- |
| `SLACK_SIGNING_SECRET` | Yes | Checks that requests come from Slack |
| `SLACK_BOT_TOKEN` | Yes | Posts replies and cards. Without it, a mention starts nothing. |
| `SLACK_APPROVERS` | Yes | Slack user IDs that can approve, separated by commas. Empty means nobody. |
| `SLACK_CHANNEL_REPOS` | No | A JSON map from channel ID to a GitHub address, such as `{"C0123456789":"https://github.com/owner/repo"}` |
| `SLACK_AGENT_HARNESS` | No | The agent for Slack tasks. If it is not set, Shiba uses `AGENT_HARNESS`, then `claude-code`. |

The bootstrap deploy does not pass `SLACK_AGENT_HARNESS` to the Worker in this version. Use `AGENT_HARNESS` there.

## Steps

### 1. Create the app

1. Copy `slack-app-manifest.yaml` from the repository.
2. In your copy, replace each `YOUR-WORKER.workers.dev` with your Shiba address.
3. In the [Slack app dashboard](https://api.slack.com/apps), create an app from that manifest.
4. Install the app in your workspace.

The manifest sets these addresses for you:

| Slack setting | Path on your Shiba address |
| --- | --- |
| Slash command request URL | `/api/slack/command` |
| Event subscriptions | `/api/slack/events` |
| Interactivity | `/api/slack/interact` |

It subscribes to mentions, direct messages, and messages in the channels that the bot has joined.

**If people cannot write to the bot in a direct message,** turn on the Messages tab in the Slack app's **App Home** settings. The manifest does not set it. You can also add this under `features` in your copy of the manifest:

```yaml
app_home:
  messages_tab_enabled: true
  messages_tab_read_only_enabled: false
```

### 2. Save the settings

1. Copy the signing secret and the bot token from the Slack app.
2. Save them with the approver list in your deployment. Never put them in a URL or a Slack message.
3. If a login service protects your Shiba address, let the three paths above and `/api/slack/employees/*` through. Shiba checks Slack's signature itself.
4. Deploy. With bootstrap, keep the values in the root `.env`.
5. If Slack says that the events address is not verified, open **Event Subscriptions** and try it again.

### 3. Add the bot to a channel

Invite the bot to each channel where your team wants to use it.

Shiba picks the repository in this order: an address in the message, an address earlier in the thread, then the channel map. If it finds none, it asks. The `/shiba` command does not use the channel map. Include an address there, or `workspace:` and a name for a task with no repository.

The bot finds only employees of the personal workspace by default. Hire the employees that you want to use there in your personal workspace.

## Check that it works

First run the check script from the repository root. It posts no message and starts no work:

```sh
node scripts/check-slack-setup.ts \
  --manifest path/to/your-manifest.yaml \
  --operator-env .env \
  --base-url https://your-shiba.example.com \
  --check-install
```

Then try a real request:

1. Mention the bot in a test channel with a small task. Add a repository address, or `workspace:slack-check` for a task with no repository.
2. Check that the approval card appears in the same thread.
3. Ask someone who is not on the list to press **Approve**. Shiba must refuse.
4. Press **Reject**. No work should start.
5. Send a new request, approve it and read the result in the thread.
6. Run `/shiba workspace:slack-check <task>`. Only you can see this card, so you must be an approver yourself.

The final text of a `/shiba` task is private to you too. It needs the `ATTACHMENTS` storage. Use a mention when another person must approve.

The setup status in Shiba shows only that the values are saved. It does not show that Slack can reach Shiba.

## If it fails

| What you see | What to do |
| --- | --- |
| Slack does not accept the events address | Deploy the signing secret first. Then check that no login page blocks the path. |
| `401`, `Invalid Slack signature` | The signing secret belongs to another app or is old. |
| The bot does not answer a mention | Set `SLACK_BOT_TOKEN` and invite the bot to the channel. |
| An approver cannot approve | Add their Slack user ID to `SLACK_APPROVERS`. A name or an email does not work. |
| `Failed to queue the task` | Read the reason. It often means that GitHub publishing is not set up. |
| Files do not arrive | See [Attach result files](#attach-result-files). |
| Nothing arrives in a shared channel | See [Review replies to shared channels](#review-replies-to-shared-channels). |
| `This Slack installation is unavailable` | See the warning in [Let workspace owners install the app](#let-workspace-owners-install-the-app). |

## Change the app's permissions

After you add a scope, reinstall the app in Slack. Then copy the new bot token to `SLACK_BOT_TOKEN` and deploy.

Keep `chat:write`, `chat:write.customize` and `reactions:write`. With `reactions:write`, Shiba answers a short "thanks" with a check mark and not with a new request.

### Attach result files

With `files:write`, Shiba attaches the files of an approved task to the thread that asked. The same scope lets it attach a requested image. The manifest includes this scope.

Without it, Shiba still posts text and a link. It says once that an administrator must add the scope.

To add it to an older app:

1. In the Slack app, open **OAuth & Permissions**. Add `files:write` under **Bot Token Scopes**.
2. Choose **Reinstall to Workspace** and approve the scopes as a workspace admin.
3. Replace `SLACK_BOT_TOKEN` with the new token and deploy.

Shiba does not send missed files later. They stay in Shiba. Ask again to get them in Slack.

To turn off files and requests for images and videos in Slack, set `SHIBA_CHANNEL_OUTPUT_DELIVERY=0`. Text replies continue.

### Review replies to shared channels

A channel shared through Slack Connect shows every reply to another organization. Shiba does not post there on its own.

1. Shiba sends the exact reply to one approver as a direct message.
2. That person presses **Send to external channel**. Only their press sends it.
3. After one hour the draft expires.

The reviewer is the first person in `SLACK_APPROVERS` who is a current member of your workspace. Approval cards for the shared channel go to the same direct message, and the reviewer decides with the buttons there. Shiba never attaches files to a shared channel.

These scopes are in the manifest:

| Scope | Why Shiba needs it |
| --- | --- |
| `channels:read`, `groups:read` | To see if a public or private channel is shared outside |
| `users:read` | To check that the reviewer is in your workspace |
| `im:write` | To open the direct message |

If Shiba cannot tell whether a channel is shared, it posts nothing there. It tells the reviewer which scopes to add.

When Slack limits the message rate, Shiba waits for the time that Slack gives and sends the reply or card once more. It waits at most ten seconds.

## Let workspace owners install the app

This is a separate setup. It lets the owner of a team workspace install the app from Shiba. An app installed this way cannot start tasks from a Slack mention yet. Most teams should use the bot token above.

**Warning:** `SLACK_INSTALLATIONS_ENABLED=true` changes how all Slack requests are handled. The bot from the steps above stops working unless you also set these:

- `SLACK_LEGACY_MODE_ENABLED=true`
- `SLACK_LEGACY_TEAM_ID`: the Slack workspace that uses the bot token
- `SLACK_LEGACY_APP_ID`: the same app ID as `SLACK_OAUTH_APP_ID`

Do not install the app from Shiba in that same Slack workspace. After that, the bot token no longer works there, even if you disable the installation.

### Settings for the operator

| Setting | Value |
| --- | --- |
| `SLACK_INSTALLATIONS_ENABLED` | `true` |
| `SLACK_OAUTH_APP_ID`, `SLACK_OAUTH_CLIENT_ID` | From the Slack app |
| `SLACK_SIGNING_SECRET` | From the Slack app |
| `SLACK_OAUTH_REDIRECT_URI` | An HTTPS address that ends in `/api/slack/installations/callback`, with nothing after it |
| `SLACK_INSTALLATION_KEYRING` | A secret in JSON with `activeKeyId` and `keys`. `keys` maps one to three short key IDs to 64-character hexadecimal keys. |
| `SLACK_OAUTH_PKCE_ENABLED` | `true`, only after you turn on PKCE for the Slack app. Only Slack support can undo that. |
| `SLACK_OAUTH_QUERY_REDACTION_VERIFIED` | `true`, only after you check that your logs hide query strings. The callback address holds temporary sign-in data. |

In the Slack app, add the exact callback address. Also subscribe to `app_uninstalled` and `tokens_revoked`, so that Shiba stops using a removed app.

### Install as the owner

1. Sign in to Shiba as a workspace owner with a verified email, and select the team workspace.
2. Open **Apps**, then choose **Manage Slack installations**.
3. Select the permissions, confirm that you reviewed them, and choose **Prepare Slack authorization**.
4. Choose **Open Slack authorization** within ten minutes and allow the app in Slack.
5. Back in Shiba, review the new installation and choose **Activate reviewed installation**.

If you cancel in Slack, the current installation does not change. To add a permission such as `files:write` later, do the same steps again.

To stop, choose **Disable in Shiba**. This does not remove the app from Slack.

### Link your Slack user

A link tells Shiba which Shiba account belongs to a Slack user. It works only with an app that a workspace owner installed from Shiba. You need it to [make images or videos in Slack](/docs/media-generation/#generate-media-in-slack) with that app. A link gives no access to your files and approves no work.

**First, the person who runs Shiba adds the command.** `slack-app-manifest.yaml` does not include it.

1. In the Slack app, add a slash command named `/shiba-link`.
2. Set its request URL to `/api/slack/command` on your Shiba address.
3. Install the app from Shiba with the permission **Receive slash commands** (`commands`).

**Then each person links their own user:**

1. Sign in to Shiba with a verified email and select the team workspace.
2. Open **Apps** and choose **Review my Slack task drafts**.
3. Enter the installation ID in **Managed installation ID**. The workspace owner finds it under **Manage Slack installations**.
4. Choose **Begin identity link**. Shiba shows a command with a secret. It works once, for ten minutes.
5. In Slack, send that command, such as `/shiba-link <secret>`. Never post the secret as a normal message.
6. Slack names the Shiba account. If it is yours, choose **Accept link**.
7. Back in Shiba, choose **Refresh**. Check your Slack user ID, then choose **Confirm this identity**.

To remove the link, choose **Revoke identity** in the same place.

## Copy the history of a Slack channel into a room

An owner or admin of a team workspace can copy a Slack channel into a [room](/docs/collaboration/). Everyone in the room can then read those messages, so check who is in the room first.

1. In Shiba, open **Settings → Slack and Teams**. An owner installs the Slack app there, if the page does not show an installed app. A `SLACK_BOT_TOKEN` in your deployment is not enough.
2. Choose these permissions for the app: `channels:history`, also `groups:history` for a private channel, and `users:read` for the names. If an installed app does not have them, install it again.
3. In Slack, invite the Shiba app to the channel.
4. In Shiba, choose **Connect** if the page shows **Not connected**.
5. Select the room and enter the Slack channel ID, such as `C0123456789`.
6. Choose **Copy history once**, or choose **Link channel** to also keep both sides in sync.

Shiba copies what people wrote, with their Slack name, the time and the thread. Without `users:read`, you see the Slack user ID and not the name. It does not copy reactions, files or messages from apps. But when a person replied to the message of an app, Shiba copies that message too, so the replies keep their thread. A message that had a file names the file. Copied messages do not count as unread, and their authors do not become members of the room. You cannot copy a direct message between two people.

A long channel takes time, because Slack limits how fast Shiba can read. You can close the page. To end the copy, choose **Stop**. Messages that are already in the room stay there.

You can copy the same channel again. Shiba adds only the messages that the room does not have. It does not change a message that somebody edited or deleted in Slack after the first copy.

If you link the channel to the room later, the link updates the messages that somebody edited in Slack. A message that somebody deleted in Slack between the copy and the link stays in the room.

A room can already have a thread from [Copy a Slack thread into a team room](#copy-a-slack-thread-into-a-team-room). Copy the channel into another room then, or the room shows that thread two times.

## Copy a Slack thread into a team room

You can copy new messages from one Slack thread into a Shiba [room](/docs/collaboration/). The room's members can then read that thread, so check who is in the room first.

1. Allow the channel and its owner in `SLACK_CANVAS_OWNERS`. The default allows none.
2. In Slack, mention the bot in the thread. Shiba then knows the thread.
3. In the room, the room owner opens the **Slack** tab, selects the thread and chooses **Link**.

Shiba copies only later messages in that thread. A Slack user does not become a Shiba account. To stop the copy, choose **Revoke**.

### Send a room message to Slack

This is off by default. Turn it on with these settings:

| Setting | Value |
| --- | --- |
| `SLACK_ROOM_OUTBOX_ENABLED` | `true` |
| `SLACK_BOT_TOKEN` | A bot token from the same Slack workspace as the thread. |
| `SLACK_APPROVALS_CHANNEL` | The channel that holds the thread. Messages go to this channel only. |
| `DASHBOARD_APPROVERS` | The people who may approve a message. |

Each message needs its own approval. The approver must be on the list and must be an active member of the room. The author must still be a member when Shiba sends it. Shiba checks both again, with the link and the exact text, just before it sends.

If the network fails during a send, Shiba marks the message **unknown**. It never sends that message again by itself. Check Slack first. If you revoke the link, Shiba sends nothing more. A send that already started can still finish.

A change to the Slack app's events or permissions needs a Slack admin. The admin reviews the change and reinstalls the app.

## Related

- [Slack](/docs/slack/): how your team asks for work and approves it
- [Approvals](/docs/approval-gates/): what an approval allows
- [Setup walkthrough](/docs/onboarding/): connect the rest of the installation
- [Readiness](/docs/readiness/): checks before your whole team starts
