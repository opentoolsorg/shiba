---
title: Work with your team
description: Set up a team workspace, invite people, share app accounts safely, and give each AI employee only the access its job needs.
---

A team workspace holds the people, AI employees and shared work of one team. Use this page to set one up and to decide who can reach what.

Joining a workspace gives a person membership only. Rooms, app accounts, computers and approvals each have their own access.

Some features work only in your personal workspace today: **Turn into task**, **What it may do**, automations and personal memory. In a team, use employee chat, [Jobs](/docs/jobs/), group chats and work requests from a room.

## Choose the right workspace

Check the workspace switcher before you create an employee, save a skill or start team work. Your own records stay in **Personal workspace**. Team records belong to the team workspace you selected.

If you belong to a team, Shiba opens the last team workspace you used, or the first one in your list. If you choose **Personal workspace**, this browser remembers that choice.

Switching does not move anything. Your private conversations, skills and app accounts stay where they are. Your [private memory sources](/docs/context-and-memory/) also stay private, whichever workspace you select.

If something seems to be missing, check the workspace name first.

## Take the first steps

A team workspace opens on **Home**. While the workspace is new, Home shows its first steps.

An owner or admin first says what kind of business it is, or chooses **Not now**. Home then shows the next step, and **Show all steps** lists the others:

1. Tell Shiba about your business.
2. Connect the company's AI key.
3. Get your first result.
4. Connect one app.
5. Test an AI employee. This step does not show when the first result comes from a chat.
6. Invite the team.

Shiba marks a step as done when the work exists. A member sees a shorter list: chat with an employee, try a job, and open group chats. **Hide** removes the list for you in this browser.

## Invite a person

Owners and admins can invite people. An owner can invite any role. An admin can invite members only.

1. Open **Settings → Members**, then select **Invitations**.
2. Enter the person's email address and choose a role.
3. Select **Invite**.
4. Read the message. If Shiba sent the email, you are done. If not, copy the link and send it yourself.

Shiba shows the link only in this session. It works for that exact email address and expires after 24 hours.

A person with an account signs in and selects **Accept invitation**. A new person creates an account, confirms the email address and signs in. Then the workspace opens.

With the built-in sign-in, a new person can join only when Shiba can send email. If it cannot, **Invitations** says so, and the link works only for a person who already has an account. To fix this, set `BETTER_AUTH_VERIFICATION_FROM` to a verified sender and `BETTER_AUTH_URL` to an HTTPS address. See [Configuration](/docs/configuration/).

The count on **Invitations** shows pending invitations. **Invitation activity** keeps the past ones, and you can revoke a pending invitation there.

A new member does not get:

- your app accounts, or your model accounts and their billing
- your computer
- every team room in the workspace
- the right to run tasks, which [an invited account cannot do](/docs/permissions/#what-an-invited-account-cannot-do) today

A workspace admin does not manage the installation. See [Permissions and roles](/docs/permissions/).

## Show one file or note to a guest

A guest is a person without an account, such as a client. A guest link opens one file or note of the workspace, to read only. It opens nothing else. Only owners and admins can invite guests.

1. Put the file or note in the workspace. A personal item cannot go to a guest.
2. Open **Settings**, turn on **Advanced** and choose **Sharing**.
3. Under **Guests**, enter the email address and choose the file or note. The list has the 200 newest files and the 200 newest notes.
4. Select **Invite guest**.
5. Read the message. If the email is on its way, you are done. If no email was sent, copy the link and send it yourself. The page shows the link only at this time.

The guest reads a note on the page and downloads a file. The guest always gets the newest version.

**Everybody who has the link can open the item.** The link is not tied to the email address. It works for 7 days. To end it earlier, select **Remove** beside the guest.

The link also does not open while:

- the item is archived
- the person who sent it is not an owner or admin
- **Guest invites** is off on the same page

If this changes back before the 7 days end, the link opens again. Only **Remove** ends it for ever.

The list shows if the link was opened, or why it does not open now. A workspace can invite 100 guests in 7 days.

If Cloudflare Access protects your installation, a guest must pass Access first. So a guest link works only for people that your Access policy allows.

## Choose who can use an employee

Members can chat with every employee by default, but they cannot edit one. An owner or admin can give more or less access under **Setup → Who can use it** on the employee page. The member who creates an employee can manage it.

## Chat with an employee

1. An owner or admin opens **Settings → AI and spending**.
2. Under **AI for this workspace**, they save a key from the company's AI provider.
3. Any member opens an employee and chooses **Chat**.

Only you can see this chat. Other members, owners included, have their own chat with the same employee. To talk with an employee and other people, choose **New chat**. An employee answers there when you [mention it](/docs/collaboration/#ask-an-employee-a-question).

The company's AI key pays for every reply. Shiba never uses its own model or your personal key for a team. Each reply counts toward the workspace's daily limit, also when one employee asks another. A message that the AI provider refuses because of the key or the credit does not count. The count restarts at midnight UTC.

| Message | What to do |
|---|---|
| An owner or admin needs to connect an AI key first. | Ask an owner or admin to add the key. |
| Your company reached its daily limit of AI replies. | Wait for the next day, or ask an owner or admin to raise the limit. |
| This chat is full. Start a new one. | Choose **Clear chat**, then send your message again. |

An employee can use an app tool that waits for a yes. Then the chat shows the exact request with **Approve** and **Decline**. You decide your own requests. A request that uses another person's connected account shows only to that person, in their chat with the same employee. After you approve, nothing runs until you send a message such as "Go on". The request then runs once. It expires 15 minutes after the employee asked.

If a restart interrupts a reply, send your message again.

Team chat does not start routines or coding runs, and an API key cannot use it.

## Share the context a task needs

Share work in a team room that has the right people in it. Check the member list before you add a note or a file.

When you use a saved team task in a room, Shiba shows the brief first. Check the room and the text, then select **Use saved task in this room**. This makes an editable copy. Later changes to the saved task do not reach the copy. The copy does not start work and does not open the private sources behind the task.

An employee's instructions can reach everyone who uses that employee. Do not put sensitive personal information in them.

## Share an app account with the workspace

A workspace app account is separate from your own app accounts. An owner or admin connects it and gives consent. Shiba never copies a member's private account into the workspace.

After that, give access to the exact member, employee and resources that the job needs. A connection, a grant and an approval are three different things. See [Connections and tools](/docs/connections/).

### Check that a shared account works

An owner or admin can select **Check connection** on a shared account. Shiba asks the connector service if the account is still active and authorized. The check runs no action in the app and changes nothing there.

| The card shows | What it means |
| --- | --- |
| **Connection works** | The last check passed, less than a day ago. |
| **Check failed** | The check failed, or the connector service no longer reports the account as ready. The card gives the reason. |
| Last pass is over a day old | Run the check again. |

Reconnect or disconnect the account and the result is cleared. Checks have a rate limit, so wait if Shiba refuses one.

Sharing pauses if the person who shared the account is no longer an owner or admin. Another owner or admin must then disconnect it and share it again.

### Share an MCP server

Members can see the MCP servers that are shared with the workspace. Only an owner or admin can add or change a server from the app. An API key works only for its own workspace and cannot switch to another one.

### Decide who can share

A workspace has a sharing rule named **Members can share skills, MCP servers and connectors**. It is on by default. When it is off, only owners and admins can share these items.

An owner or admin can change it: open **Settings**, turn on **Advanced** and choose **Sharing**.

Today the rule changes little. Even when it is on, a signed-in member cannot create workspace skills or add MCP servers. A member also cannot connect a workspace app account. For MCP servers, the rule also applies to a team API key without the admin scope. The API answers a refused request with 403.

If the rule is turned off, items that are already shared stay shared. Sharing never moves a password or key. Each use still needs its own grant and approval.

## Let employees ask each other

An employee can hand one question to another employee in the same workspace. The other employee answers in its own conversation. It gets only the tools that the first employee already has, never more. This never starts a repository task, a sandbox or a publication.

This is on by default. You can change it for an employee in your personal workspace. Open **Agents → What it may do**, choose the employee and find **Ask other employees**:

| Level | What happens |
| --- | --- |
| **Auto** (default) | The employee asks without a card for each question. |
| **Ask** | You approve the exact colleague, task and context each time. |
| **Off** | The employee cannot ask other employees. |

**What it may do** is not available for team employees, so the app cannot change this level for them. A team employee can only ask employees that you may chat with.

In a team room, an employee cannot ask another employee. A person sends each handoff there.

## Review work together

Keep the brief, the result and the decisions in one thread or room. A person must still approve each run and each action that needs approval.

An employee can also carry a team goal. For a goal that produces files, Shiba creates a dedicated shared room with only the requesting person and the chosen employee. The approval waits in that room. Everyone in the workspace can see the goal's status, but only room members see the output. A team goal cannot run a repository task yet. See [Employee goals](/docs/employee-goals/).

Start with one employee and one small task that you can review. Then add more.

## Send to a team chat from Shiba Desktop

The desktop app can post to a team room without opening the main window.

1. Press **Ctrl+Shift+Space** (**⌘⇧Space** on macOS), or select **Quick Panel** in the tray or the **File** menu.
2. Choose the team workspace and the group chat.
3. Type your message, then press **Enter** or select **Send**.

You can also dictate the message or add a screenshot. See [Desktop app](/docs/desktop/#send-a-message-with-the-quick-panel) for the shortcuts, the microphone and screen access, and where a recording goes.

## Related

- [Team rooms and messages](/docs/collaboration/) to talk with people and employees in one place.
- [Permissions and roles](/docs/permissions/) for what each role allows.
- [Approvals and control](/docs/approval-gates/) for the decisions that stay with a person.
- [Product status](/docs/product-status/) for team features that are off or not finished.
