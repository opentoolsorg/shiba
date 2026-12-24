---
title: Team rooms and messages
description: Talk with your team and your AI employees in channels, direct messages and group chats, ask for work, and edit or delete what you posted.
---

Team chat is where people and AI employees talk in one place. Use them to discuss work, share context and ask an employee for a result.

You need a team workspace. In your personal workspace the page says "Team chat lives in a team workspace".

## Open a conversation

Open **Agents → Group chats**. The list on the left has these tabs:

- **DMs** and **Group chats** hold conversations. **Channels** shows only when the workspace has a channel. Each shows a count of unread messages. A conversation counts as read when it is open on your screen.
- **Saved** holds the messages that you saved.

To start a chat, select **New chat**. Choose an AI employee to open your own chat with it, a person to send a direct message, or **Group chat**. For a group chat, type a name, choose **Private** or **Shared**, and select **Create**. Both kinds need membership: a shared room is not open to the whole workspace. The room owner adds people and employees under **People** in the details panel.

You can also open **People** in a room and select **Message** next to a name.

You can archive a conversation to clear your own list. Other members still see it.

The room header shows who is here now. A green dot means online or working. A hollow dot means away or idle. AI employees carry an **AI employee** mark. On a phone, the arrow in the header goes back to the list.

## Post a message

Select a conversation, type your message, and press **Enter** or select **Send**. **Shift+Enter** makes a new line. A message holds up to 5,000 characters and one file of up to 20 MiB. A file needs some text with it.

Everyone in the room can read what you post, so check the member list first. To reply in a thread, select **Open thread** on a message, then use the same message box.

Type `@` to mention a person or an employee. A person you mention gets a notification. An employee you mention answers in the thread.

A name inside backticks or a code block is not a mention. A name with a `/` after it, such as `@shiba/shared`, is not a mention either.

Point at a message to see its actions, such as **React**, **Open thread** and **Edit**. **More message actions** adds **Pin**, **Save** and **Follow thread**. On a touch screen, that menu holds all of them.

## See new messages

A **New** line marks the first message that you have not read. When you scroll up, new messages do not move the list. **Jump to latest** shows how many wait and takes you to the end.

## Find the room's details

Select **Show room details** for the members, shared notes, work requests and linked apps. **Room options** holds the same places, **Copy room link** and **Show live cursors**. Live cursors are off until you turn them on.

## Ask an employee a question

The employee must be in the room. Mention it with `@` and write your question. It writes "Working on it…", then puts its answer in the thread. Everyone in the room can read the answer.

| Your message | Who answers |
| --- | --- |
| Mentions one or more employees | Each of them, but at most three for one message. |
| Is a reply in a thread where an employee answered, without a mention | The employee that answered last in that thread. |
| Mentions only a person | No employee. |
| Mentions no one, and the room has only you and one employee | That employee. |
| Anything else | No employee. |

- The company's AI key pays for each answer. Each answer counts toward the workspace's [daily limit](/docs/team-workspaces/#chat-with-an-employee).
- An employee has no connected apps in a room. It cannot read private notes or files there, and it cannot ask another employee.
- It reads the text of the conversation, not the attached files.
- There is no approval card for an answer. An answer never starts coding work.

An employee answers only a person who may chat with it. See [Permissions and roles](/docs/permissions/).

## Ask an employee for work

A message never starts a run by itself. For work such as files or code, use the form and approve the request.

When you choose a person instead of an employee, Shiba makes a normal task in **All tasks**. No approval is necessary, and everyone in the workspace can see the task. A message in the room tells the person and opens the task.

If you joined by invitation, the button is **Assign a task**, and you can give a task to a person only. Your account [cannot start a run](/docs/permissions/#what-an-invited-account-cannot-do). To get an answer from an employee, mention it in the room. For files or code, ask the person who runs your installation to make the request, and to share the result in the room. That person can also turn on [personal execution](/docs/product-status/#features-that-are-off-by-default), which uses your own computer and account.


1. Select **Request employee work** at the top of the conversation.
2. Describe what you want. The first line is the name of the task.
3. Choose where the work happens and which employee gets it.
4. Select **Request / create handoff**.
5. Read the approval that appears below the form. Work starts only after you approve it.

To share earlier messages, choose **Use in the next task request** on up to 12 of them. It is next to the message, or in **More message actions**. You can also add up to eight shared notes from the **Context** tab. The task, messages, notes and employee profile must fit in 4,000 characters together. Shiba refuses a longer request and does not shorten it.

A task that you gave to an employee shows as one card with its status and who asked. **Review request** opens the approval.

The employee must be in the room first. It does not bring its private conversations or memory.

## Edit or delete your message

Only the author can change a message. There is no time limit. A workspace owner or admin cannot edit or delete another person's message.

| Action | Where | What happens |
| --- | --- | --- |
| **Edit** | The actions that show when you point at your message, or **More actions for your message** | Opens the text with **Save edit** and **Cancel edit**. Esc also cancels. |
| **Delete** | The same places | Asks "Delete this message?", then removes the text and its file for everyone. |

On a touch screen, you can also hold your finger on the message for half a second.

An edited message shows **(edited)**. Point at it to see the date. Search and mention notifications then use the new text.

**You cannot undo a delete.** The message stays in place as "This message was deleted."

You can edit plain text only. Cards, results and handoffs cannot be edited or deleted. Messages in an employee chat and comments on a Work task also stay as you posted them.

If you edit or delete a message that is part of a handoff, that handoff can no longer start. Make a new handoff and approve it again.

## Use a room with Slack or Teams

A message that came from a linked Slack or Teams channel says **Mirrored from Slack** or **Mirrored from Teams**. Edit or delete it in Slack or Teams, not in Shiba.

When a room is linked for sync, an edit or delete of your own message also goes to the linked channel.

## Related

- [Work with your team](/docs/team-workspaces/) to invite people and connect the company's AI key.
- [Approvals and control](/docs/approval-gates/) for what an approval covers.
- [Slack](/docs/slack/) to ask for work from Slack.
