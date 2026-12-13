# Chat channel adapters

[`ports/channel`](../apps/backend/src/ports/channel/index.ts) defines the
inbound transport and outbound `ChannelAdapter` contracts. Slack, Discord,
Telegram, Teams and email each register one definition in the
[channel registry](../apps/backend/src/ports/channel/registry.ts).
New channels should implement those contracts and exercise the shared
[contract suite](../apps/backend/src/ports/channel/contract-suite.ts).

## Slack

The orchestrator's threaded posts, outbox retries and approval cards use the
[existing Slack adapter](../apps/backend/src/channels/slack/index.ts). Posts
return the Slack channel and message timestamp, with the original thread ID
when replying. Native fields carry Slack blocks; the Slack adapter also accepts
a persona override. Email approval cards post unthreaded and use the Slack
app's own appearance.

These posts use the configured `SLACK_BOT_TOKEN`. Inbound verification still
requires `SLACK_SIGNING_SECRET`; its absence does not disable outbound posts.
Managed OAuth token lookup and revocation, private command replies, and inbound
routes are unchanged. Do not substitute a global bot token for a managed
installation token.

The orchestrator builds the cards, and the existing Slack interaction handler
parses their approval pointers. Posting a card or verifying a signed delivery
does not authorize an actor to resolve an approval.

## Chat commands

Every chat intake (Slack mentions and thread replies, the Slack `/shiba`
command, Discord interactions and gateway mentions, Telegram, Teams) and the
dashboard composer parse control commands with one shared parser,
[`parseChatCommand`](../packages/shared/src/chat-commands.ts). A command is the
whole message: `!stop`, `!fast`, `!deep`, `!mute`, `!unmute` or `!help`. Where
the channel has a command word (`/shiba` in Telegram, the Discord `task`
option, `shiba` in Teams), the bare word also counts. Text after the command
makes it a normal task. The user guide is
[Chat commands](../apps/web/src/content/docs/docs/chat-commands.md).

The backend side lives in
[`chat-commands.ts`](../apps/backend/src/chat-commands.ts) and is off unless
`SHIBA_CHAT_COMMANDS=1`. With the flag off, the intakes behave as before and
`!stop` is just task text. The dashboard composer always recognizes commands,
because they only change the page.

- **No approvals or runs.** A command returns before any queueing, approval
  card, UI-block fallback or employee lookup. `!fast` and `!deep` only record a
  tier for the next queued task.
- **Stop.** `!stop` lists the thread orchestrator's runs
  (`GET /api/runs?view=summary`) and sends the existing cancel
  (`DELETE /api/runs/:runId`) for each active top-level run; the orchestrator
  cancels the run tree. Approvals that are still pending are not runs and stay
  untouched. Only people on the channel's approver list (`SLACK_APPROVERS`,
  `DISCORD_APPROVERS`, `TELEGRAM_APPROVERS`, `TEAMS_APPROVERS` by AAD object ID)
  may stop. Discord defers `/shiba task: stop` privately and edits in the
  result. Teams has one orchestrator per task, so stop resolves the
  conversation's recent task threads from `teams_task_replies`.
- **Tiers.** `!fast` maps to `low` and `!deep` to `high`
  (`CHAT_REPLY_TIER_EFFORT`). The next task queued in the same thread gets that
  `reasoningEffort` if its harness supports the level; otherwise the queue body
  is unchanged. The effort is part of the frozen approval input and shows on
  the approval card. The tier is cleared after a successful queue.
- **Mute.** State is stored per thread in the D1 table
  `chat_thread_controls` (migration `0098`), keyed by the thread name (Slack,
  Discord, Telegram) or `teams:conversation:<id>` (Teams). Only Slack answers
  unmentioned thread replies, so only Slack reads the mute: a muted thread
  ignores follow-up `message` events, while `app_mention` still works. A
  `reaction_added` event with `:checkered_flag:` also mutes the thread, which
  needs the `reaction_added` bot event and the `reactions:read` scope. The
  older history-based "mute"/"unmute" phrases in Slack thread context are
  separate and unchanged.
- **Read failures fail open.** If the controls table can't be read, the thread
  is treated as unmuted with no tier, and the intake logs a warning.

Slack delivers a mention in a thread as both `app_mention` and `message`; the
intake answers a command once, from the `app_mention` copy. Telegram groups
with privacy mode on may not deliver a plain `!stop` to the bot; `/shiba stop`
always reaches it.

## Microsoft Teams

The [Teams adapter](../apps/backend/src/channels/teams/index.ts) posts and
edits through the Bot Framework Connector. Two depth features are off by
default and each has its own flag:

- **File delivery** (`SHIBA_TEAMS_FILE_UPLOAD=1`). Approved run outputs reach
  the Teams conversation that asked for the task through the saved Connector
  reply address. In a one-to-one chat Shiba posts a file consent card; the
  bytes wait in the `ATTACHMENTS` bucket for 24 hours, and only after the user
  presses Allow does Shiba upload them to the OneDrive URL Teams returns and
  post a file card. Group chats and channels have no bot file API, so they get
  an Adaptive Card that opens the output in Shiba behind the dashboard
  sign-in. See [`channels/teams/files.ts`](../apps/backend/src/channels/teams/files.ts).
  The Teams app manifest must declare `supportsFiles: true` for consent cards
  to appear.
- **History and recent** (`SHIBA_TEAMS_GRAPH_HISTORY=1`). Microsoft Graph reads
  with the same app's client-credentials Graph token teams-sync uses, minted in
  `TEAMS_APP_TENANT_ID` (must be a tenant UUID). Group chats read
  `/chats/{id}/messages`; channels read the root and replies of the thread, and
  only when teams-sync has linked that channel (`sync_channel_links`), because
  the Connector conversation id does not carry the Graph team id. Personal chats
  stay unsupported. The app needs Graph application permission to read chat and
  channel messages, with tenant admin consent.

Reactions stay unsupported: the Connector has no call to add one, and Graph's
`setReaction` accepts delegated user permission only. Author and place name
lookups also stay unsupported.

## Telegram

The Bot API has no message history call and intake stores no messages, so
Telegram `history` and `recent` stay unsupported. The command form
`/shiba <repo> <task>` always works. With `SHIBA_TELEGRAM_FREE_TEXT=1` the
webhook also takes a plain message as the task text: any message in a private
chat, and in a group a message that replies to the bot or mentions it. The
mention is removed before the text is parsed, and the request then follows the
same repository resolution, employee routing and approval card as the command.
In groups the bot's privacy mode decides which messages Telegram delivers at
all; replies and mentions are always delivered.

## Email attachments

With `SHIBA_EMAIL_ATTACHMENTS=1`, the `send_email` and `send_reply` mailbox
tools accept up to 10 Shiba file ids (10 MiB in total). The files are read and
their name, type, size and SHA-256 are frozen into the `email_send` approval
payload at request time, so the approval hash covers them and the approval
text lists every attachment. At release Shiba reads the bytes again and sends
only if each file still matches its frozen digest; otherwise nothing is sent
and the execution is recorded as failed. The `SEND_EMAIL` binding builds the
MIME message. The `attachments` field is advertised to agents only while the
flag is on; a call that still sends it with the flag off is refused rather
than sent without the files. See [`email-attachments.ts`](../apps/backend/src/email-attachments.ts).

## Connect links

When `SHIBA_CONNECT_FROM_CHAT=1` and an employee call in a Slack, Teams,
Discord or Telegram thread stops on an app the person has not connected, the
thread gets one message with a Connect button: a Slack link in the message
text, a Telegram inline URL button, a Discord link button, or a plain link in
Teams. The link is single-use, bound to one person and expires in 24 hours. See
[workspace-integrations.md](workspace-integrations.md#connect-from-chat).

## Notes for AI

- Capability flags must stay honest: a capability is in `capabilities` only
  when the adapter can do it with the current flags and bindings. The contract
  suite runs with every depth flag off.
- Teams output refs name the task thread key (`teams:task-…`), not the
  Connector conversation; channel output delivery compares refs to that key.
- A Teams consent pointer is redeemable only from the conversation it was
  posted to, and the pending object is deleted before the upload, so one
  consent uploads at most once. Do not turn the pointer into a capability.
- Email attachments are bound to the approval by the frozen digest; never
  resolve file ids again at release or accept a new list after approval.
- Telegram free text must never bypass the approval card; it only replaces
  the `/shiba` prefix as the source of task text.
