---
title: A draft is not permission to publish
description: Separate content creation, execution, and publication, then verify the destination after an authorized human action.
pubDate: 2026-11-30
category: guide
pattern: situation-complication-resolution
summary: A draft can be ready for review without being ready to send, post, or publish.
---

![Chat bubbles converging into a single approval card](/blog/approvals-in-slack-not-another-dashboard.png)

A system can prepare text without having the authority to send it. That distinction matters because a publication leaves the workspace. It can reach customers, change a public page, or create a duplicate that is hard to retract.

The safe design separates three permissions: create a draft, execute the approved work, and publish to a destination. One permission should not silently imply the next.

## A draft is a proposal

A draft gives a person something to inspect. The reviewer can check the facts, audience, tone, links, and requested action. If a claim has no supplied source, the draft should leave it out or ask for the missing information.

The draft should also show its destination and intended format. Copy written for an internal brief is not automatically suitable for a public post or a customer email.

## Publication needs its own decision

Before a system publishes, make the destination, content version, and authorized person explicit. Confirm that the reviewer saw the exact version that will be sent. Define what happens after a timeout so a retry cannot create a duplicate.

After the action, read back the destination and record the result. A local success message does not prove that the intended page or audience received the right content.

## Keep the product state honest

Shiba's product contract separates draft creation, task execution, and publication authority. It says a draft-only workflow must not send posts or emails. The current Marketing employee path is partial. Its tests do not establish live model execution, general business-role execution, or publishing to an external destination.

That limit is useful information, not a footnote. A workflow can have a clear approval gate and still lack the permission model, destination read-back, or evidence needed for safe publication. The [readiness page](/docs/readiness/) records those gaps.

## Keep the receipt with the action

For any future publishing step, retain the destination, the content version, the approving person, and a read-back from the destination. If the action fails or its result is unknown, stop and inspect before retrying.

The rule is simple: a draft can be complete while publication remains unapproved. Keep that boundary visible in the interface, the task brief, and the run record.
