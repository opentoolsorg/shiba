---
title: Put an employee in Slack
description: Give an AI employee its own Slack app with its own name, picture and @mention, or let it answer one channel of the shared app.
---

People can ask an AI employee for help in Slack, as they ask a colleague. The employee answers in the thread.

## Choose how it appears

| | Its own Slack app | A channel of the shared app |
| --- | --- | --- |
| Name and picture | Its own | Its own, on each answer |
| @mention | Its own, such as `@Mia` | The shared app, such as `@shiba` |
| Direct messages | Yes | No |
| Several employees in one channel | Yes | No, one employee for each channel |
| Who can use it | Every workspace | By default, only the personal workspace |
| Setup | A Slack admin, about ten minutes | A channel ID |

## Before you start

- You need **manage** access to the employee.
- For its own app, you need permission to install an app in your Slack workspace.
- In a team workspace, an owner or admin [connects an AI key](/docs/team-workspaces/) first. That key pays for each answer.

**Remove private facts first.** The employee can use its instructions and its **Employee** memories in any Slack answer. Everyone in the channel can read an answer. Open the employee's profile and its [memory list](/docs/context-and-memory/#inspect-employee-working-memory). Delete what those people must not see.

## Give it its own Slack app

1. Open **Employees**, select the employee, then open **Setup → Slack**.
2. Select **Set up its Slack app**.
3. Select **Open Slack with the app filled in**. Choose your workspace, then select **Create**.
4. In Slack, select **Install App** and allow it.
5. To add a picture, open **Basic Information**, then **Display Information**.
6. Copy the **Bot User OAuth Token** and the **Signing Secret** into Shiba. Select **Connect**.
7. Send the employee a direct message in Slack to test it.

To add the employee to another Slack workspace later, select **Set up another Slack app**.

If you use a Slack app that you made before, also change its **Request URL**. The setup screen shows the new address.

The app belongs to your company. Its name and description come from the employee, and it does not show the name Shiba. To use it in a channel, invite it there.

If you rename the employee later, change the name in Slack too.

## Let it answer a channel of the shared app

The person who runs Shiba connects the shared app first. See [Slack setup](/docs/slack-setup/).

1. In Slack, open the channel details and copy the channel ID.
2. On the employee's **Slack** section, enter the ID and select **Add channel**.
3. In that channel, mention the shared app and ask a question.

Coding tasks still work there, but the message must say so. Add the short name of an employee, such as `employee:qa`, or `workspace:` and a name for a task with no repository. You can also use `/shiba`. A repository URL alone does not start a task in this channel. See [Slack](/docs/slack/#in-a-channel-where-an-employee-answers).

## When it answers

- It answers when somebody mentions it.
- It answers later messages in its own thread without a mention.
- If people mention another employee in that thread, the other employee takes over.
- Choose **To every new message in the channel** if it must answer without a mention.
- It stays quiet for a message that starts with `aside`.

An employee that joins a thread reads up to 30 earlier messages there. It does not read files.

It first writes “Working on it…”. Then it posts the answer and removes that line.

## What it can do

It answers from its instructions, its memory and the conversation. There is no approval card for each question.

It has no connected apps in Slack until you select **Let it use my connected apps**. Every full member of the Slack workspace can then ask for actions with your accounts. The employee cannot read your Shiba files, notes or company brain facts from Slack. The employee's tool rules still apply. An action that needs approval waits in Shiba. Approve it there, then write to the employee again in the thread.

It does not start coding tasks from these conversations, and it cannot ask another employee for help there.

## What it keeps

The employee keeps each Slack conversation for 30 days after the last message. It does not save memories from Slack on its own. **Remove** erases the conversations of that connection.

## Who can see it in Shiba

**Home** and the employee cards show where an employee works in Slack, and when it last answered. Every person who can see the employee sees this. A channel name shows only while the channel is public. The number of recent threads includes private channels only for people with **manage** access.

The **Slack** section also lists recent conversations. Only people with **manage** access to the employee can open them.

- Only conversations in public channels are listed.
- For other channels, you see only their number of conversations and the last time. These are private channels, and channels that Shiba could not check.
- Direct messages are never shown.
- Shiba checks a channel with Slack at each message to the employee. When the last check is more than five minutes old, it checks before it shows anything.
- If a public channel becomes private, its name and conversations disappear at the next check. They also disappear while Slack does not answer.

## Who gets an answer

It answers only full members of your Slack workspace. It says nothing in these cases, and the **Slack** section shows the reason:

- The person is a guest or works at another company.
- The channel is shared with another company.
- The person who connected it can no longer manage the employee.

## Remove it

Select **Remove**, then **Yes, remove**. Shiba erases the saved Slack keys. The keys are also erased when you uninstall the app in Slack or delete the employee.

To change only the keys, select **Replace keys**.

## If it does not answer

| What you see | What to do |
| --- | --- |
| Slack refused this bot token | Install the app first. Then copy the **Bot User OAuth Token** again. |
| The Slack app misses these permissions | Add them under **OAuth & Permissions**, then install the app again. |
| Connected, but no answer comes | The signing secret is probably wrong. Select **Replace keys**. For an older app, also check its **Request URL**. |
| An owner or admin needs to connect an AI key first | Connect the key in the team settings. |
| This installation cannot store Slack keys yet | The person who runs Shiba sets `MODEL_CREDENTIAL_KEY`. |

## Related

- [AI employees](/docs/employees/)
- [Slack](/docs/slack/)
- [Slack setup](/docs/slack-setup/)
