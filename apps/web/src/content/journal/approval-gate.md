---
title: Why the approval gate comes before the container
description: Shiba asks for your yes before a task starts. See what the approval card shows, what one yes allows, and how to decide in a minute.
pubDate: 2026-09-14
updatedDate: 2026-12-22
category: guide
pattern: protagonist-arc
summary: What to check on an approval card, what one approval allows, and what still needs a second yes.
---

![Isometric glass terminal console blocked by a holographic approval gate](/blog/approval-gate.webp)

This guide shows you how to read an approval card in Shiba and decide with confidence. You will learn what the card shows, what one yes allows, and which steps need their own yes.

The screens in this guide are in your personal workspace. **Approvals** and **Tool policy** work only there today. The [team guide](/docs/team-workspaces/) explains the controls for team workspaces.

The idea is simple. An AI employee can run commands and change files in a container. If you check only after the work, the time and money are already spent. So Shiba asks first. The container starts after a person approves the exact request.

## An example: fix a broken link

You ask an engineering employee for a small change:

> Fix the broken pricing link in the footer of our website repository. Change only the footer. Run the tests. Open a pull request.

Shiba turns this into a request and shows an approval card. The card says "Nothing runs until you approve." At this point no container exists and nobody has touched your repository.

You read the card and see the base branch is `develop`. Your team works from `main`. You choose **Reject**, correct the brief and send it again. The mistake costs you one minute.

Now picture the same mistake without the card. You get a finished change on the wrong branch, and you pay for the work twice.

## What to check on the card

The card shows the exact request that will run. Use these five questions:

| Check | Ask yourself |
| --- | --- |
| Task | Is it clear, and does it stay inside your brief? |
| Place | Is it the right repository and branch, or the right artifact workspace? |
| Model and runtime | Are they the model, account and runtime that you expect? |
| Output | Are the required files and checks correct? |
| Publishing | Does it ask for a pull request, or for a review after publishing? |

The card also shows a test command, if the request has one. If the run gets environment variables, the card shows their names and never their values.

The card does not show a price. Shiba has no fixed price for a task. To limit the spend, set a [spending limit](/docs/costs/#set-a-spending-limit) before you start.

## What one yes allows

**Approve** allows the request on the card and nothing else. A later task in the same conversation needs a new approval.

**Reject** stops the request, and no container starts. You cannot undo a rejection. Send a corrected brief to get a new card.

A request does not wait forever. After 4 hours the card says that a reminder is due. After 24 hours the request expires, and you must ask again. This protects you from an old request that no longer fits.

## Publishing needs a second yes

Your first approval lets the employee do the work. It does not let Shiba push the change.

When the change is ready, Shiba asks again. You find this request in **Approvals**, under **Publication review**. Now you can read the finished change before you decide. If you say yes, Shiba opens a pull request. A merge has its own approval.

So the footer example has two decisions. First you decide whether the work should happen. Then you decide whether the result should leave Shiba. The second decision is better, because you make it with the real diff in front of you.

One case works differently. If you asked for a review after publishing, new commits on that pull request can start a follow-up review. That review is read-only, and it can run under your first approval.

## Scheduled work waits too

An automation can ask for work every Monday morning. It cannot approve that work. Each request waits for a person, in the same way as a task that you start yourself.

If nobody approves, nothing runs. Plan for this when you schedule a task: choose a time when the approver is at work.

## What does not need a card

Not every action starts a container. These work without an approval card:

- **Chat answers.** An employee answers in the app, or in a group chat when someone mentions it.
- **Answers in Slack.** An employee that you placed in Slack answers questions there.
- **Questions between employees.** By default, one employee can ask another a question. This starts no container and gives no extra access.
- **Tools on Auto.** Most reads run on **Auto** by default. Opening a web page in the employee's browser starts on **Ask**, and so do actions that change something.

You control the last two for each employee in **Tool policy**. Three tools can never be on Auto: coding run requests, actions in connected apps, and sending email.

## Who can say yes

You can approve a task that you started in your own session. For other channels, the person who runs Shiba keeps a list of approvers. Slack has its own list, and an empty list means that nobody can approve from Slack.

This matters because a button in a channel is visible to everyone there. [Approvals in Slack](/blog/approvals-in-slack-not-another-dashboard/) explains how the list works.

## What the gate cannot do

An approval gives permission. It does not prove that the work is correct. The employee can still misunderstand the task or write a poor test. Read the result before you use it.

The gate also does not make the start free. Planning can use a model before you see the card, and that can cost a small amount.

Last, a gate works only if people read it. Large, vague requests make people click without thinking. A short brief gives you a short card, and a short card gets a real decision.

Shiba is in early access. Tests cover the approval rules, but no complete live run on a cloud installation is on record yet. The [product status page](/docs/product-status/) shows what works today.

## Try it with a request you will reject

The best first test is a rejection:

1. Ask an employee for a small, harmless change. Leave **Create pull request** off.
2. Read the card and answer the five questions above.
3. Choose **Reject**, and check that no run starts.
4. Send the request again and approve it.

The [approvals guide](/docs/approval-gates/) describes every decision, and [your first task](/docs/getting-started/) takes you through the steps. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. You can also [run Shiba yourself](/docs/self-hosting/).
