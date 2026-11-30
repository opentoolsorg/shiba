---
title: How to write a clear brief for an AI coding agent
description: Write an AI coding task brief with a concrete outcome, repository scope, verification plan, and stop conditions before approving a run.
pubDate: 2026-11-30
category: guide
summary: Define the result, repository boundaries, checks, and stop point before an AI coding run begins.
---

![Four illustrated Shiba robots arranged as a team](/assets/marketing/robot-crew.png)

A clear brief for an AI coding agent names the change, the repository, the constraints, and the evidence a reviewer should inspect. It gives the person approving the work a concrete request to compare with the result.

A role description is not a task. “Act like a senior engineer” says how an agent should behave, but not what it should change. “Remove the duplicate confirmation prompt from the signup form and add a regression test” names an observable result.

## 1. State the result a reviewer can observe

Describe the behavior or artifact you expect. Name the relevant screen, API, file, or test when you know it. Avoid asking for broad improvement without saying what should change.

A useful outcome can be checked after the run. “Add an empty state to run history and cover it with a component test” gives the reviewer something to verify.

## 2. Name the repository and boundaries

Specify the repository and branch. Add the constraints that affect the solution, such as keeping an API stable or using existing design tokens.

Keep the scope focused. If the agent needs information you have not supplied, ask it to stop and ask rather than guess.

## 3. Choose verification before work starts

Name the checks that fit the change. A UI change may need a focused test and a rendered-page check. A data change may need a migration test and a read-back.

Ask for the actual result of each check. A skipped test is not a pass, and a unit test does not prove a live provider or external service worked.

## 4. Set a stop condition

State which change needs another decision. Examples include a schema change, broader access, an external write, or a deployment.

Also state what is out of scope. A request to prepare a patch does not grant permission to merge, deploy, or publish it.

## Example: turn a vague request into a reviewable brief

> Outcome: Remove the duplicate confirmation prompt from the signup form.
>
> Scope: Change the form and its focused tests. Keep API behavior unchanged.
>
> Checks: Run the form tests and route checks. Report any check that cannot run.
>
> Stop: Ask before changing an API, schema, or external integration. Do not merge or deploy.

This brief does not predict the implementation. It gives the reviewer a result, boundary, and check to compare with the proposal and final diff.

## Can a clear brief guarantee a correct patch?

No. A brief makes the request reviewable; it cannot establish that the code is correct. In Shiba's coding workflow, human approval comes before sandbox execution, but the reviewer still needs to inspect the diff and test results afterward.

The [task settings guide](/docs/task-settings/) explains what a run can receive. The [approval guide](/docs/approval-gates/) describes the decision before execution. For a review sequence, see [five checks before approving an AI coding run](/blog/five-checks-before-approving-a-coding-run/).
