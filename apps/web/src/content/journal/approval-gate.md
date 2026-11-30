---
title: How human approval gates an AI coding run
description: See what a human approves before a Shiba sandbox starts, what the run records, and what approval does not prove.
pubDate: 2026-09-14
updatedDate: 2026-11-30
category: guide
summary: Approval authorizes one frozen request to start; it does not certify the patch or authorize publication.
---

![A single approval card pauses a coding run before execution](/blog/approval-gate.png)

A human approval gate pauses an AI coding task before it starts in a sandbox. In Shiba, repository work waits for approval of the proposed request. That decision authorizes the specific run; it does not certify the code that comes back.

## What the approval gate protects

The gate gives a person a chance to review the request before execution can change a workspace. The review should cover the repository, task, configuration, and any required files or actions attached to the run.

Approval is tied to the proposed input, not to a broad role or a future task. If the request changes, review the new request instead of reusing the earlier decision.

## What happens after approval

After approval, the run can start in its isolated workspace. Shiba records the run state and its result so a reviewer can inspect what happened. The [architecture guide](/docs/architecture/) explains the path from approval to execution.

A rejection should leave the run unstarted. A failed run should be reported as a failure, with the available result and error details. See [what happens when an AI coding run fails](/blog/what-a-failed-run-looks-like/).

## Approval is not result review

The gate does not check whether the patch is correct. After execution, inspect the changed files, diff, and checks against the request. A passing test also does not prove that a live model or external integration behaved as expected.

Publication is a separate action. Approval to prepare a patch does not authorize a merge, deployment, email, or public post.

## What to inspect before approving

Read the requested outcome, repository, branch, and proposed side effects. Check whether the task states how to verify the result and when work must stop. If any part is unclear, ask for a narrower request.

The [five checks before approving an AI coding run](/blog/five-checks-before-approving-a-coding-run/) provide a review checklist. The [Readiness page](/docs/readiness/) links to dated evidence for current provider and deployment paths.

## Does approving a run mean the code is safe?

No. Approval allows the exact proposed work to begin. A person still needs to review the resulting diff and evidence before accepting or publishing it.
