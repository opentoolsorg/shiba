---
title: Employee goals
description: Plan outcome-owned work, request approval-backed execution, and review the linked evidence.
---

An employee goal connects an outcome, a lead employee, required deliverables, and an immutable plan history. It is a planning and review record, not permission to start work.

## Create a goal

Open an employee's page and select **Goals**. Enter the outcome, the files you expect, one execution lane, any source material, and the first plan summary.

Choose **Workspace files** when the employee should produce reviewable files without a repository. Repository plans and supplied-event lanes have narrower support; the goals panel tells you when a lane is not implemented.

A goal is editable only while it is in planning or blocked. Saving a plan edit creates a new immutable version instead of rewriting history. Creating the goal does not send a message, create a run, or start a sandbox.

## Read readiness honestly

The goals panel checks whether the pinned employee version, lane, deliverable contract, runtime route, required resource grants, and team execution signing configuration currently line up. **Ready** means the planning inputs check out. It does not prove model quality, grant authority, or guarantee completion.

Resolve blocked findings before requesting execution. A role template, connected account, or integration name is not a substitute for an exact grant.

## Request execution

For a ready goal, select **Request approval to execute**. Shiba freezes the current outcome, materials, success criteria, plan version, employee profile version, execution target, and required files into the approval request. If the plan changes, the old approval does not cover the new plan.

In a personal workspace, workspace-file goals and supported repository goals enter the ordinary approval inbox. In a team workspace, workspace-file goals create a dedicated shared room containing only the requesting person and the exact pinned employee. Shiba then creates a room handoff and shows the approval in that room. Review and approve it there before any work starts. The room and handoff ids are deterministic for safe retries but are keyed inside the Worker, so another workspace member cannot precompute and reserve them elsewhere.

Team execution uses the handoff's isolated executor. It does not use your personal run store, and membership in the workspace alone does not execute the goal. Repository execution in a team workspace is not implemented yet.

## Review the result

The goal shows the linked approval, run state, and review state. In a personal workspace, the goal panel can show linked deliverable metadata and version history. In a team workspace, detailed output and shared deliverables stay inside the room; open the room from the goal when you have access. Other workspace members can see the goal status without receiving private room contents.

Rejection returns the goal to planning with its lineage preserved. Revise the plan and request a fresh approval instead of treating the rejected approval as cover for new scope.

## Retry safely

If your browser loses the response after you request execution, repeating the same unchanged request is safe. Shiba uses the same approval or handoff lineage rather than starting duplicate work. A team room approval also stays tied to the exact current goal linkage, so an old or orphaned approval cannot start untracked work. Refresh the goal first when it has already moved into approval or execution.

## Current limits

- Goal execution still requires a human approval.
- Semantic quality still requires human review.
- Publication, external sends, purchases, deletes, and other effects need separate authority.
- Supplied-event lanes are not goal-executable here.
- Team repository execution is not implemented.
- Shared task assignment across several employees and people is not a goal-execution feature yet.

Next: [Work with your team](/docs/team-workspaces/), [review approvals](/docs/approval-gates/), or [review files and revisions](/docs/artifacts/).
