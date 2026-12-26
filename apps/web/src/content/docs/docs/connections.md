---
title: Connections and tools
description: Connect the apps your AI employee needs, choose what it may do in each one, and resume a task that stopped for a missing account.
---

Use this page to let an AI employee work in the apps your team already uses. Start with one task. Then connect only the accounts that task needs.

## Know the three separate choices

| Choice | What it decides | Where to set it |
| --- | --- | --- |
| Model connection | Which AI service does the work. | **Providers** in **Settings** |
| App connection | Which account Shiba may sign in to, such as a project tracker. | **Apps**. To check or remove an account, open **Apps → Advanced → Accounts and access**. |
| Employee permissions | Which tools and resources one employee may use. | Personal: **Agents → What it may do**. Team: the **Review … permissions** button on the shared account. |

A connected account gives no employee access. A person gives access to each employee. A team workspace does not get your personal account. It needs its own account, which an owner or admin connects.

**What it may do** works only in your personal workspace today. Team workspaces have their own steps below.

## Connect an app in your personal workspace

1. Open **Apps** and find the app.
2. Read its setup status. A listed app is an option, not a connected account.
3. Sign in with the account you want the employee to use.
4. Open **Agents → What it may do**. Grant the employee the tools and resources it needs.
5. Give the employee a small task. Check the result before you rely on it.

To see your accounts and their state, open **Settings → Connections**.

If an account expires, choose **Reconnect** next to it. To replace an account that still works, choose **Disconnect** first.

## Connect an app in a team workspace

You must be an owner or admin of the workspace, and your email address must be verified. If it is not, **Apps** shows **Team apps need a verified email**. Choose **Send verification email**, open the link in the email and choose **Confirm email**. Then choose **Refresh verification status** in **Apps**.

If **Apps** says **This sign-in cannot use team apps**, sign in with a Shiba account that has a verified email. If you do not have one, ask the person who runs your Shiba.

1. Select the team workspace and open **Apps**. Then open **Advanced → Accounts and access**.
2. Under **Workspace-shared app accounts**, choose **Browse workspace app catalog** and pick the app.
3. Read the sharing text and tick the box. Then choose **Continue to app sign-in**.
4. Sign in with an account that you may share with this workspace.
5. On the new account, choose **Review … permissions**. The button shows the app's name in the middle.
6. Choose one employee and one workspace member.
7. Tick what they may do: **Discover available app actions**, **Run actions**, or both. Then choose **Save exact grant**.

Repeat steps 5 to 7 for each employee and each member who needs the account. Nobody else gets access.

With **Run actions**, the employee can change and send things with this account in chat, subject to its **App actions** setting. Actions start on **Ask**; an owner or admin decides on the Apps page. Only a workspace owner or admin can explicitly enable Auto, when eligible actions can run without approval. [Important actions](/docs/approval-gates/#choose-what-waits-on-auto), such as refunds and deletes, still wait by default on Auto unless their rules allow them to run.

[Work with your team](/docs/team-workspaces/#share-an-app-account-with-the-workspace) explains how to check a shared account, and when sharing pauses.

## If an app shows "Needs setup"

The person who runs your Shiba must set up the service behind app sign-ins. Send them to [Set up integrations](/docs/integrations-setup/). Never paste an API key, a password or a token into a task instead.

Shiba uses Composio for app sign-ins. Most apps open a sign-in page. For an app with an API key, you enter the key on Composio's page.

Some services offer only an API key. An owner or admin can add one as a [custom API](/docs/custom-apis/).

## Grant the smallest access

Start with one account, one employee and one resource. For a project tracker, grant the one project the employee needs. Test a read before you approve a write.

Shiba checks access again each time an action runs. If you remove a grant, an older approval cannot bring it back. [Permissions and roles](/docs/permissions/) explains each layer.

An approval lets Shiba send the action. It does not prove that the app accepted it. If an action fails after approval, read its receipt or error before you try again.

## Resume a task that needs an app

A task pauses when it needs an account that is not connected. The conversation shows a card for that app. Shiba does not start the action.

1. Choose **Connect** on the card and sign in to the app.
2. Check the employee's access. In your personal workspace, the card links to **What it may do**.
3. Choose **Resume run**.

After you choose **Resume run**, the action follows the employee's current settings. It waits for approval on **Ask**, and important actions such as refunds wait by default on **Auto**, unless their rules allow them to run. A result that Shiba already recorded does not run twice.

In Slack, Teams, Discord and Telegram, the task stops without this card. Your administrator can set `SHIBA_CONNECT_FROM_CHAT=1`. Shiba then posts a private link in the thread. The link works once, for one person, for 24 hours.

## Add tools through MCP

**MCP** is a standard way to connect AI tools. You can add a remote MCP server or start from a preset.

A preset is only a starting configuration. It does not connect an account or approve any tool. Open **Apps → MCP servers** and check the server and its sign-in. Then review and enable each tool.

To connect the other way, from an MCP client to Shiba, see [MCP clients](/docs/mcp/).

## Send work from your chat app

A chat connection lets people ask Shiba for work. It does not give an employee access to that app. Each guide lists what works there:

- [Slack](/docs/slack/)
- [Linear](/docs/linear-agent-session/)
- [Telegram](/docs/telegram/)
- [Discord](/docs/discord/)
- [Microsoft Teams setup](/docs/teams-setup/)

For code, see [GitHub](/docs/github/). To use your own machine, see [Your computers](/docs/remote-access/).

## Test before you rely on it

A connection test checks the account. It does not test every action in the app. Run the real task once with test data. Check the account, the access and the result.

## Related

- [Approvals](/docs/approval-gates/)
- [Custom APIs](/docs/custom-apis/)
- [Product status](/docs/product-status/)
