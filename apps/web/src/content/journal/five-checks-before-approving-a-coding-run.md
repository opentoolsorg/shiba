---
title: 5 checks before approving an AI coding run
description: Use this checklist to review the task, repository, permissions, verification plan, and stop conditions before an AI coding run starts.
pubDate: 2026-11-30
category: guide
summary: Check the outcome, scope, side effects, evidence, and stop point before approving a coding run.
---

![Chat bubbles converging into a single approval card](/blog/approvals-in-slack-not-another-dashboard.png)

Before approving an AI coding run, check what it will change and how you will review the result. A familiar agent name or a green status label does not answer those questions.

Use these five checks on the proposed task and its approval details. They help you decide whether the request is specific and bounded enough to start.

## 1. Check the requested outcome

The task should name a result you can inspect. “Improve the dashboard” is broad. “Add an empty state to run history and cover it with a component test” is specific.

If the proposal adds work the task did not request, pause and narrow the scope.

## 2. Verify the repository and scope

Confirm the repository and branch. Review the files and context that the run will use. Ask why a file is included if its role is unclear.

A correct patch in the wrong repository is still the wrong result.

## 3. Review permissions and side effects

Check the actions, tools, network access, and credentials the task may need. The requested result should not require broader access than the work allows.

Treat publication as a separate decision. Approval to prepare a code change does not authorize a merge, deployment, email, or public post.

## 4. Match verification to the change

Name the tests or checks that would make the result reviewable. A small UI change may need a focused test and a rendered-page check. A code change may need its targeted tests and a diff review.

Ask for each check's actual result. If a check was skipped or could not run, keep that limitation visible.

## 5. Set a stop point

Decide what should happen if the task needs a broader permission or different design. Ask the agent to stop before changing an API, expanding access, or taking an external action that the request did not authorize.

An explicit stop point is easier to review than an open-ended instruction to “use your judgment.”

## Does approval mean you accept the result?

No. In Shiba's coding workflow, approval authorizes a proposed request to start. It does not verify the eventual patch, test output, or provider behavior.

After the run, compare the diff and checks with the outcome you approved. The [approval guide](/docs/approval-gates/) explains the boundary before execution. If the task itself is too broad, first read [how to write a clear brief for an AI coding agent](/blog/a-task-brief-needs-a-finish-line/). Current integration and provider evidence is listed on the [Readiness page](/docs/readiness/).
