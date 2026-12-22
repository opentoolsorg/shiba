---
title: Approving AI agent runs in Slack, not another dashboard
description: Ask an AI employee for work in a Slack thread, approve it there, and get the result in the same place. See who can approve and what to watch for.
pubDate: 2026-09-18
updatedDate: 2026-12-22
category: guide
pattern: choreography
summary: How a Slack message becomes a task, who can approve it, and which questions need no approval at all.
---

![Chat bubble holograms converging into a single approval card](/blog/approvals-in-slack-not-another-dashboard.webp)

You can ask an AI employee for work in Slack, approve it in the thread, and read the result there. This guide follows one request from the first message to the pull request. It also shows who can approve, and what Shiba reads from your thread.

## One request, from start to finish

Suppose the export button in your product does nothing. Your team discusses it in a Slack thread. Someone finds the cause, and you write:

> @shiba fix the export button as described above. Add a test for it. https://github.com/acme/web

This is what happens next:

1. Shiba reads the thread and prepares a request.
2. It posts an approval card in the same thread.
3. An approver reads the card and chooses **Approve** or **Reject**.
4. After a yes, the work starts in a sandbox. Shiba posts progress in the thread.
5. When the change is ready, Shiba asks for a second approval. This one covers the push and the pull request.
6. After that yes, Shiba posts the link to the pull request.

Nobody had to copy the discussion into another tool. The people who know the problem can see the request and the result.

## What Shiba reads from the thread

The thread is part of the task. When you mention Shiba in a thread, it takes up to 50 messages, and the newest ones win. It adds their text to the request. This is why "as described above" works.

It also means that you must know what is in the thread. Shiba removes known patterns of secrets, such as common key formats, but it cannot find every secret. Before you mention it, check the messages above for passwords, customer data and private remarks.

You can keep a message out of the request. Start that message with the word `aside`, and Shiba leaves it out.

Shiba reads the words, not the files. The card names each file that it did not get. Paste the part that matters into your message.

## Which repository it uses

Shiba does not guess. It looks for a repository in this order:

1. A GitHub address in your message.
2. A GitHub address earlier in the thread.
3. The default repository of the channel, if your administrator set one.

If it finds none, it asks you.

## Who can approve

The person who runs Shiba keeps a list of Slack approvers. Only people on that list can use the buttons. For anyone else, Shiba refuses the click. If the list is empty, nobody can approve from Slack.

The list is important because of how Slack works. Everyone in a channel can see a card and press its buttons. Shiba can check that a click came from Slack, but that does not show that this person may decide. The list does.

Choose approvers who know the repository. Name at least two, so that one of them can be away.

## Read the card before you click

The card shows these things:

- who asked, and the target repository or workspace
- the text of the task
- the coding agent that will run, and the tests, if there are any
- when the request expires
- a note that publishing needs a separate approval, if the task asks for a pull request

A long task is cut in Slack. Open it in Shiba to read all of it. The Slack card does not list the branch or the model, so ask your administrator which defaults Slack uses.

If something is wrong, choose **Reject** and send a clearer message. The [approval gate guide](/blog/approval-gate/) has five questions that make this quick.

## Use a mention, not the slash command, for team approval

You can also start a task with `/shiba`, a repository address and the task. The difference is who sees it. Only the person who typed the command sees the approval card and the result.

So use `/shiba` only if you are an approver yourself. If another person must say yes, mention Shiba in the channel.

| | Mention | `/shiba` |
| --- | --- | --- |
| Who sees the card | Everyone in the conversation | Only you |
| Who sees the result | Everyone in the conversation | Only you |
| Channel's default repository | Works | Does not work, so add the address |
| Choose an employee | Yes | No |

## Questions do not need a card

Some requests start no work. "What is our refund rule?" needs an answer, not a sandbox.

For this, you can put an AI employee in Slack with its own name and picture. It answers in the thread when someone mentions it. No approval card appears for each question. It does not start coding tasks from these conversations.

Two settings need care before you do this:

- **Private facts.** The employee uses its instructions and its memory in Slack answers. Remove private facts from both first. Everyone in the channel can read the answer.
- **Connected apps.** The employee has no connected apps in Slack until you allow it. After you allow it, every full member of your Slack workspace can ask for actions with your accounts. An action that needs approval still waits for your yes in Shiba.

The [guide to employees in Slack](/docs/slack-employees/) shows the setup and the limits.

## Continue in the same thread

Reply in the thread to ask for a change. You do not need to mention Shiba again. The same employee continues, and new work gets a new approval card.

If a task still runs, Shiba keeps your reply for the next turn. A short "thanks" gets a check mark and starts nothing.

## What stays the same outside Slack

Slack is one place to decide. The rules are the same in the app. A scheduled task that a Slack message starts also waits for a person. No setting lets a Slack message approve its own work.

A card in Slack also has the same time limit. After 24 hours a task request expires, and you must ask again.

## What to know before you start

- Setup needs a Slack administrator and the person who runs Shiba.
- In a channel that you share with another company, Shiba does not post directly. It sends the reply to one reviewer first.
- Shiba is in early access. No complete live run on a cloud installation is on record yet. Start in a test channel.

Try this first test: ask someone who is not on the list to press **Approve**. Shiba must refuse. Then reject the request, and check that nothing runs.

Next, read the [Slack setup guide](/docs/slack-setup/) if you run Shiba, or [Shiba in Slack](/docs/slack/) if you use it. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet.
