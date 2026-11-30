---
title: Five checks before approving a coding run
description: Review the requested result, repository, actions, checks, and stop point before a coding agent starts work.
pubDate: 2026-11-30
category: guide
pattern: choreography
summary: A practical review sequence for checking a coding request before execution and its evidence after the run.
---

![Chat bubbles converging into a single approval card](/blog/approvals-in-slack-not-another-dashboard.png)

Before you approve a coding run, ask what the request can do and how you will check the result. A familiar agent or a reassuring status label is not enough.

Use these five checks to review the proposed work. They make the approval decision concrete without asking you to predict the implementation.

## 1. Confirm the requested result

The task should name an output you can inspect. “Improve the dashboard” is too broad. “Add a visible empty state to the run history and cover it with a component test” is easier to evaluate.

If the proposal adds work that the task did not ask for, pause and narrow the request before approving it.

## 2. Confirm the repository and scope

Check that the request targets the right repository and branch. Look at the proposed files and required context. Ask why a file is included if its role is not clear.

The scope matters as much as the task text. A correct change in the wrong repository is still a bad run.

## 3. Check the actions and their side effects

Read the proposed commands and tools. Look for writes, network access, credential use, and any action that changes an external system. The requested change should not need more authority than the result requires.

Treat publishing as a separate decision. Approval to prepare a change does not authorize a merge, deployment, email, or public post.

## 4. Match verification to the change

Name the tests or checks that would make the result reviewable. A small UI change may need a focused test and a rendered-page check. A code change may need its targeted tests and a diff review.

Ask for the actual result of each check. If a test was skipped or could not run, keep that limitation visible. A green summary cannot stand in for the evidence it summarizes.

## 5. Set the stop point

Decide what should happen if the task needs a broader permission or a different design. Ask the agent to stop before changing an API, expanding access, or taking an unapproved external action.

An explicit stop point is more useful than an open-ended instruction to “use your judgment.”

## Approval starts work; it does not accept the result

In Shiba's coding workflow, a human decision comes before sandbox execution. That is a start gate. It does not verify the eventual patch, test output, or provider behavior.

After the run, inspect the actual diff and the reported checks. Confirm that the change meets the requested result. Keep publication separate from that review. The [architecture guide](/docs/architecture/) describes the approval flow, and the [readiness page](/docs/readiness/) marks the limits of current verification, including live model execution.
