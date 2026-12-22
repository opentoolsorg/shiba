---
title: Microsoft Teams setup
description: Connect a self-hosted Shiba to Microsoft Teams, choose who can approve work, and test the first request in a real chat with your team.
---

This guide is for the person who runs Shiba. It covers one Microsoft Teams tenant and one Shiba team workspace. It works with the public Teams cloud, not with government or national clouds.

## What you get

- People mention **@Shiba** in a channel or a group chat to ask for work. They can also write to it directly.
- Approval cards and results appear in the same conversation.
- Only the people you list can approve.

Teams tasks use your deployment's own runtime, GitHub access and model. The team workspace only controls the connection.

## What you need

- Someone who can create an Azure Bot and change your deployment.
- Someone who can upload a custom app to Teams.
- An owner of the Shiba team workspace, with a verified email.
- GitHub access that can open pull requests. Repository tasks from Teams ask for one. See [GitHub setup](/docs/github-setup/).
- A connected model. See [Model authentication](/docs/model-auth/).

| Setting | Needed | Value |
| --- | --- | --- |
| `TEAMS_APP_ID` | Yes | The bot's Microsoft App ID. In Entra it is the Application (client) ID. |
| `TEAMS_APP_PASSWORD` | Yes, as a secret | The **value** of the Entra client secret, not its ID |
| `TEAMS_APP_TENANT_ID` | Yes | The Directory (tenant) ID |
| `TEAMS_WORKSPACE_ID` | Yes | The ID of your Shiba team workspace. It starts with `ws_`. |
| `TEAMS_APPROVERS` | Yes | Entra **user object IDs** that can approve, separated by commas. An email does not work. |
| `TEAMS_CHANNEL_REPOS` | No | A JSON map from a channel or chat ID to a GitHub address, such as `{"19:example@thread.tacv2":"https://github.com/owner/repo"}`. A channel ID covers every thread in the channel. For one thread only, use its full ID, which ends in `;messageid=…`. |
| `TEAMS_AGENT_HARNESS` | No | The agent for Teams tasks. If it is not set, Shiba uses `AGENT_HARNESS`. |

To find the workspace ID, sign in to Shiba and open `/api/workspaces` on your Shiba address. Find your workspace by name and copy its `workspaceId`.

## Steps

### 1. Create the bot in Azure

1. In the Azure portal, create an **Azure Bot** with the app type **Single Tenant**. An existing Entra app must be in the same tenant and allow **Accounts in this organizational directory only**.
2. Copy the Application (client) ID and the Directory (tenant) ID.
3. In the Entra app, create a client secret. Copy its value.
4. In the bot's **Configuration**, set the **Messaging endpoint** to:

   ```text
   https://your-shiba.example.com/api/teams/messages
   ```

5. In the bot's **Channels**, turn on **Microsoft Teams**. Select the public commercial cloud if Azure asks.

If a login service protects your Shiba address, let this path through with its `Authorization` header. Shiba checks Microsoft's token itself. Keep the rest of Shiba protected.

### 2. Configure Shiba

1. Save the settings above in your [deployment configuration](/docs/configuration/). Never put the client secret in the Teams app, a message or a URL.
2. Apply the database migrations that come with your version of Shiba.
3. Deploy.

### 3. Turn on the connection

1. Sign in to Shiba as the workspace owner and select the workspace from `TEAMS_WORKSPACE_ID`.
2. Open **Extensions**, then choose **Manage Microsoft Teams connection**.
3. Choose **Enable Teams in Shiba**.

Shiba now accepts messages from Teams. This does not install the app in Teams.

### 4. Install the app in Teams

1. In your copy of the Shiba repository, build the app package with Python 3. Use the value of `TEAMS_APP_ID`:

   ```sh
   python3 apps/web/scripts/package-teams-app.py "YOUR_MICROSOFT_APP_ID"
   ```

   The file is `apps/web/.build/teams/shiba-teams.zip`. It holds no secrets.

2. In Teams, go to **Apps → Manage your apps → Upload an app**. Choose **Upload a custom app** and select the file.
3. Add the app for yourself, to a team or to a group chat.
4. In Shiba, choose **Refresh Teams status**. **Teams installation** should show **Installation observed**.

If you cannot upload the app, ask your Teams admin. They can allow custom apps or add it for you. **Installation observed** means that Shiba saw at least one installation. It does not mean that the app is in every conversation.

## Check that it works

1. In a channel or a group chat, mention the bot. Choose **@Shiba** from the list, so that it is a real mention:

   ```text
   @Shiba https://github.com/owner/repo Summarize how the tests are organized.
   ```

2. Check the repository and the task on the card. Shiba refuses a task of more than 1,500 characters, so that the card shows all of it.
3. Ask someone who is not on the list to press **Approve**. Shiba must refuse.
4. Press **Reject**. No work should start.
5. Send a new request, approve it and read the result in the conversation.

In a one-to-one chat, write the request without a mention. In channels and group chats, Shiba ignores messages that do not mention it. If you also mention a colleague, the name stays in the task text, and Shiba does not notify them.

If the work changes files, Shiba posts a second card for the publication. Only an approval of that card opens a pull request. If you reject it, the changes stay unpublished.

## If it fails

| What you see | What to do |
| --- | --- |
| **Not configured** in Shiba | Check the four required IDs and the secret. Then check that you selected the right workspace. |
| `Configure TEAMS_APPROVERS before connecting.` | Add at least one user object ID and deploy. |
| `Microsoft couldn't issue a bot token` | Check the app ID, the tenant ID and the secret value. The secret may have expired. |
| **Not yet observed** after the installation | Check the messaging endpoint. Then remove the app in Teams and add it again. |
| The bot does not answer | Check that the connection is enabled and that you used a real mention. |
| `You are not on the approver list.` | Use the person's object ID from Entra, not their email or Teams ID. |
| `No repository` | Add the address to the request, or map the conversation in `TEAMS_CHANNEL_REPOS`. |
| `Failed to queue the task` | Read the reason. It often means that GitHub publishing is not set up. |

## Optional: files and earlier messages

Both are off by default.

### Send result files

1. Set `SHIBA_TEAMS_FILE_UPLOAD=1`. Keep `SHIBA_CHANNEL_OUTPUT_DELIVERY=1`, which is the default.
2. Add `"supportsFiles": true` to the bot entry in `apps/web/teams-app/manifest.template.json`.
3. Build the package again and install it in Teams.

In a one-to-one chat, Shiba asks before it saves a file. If the person chooses **Allow**, the file goes to their OneDrive and appears in the chat. Without an answer in 24 hours, Shiba no longer delivers that copy. In channels and group chats, Shiba posts a card that opens the file in Shiba after sign-in.

### Read earlier messages

1. Set `SHIBA_TEAMS_GRAPH_HISTORY=1`.
2. In the Entra app, add the Microsoft Graph application permission `Chat.Read.All`. For linked channels, add `ChannelMessage.Read.All`.
3. Ask a tenant admin to grant consent.

These permissions cover all chats or channels in the tenant, so check them with your admin first. Shiba uses them for group chats and for linked channels. It cannot read earlier messages in a one-to-one chat.

### Channel sync is not ready

Shiba has server support to keep one Teams channel and one Shiba room in sync. In this version, the app does not open its setup screen. So you cannot link a channel from the app yet.

## Turn it off

To stop, choose **Disable Teams in Shiba** in the connection panel.

- Open approval cards stop working. They do not come back when you enable Teams again.
- A task that someone already approved can continue. A reply that is already on its way can still arrive.
- Enabling Teams again does not repeat old requests. Send a new message.

This does not remove the app from Teams. Uninstall it there as a separate step.

## Related

- [Approvals](/docs/approval-gates/): what an approval allows
- [Chat commands](/docs/chat-commands/): stop work or quiet a conversation
- [Readiness](/docs/readiness/): checks before your whole team starts
