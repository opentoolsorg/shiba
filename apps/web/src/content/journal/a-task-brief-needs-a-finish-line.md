---
title: A task brief needs a finish line
description: A useful coding brief names the result, scope, checks, and stop conditions before anyone approves execution.
pubDate: 2026-11-30
category: guide
pattern: what-is-what-could-be
summary: Define the requested result, working context, verification, and stop conditions before an AI coding run begins.
---

![Four illustrated Shiba robots arranged as a team](/assets/marketing/robot-crew.png)

A role is not a task. “Fix onboarding” names a topic, but it leaves open what should change, where the work belongs, and how you will decide that it is done.

A useful brief gives you a finish line before execution starts. It does not need to predict every line of code. It does need to make the result and its limits clear enough for a person to review.

## Start with the result

Describe the output, not the personality of the employee. “Act like a senior engineer” does not say what to deliver. “Remove the duplicate confirmation prompt from the signup form and add a regression test” does.

Write down how you will recognize the result. A visible behavior, a file, or a test can make a better acceptance condition than a general request to improve quality.

## Name the workspace and boundaries

Say which repository or files are in scope. Add the constraints that matter: keep the public API unchanged, follow the existing design tokens, or do not touch generated files.

Keep the boundary short. A list of unrelated prohibitions can hide the one constraint that matters. If the agent needs information you have not supplied, ask it to stop and ask rather than guess.

## Choose the evidence

Tell the agent what it must run or return so you can review the result. A focused test, a route check, or a diff summary can help. Ask it to report a check it could not run instead of describing it as passed.

Verification should fit the change. A copy edit may need a rendered-page check. A state change may need a regression test. A passing test suite still does not prove that a live model or external service behaved correctly.

## Say when to stop

Make the edge of the task visible. Ask the agent to stop if the fix needs a schema change, a new permission, or a change to an external system. State whether a pull request, deployment, or publication is out of scope.

This gives the reviewer a useful choice. They can approve a bounded request or ask for a different plan before work begins.

## Example: narrow the request

Instead of “Fix the signup flow,” write:

```text
Outcome: Remove the duplicate confirmation prompt from the signup form.
Scope: Change the form and its focused tests. Keep API behavior unchanged.
Checks: Run the form tests and the route checks. Report any check that cannot run.
Stop: Ask before changing an API, schema, or external integration. Do not merge or deploy.
```

The example does not guarantee a correct implementation. It gives the reviewer a concrete request to compare with the proposed plan and the eventual diff.

## Approval cannot replace a finish line

Shiba's coding workflow puts human approval before sandbox execution. The approved request freezes the repository, task, configuration, and required paths. If a required file is missing, the run fails instead of exposing a partial bundle.

That boundary keeps the approved request stable. It cannot make an ambiguous task precise. Review the brief and the proposed plan before you approve. Then compare the result with the finish line you wrote down.

The [architecture guide](/docs/architecture/) explains the approval boundary. The [readiness page](/docs/readiness/) records what has and has not been verified.
