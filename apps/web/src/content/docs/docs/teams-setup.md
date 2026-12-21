---
title: Microsoft Teams setup
description: Register the Teams bot, install the Shiba custom app, and configure approval for repository tasks.
---

Use this guide to connect a self-hosted Shiba Worker to **one Microsoft Teams tenant and one native Shiba workspace**. This setup is for the public commercial Teams cloud, not a sovereign cloud. You’ll need someone who can configure the Azure Bot and Worker, a Teams user allowed to install the custom app, and a native Shiba workspace owner who can enable the connection.

Before setting up Teams, make sure the Worker has [GitHub access](/docs/github-setup/) for the repository you’ll use and [model provider access](/docs/model-auth/) for the chosen agent harness. The Teams app does not configure either one.

The native workspace owns the connection controls, not the execution authority. Approved Teams tasks use the deployment’s self-hosted runtime, GitHub access, and model configuration. Teams does not use workspace-scoped execution grants.

## 1. Register a single-tenant Azure Bot

1. In the Azure portal, create an **Azure Bot** using the **Single Tenant** app type. If you use an existing Microsoft Entra app registration, choose one in the same tenant with **Accounts in this organizational directory only**. Copy the Application (client) ID and Directory (tenant) ID.
2. In the Entra app registration, create a client secret. Save its **value**, not the secret ID, in your deployment’s secret store.
3. In the Azure Bot’s **Configuration**, set the **Messaging endpoint** to `https://your-shiba.example.com/api/teams/messages`, using your Worker’s public HTTPS hostname. The Connector sends `POST` requests here. If the Worker is behind an interactive sign-in policy, allow the Connector to reach this exact path without a browser session and forward its `Authorization` header. Shiba verifies the signed Bot Connector token; keep dashboard access protected.
4. In the Azure Bot’s **Channels**, enable **Microsoft Teams**. Select the public commercial cloud for messaging if prompted.

## 2. Configure the Shiba Worker

Set these through your [deployment configuration](/docs/configuration/):

| Name | Where to set it | Value |
| --- | --- | --- |
| `TEAMS_APP_ID` | Worker secret | The Azure Bot’s Microsoft App ID, which is the Entra Application (client) ID. |
| `TEAMS_APP_PASSWORD` | Worker secret | The Entra client secret **value**. |
| `TEAMS_APP_TENANT_ID` | Worker environment variable | The Entra Directory (tenant) ID for the Teams tenant. |
| `TEAMS_WORKSPACE_ID` | Worker environment variable | The selected native Shiba workspace’s `ws_…` ID, not its display name or a Teams ID. |
| `TEAMS_APPROVERS` | Worker environment variable | Comma-separated Entra **user object IDs** from that tenant. Use the Object ID from each user’s Entra record, not their email, Teams user ID, or app ID. At least one approver is required to enable Teams. |
| `TEAMS_CHANNEL_REPOS` | Optional Worker environment variable | JSON mapping a Teams channel or chat ID (not the channel name or team ID) to a canonical repository URL. A channel ID covers every thread in that channel. To map one thread only, use its full activity `conversation.id`, which ends in `;messageid=…`. For example: `{"19:example@thread.tacv2":"https://github.com/owner/repo"}`. A repository URL in the request takes precedence. |
| `TEAMS_AGENT_HARNESS` | Optional Worker environment variable | Override the deployment’s `AGENT_HARNESS` for Teams tasks. If omitted, Teams uses `AGENT_HARNESS`. |

Never include the client secret in the Teams package, a message, or the endpoint URL.

To find a workspace ID, sign in to Shiba and open `/api/workspaces` on your dashboard hostname. Find the workspace by name and use its `workspaceId`. Apply the Teams connection D1 migration along with the rest of the deployment migrations.

## 3. Enable Shiba and install the app in Teams

1. Sign in to Shiba as a native workspace owner with a verified email address and select the workspace configured in `TEAMS_WORKSPACE_ID`. Open **Integrations → Manage Microsoft Teams connection** and select **Enable Teams in Shiba**. This enables the Worker connection; it does not upload or install the Teams app.
2. From your Shiba repository checkout, use Python 3 to build the install ZIP. Replace `YOUR_MICROSOFT_APP_ID` with the same Microsoft App ID used for `TEAMS_APP_ID`. The builder sets both manifest IDs and packages the manifest and two icons. It does not read your Worker secrets.

   ```sh
   python3 apps/web/scripts/package-teams-app.py "YOUR_MICROSOFT_APP_ID"
   ```

   The upload file is `apps/web/.build/teams/shiba-teams.zip`. Rebuild it if the bot’s App ID changes.

3. In Teams desktop or web, go to **Apps → Manage your apps → Upload an app → Upload a custom app** and choose the ZIP. Add the app for yourself, to a team, or to a group chat, depending on where you’ll use it. If upload or installation isn’t available, ask your Teams admin to allow custom apps for the installer and target scope or upload and make the app available through the organization’s app catalog.
4. In Shiba, select **Refresh Teams status**. **Teams installation** is separate from **Shiba connection**: Shiba reports **Installation observed** after receiving a signed `installationUpdate` add event. It means Shiba observed an installation, not that the app was added to every conversation.

## 4. Optional: link channel synchronization

Workspace admins can link one Teams channel to one Shiba room from the workspace's Teams sync settings. The link form requires the **Microsoft Graph team ID** and the **Teams channel ID**. The team ID is the Teams group's Entra object ID, normally a GUID; it is different from `TEAMS_WORKSPACE_ID`, which remains the native Shiba workspace ID. After linking, Shiba creates the Microsoft Graph subscription and starts newest-first history import. Direct-message sync remains off until each member explicitly enables it for their own account.

## 5. Try a task and check the approval

In a channel or group chat, use the real Teams **@Shiba** mention; plain, unmentioned messages are ignored. If you also mention a colleague, their name stays in the task text. Shiba does not notify them. For example:

```text
@Shiba https://github.com/owner/repo Summarize how the tests are organized.
```

In a one-to-one chat with Shiba, send the question directly: `https://github.com/owner/repo Where are the tests defined?` No mention or command is needed. Include a GitHub repository URL unless you’ve mapped that channel or chat. Keep the task itself to **1,500 characters** so the approval card can show the full text.

Shiba posts an Adaptive Card in the originating conversation with **Approve** and **Reject** (`Action.Submit`). Only users in `TEAMS_APPROVERS` can decide. Nothing starts before approval. Try rejecting a small request first, then approve a new one and check for the completed run summary in the same conversation. The first Teams approval authorizes the run only. When repository changes are ready, Shiba posts a separate publication approval card; only a second allowlisted decision may push the captured files and open a GitHub pull request. Rejecting the publication card leaves the completed run unpublished.

## 6. Optional: result files and conversation history

Both are off by default.

- **Result files**: set `SHIBA_TEAMS_FILE_UPLOAD=1` (channel output delivery with `SHIBA_CHANNEL_OUTPUT_DELIVERY=1` must also be on) and add `"supportsFiles": true` to the bot entry of the Teams app manifest, then reinstall the app. In a one-to-one chat Shiba asks permission with a file card; when the person chooses **Allow**, the file is saved to their OneDrive and shown in the chat. If nobody answers within 24 hours, Shiba discards the held copy. Channels and group chats get a card that opens the file in Shiba, which requires signing in.
- **Conversation history**: set `SHIBA_TEAMS_GRAPH_HISTORY=1`, make sure `TEAMS_APP_TENANT_ID` is your tenant's ID, and grant the bot's app registration Microsoft Graph application permission to read chat messages and channel messages, with tenant admin consent. Shiba can then read earlier messages in group chats and in channels you linked under step 4. One-to-one chat history is not available.

Teams bots cannot add reactions, so Shiba does not react to messages in Teams.

## Disable or remove the app

To stop processing Teams tasks, select **Disable Teams in Shiba** in the connection panel. This does not uninstall the app. Existing approval cards cannot be used after disablement and do not become valid when you re-enable the connection. A run approved before disablement may continue. Shiba suppresses replies from the old connection, but a reply already being sent can still arrive.

Re-enabling does not re-queue a Teams message Shiba already accepted. Send a new message to request the task again.

To remove the app from a chat or team, uninstall it in Teams as a separate action. Shiba records signed installation and removal events independently of whether the connection is enabled. Use **Refresh Teams status** to see the last observed installation state.
