---
title: How Slack approvals work for AI coding runs
description: Follow a Shiba Slack mention from request to approval card, see who can approve it, and learn what that decision does not authorize.
pubDate: 2026-09-18
updatedDate: 2026-11-30
category: guide
summary: A Slack mention can create a pending request; only an authorized human approval can start the run.
---

![A Slack thread becomes a pending approval card](/blog/approvals-in-slack-not-another-dashboard.png)

A Slack mention does not start a Shiba coding run by itself. When the Slack integration is configured, a message can create a structured request and an approval card. The run starts only after an authorized person approves that request.

## From a Slack message to a request

A message may include the repository, task, and relevant thread context. If the channel is mapped to a repository, the integration can use that mapping; otherwise the task needs to identify the repository.

The integration turns the request into structured input for review. The message is a trigger, not permission to execute. The [Slack guide](/docs/slack/) describes setup and supported request details.

## The approval card is a human decision

The card shows a proposed action that a person can approve or reject. Slack's request signature confirms that the action came from Slack. It does not prove that the person who clicked can approve it.

Shiba checks the configured approver list before accepting the decision. If no approvers are configured, nobody can approve from Slack. The [approval guide](/docs/approval-gates/) explains why the request remains stopped until that check passes.

## What happens after an approval

An accepted decision allows the approved request to continue to execution. A rejection must not start the run. After the run, inspect the result and checks; the approval card is not evidence that the code is correct.

A new task, repository, or external action needs its own review. Approval for a coding run does not authorize publishing or deployment.

## Does mentioning Shiba in Slack start a run?

No. A mention can create a pending request. A permitted approver must approve the request before execution can start.

A configured integration is not proof of a live workspace acceptance. Check the dated [Readiness page](/docs/readiness/) for current evidence. For a review sequence, see [five checks before approving an AI coding run](/blog/five-checks-before-approving-a-coding-run/).
