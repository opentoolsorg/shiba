# Employee work lifecycle

This is the shared lifecycle for work in Shiba. Repository sandbox execution is
one lane. Artifact generation, employee app actions, local-machine execution,
browser/computer sessions, automations, research, marketing, operations, and
channel-delivered work follow the same control shape.

```text
 1  intake      person/channel/automation creates or selects workspace work
 2  orient      employee runtime/orchestrator loads workspace, employee, and context
 3  plan        produce or update a goal/plan/task with exact scope
 4  approve     required human approver grants exact frozen authority
 5  dispatch    run orchestration mints or resumes an approved run/attempt
 6  execute     one execution lane performs the approved work
 7  evidence    lane emits progress, artifacts, receipts, errors, and provenance
 8  verify      lane and control plane record verification or explicit gaps
 9  review      workspace members inspect deliverables and decide next action
10  publish     a separate approved action may cause an external effect
11  follow-up   result becomes memory/context only under sharing policy
```

## Control requirements

- **Intent is structured before execution.** Prose can start a conversation, but
  a run starts from a structured task/action envelope.
- **Approval freezes authority.** The envelope carries actor, workspace, employee
  profile/version, target, action, resources, model/runtime lane, expiry, and
  limits.
- **The employee runtime/orchestrator does not perform external work.** It
  coordinates identity, conversation, approvals, lineage, and recovery. An
  execution lane performs the approved action.
- **Every run has lineage.** Parent/child work, retries, cancellation, receipts,
  and deliverables stay connected.
- **Evidence is part of the result.** A result without enough evidence is partial,
  blocked, failed, or unknown. It is not verified.
- **Publication is separate.** Creating a draft, branch, file, report, or plan
  does not grant permission to publish, send, merge, post, purchase, or mutate an
  external system.

## Current goal-ledger boundary

`/api/employee-goals` owns workspace-scoped goal, plan, readiness, and lineage
records. For a ready personal artifact-workspace or repository goal, `POST
/api/employee-goals/:id/execute` freezes the current goal outcome, materials,
success criteria, plan version, employee profile version, exact execution
target, and required output paths into the ordinary `/api/runs` approval intake.
A repository plan is not ready unless it carries the exact repository URL and
base branch. The minted approval remains
the only execution authority; no sandbox starts when the goal is created,
edited, or linked. After queueing, the ledger records the exact approval and
deterministic run id, projects run/deliverable review state back onto the goal,
and returns rejected approvals to planning for a new immutable plan version.

For a ready team artifact-workspace goal, the same execute route does not use
the caller's private run store. It derives deterministic room, task, and handoff
ids from the workspace, goal, and revision through the Worker-held internal
signing key, so workspace members cannot precompute and reserve those ids in
another room. Readiness marks team workspace-file goals blocked while that key
is unavailable, and the execute route still fails closed as a defense in depth.
It provisions a dedicated shared room containing only that
requester and the exact pinned employee, then enters the canonical
`/api/collaboration/rooms/:room/handoffs` intake. That intake freezes context,
mints the isolated team executor, queues the approval, and atomically
retries/adopts the same handoff after an interrupted request. The room approval
route remains the only decision lane and additionally requires the exact
handoff/approval/run linkage on a goal still awaiting approval, so an orphaned
or obsolete queued approval cannot dispatch work. An accepted decision tells the
room to refresh, so every reader sees it at once. Goal reads validate the
handoff, executor, approval, run, employee id, and pinned version before
projecting state; detailed evidence is exposed only to current room readers.
This is still a narrow vertical slice. Team repository execution and
supplied-events lanes are not goal-executable through this route, publication
remains separately authorized, and semantic quality still requires human review.

## Lane differences

| Lane | Starts after approval with | Must return |
|---|---|---|
| Repository sandbox | Repo/ref/task, scoped git authority, harness/runtime selection | Diff or clear failure, logs, files, verification, optional PR publication evidence |
| Artifact workspace | Workspace folder/output contract, input files/context, employee profile/version | Files, versions, provenance, validation outcome |
| Employee app/tool action | Exact integration/action/input, workspace/employee grant, policy decision | Receipt, provider result or failure, idempotency key, external-effect status |
| Local paired machine | Machine/user lane, exact job envelope, daemon capability | Machine-local outcome, encrypted/archive evidence where applicable, completion status |
| Browser/computer | Session/profile or dedicated computer grant, takeover/control state, exact task | Action transcript/evidence, screenshots or logs where applicable, released session state |
| Research/operations/text lane | Goal/task, selected context, output contract | Reviewable deliverable, sources/provenance, verification or caveats |

## Repository sandbox detail

```text
 1  approve     exact repo/ref/task and harness/runtime route are frozen
 2  dispatch    work orchestrator sends a structured envelope to the
                Run Execution Agent (current implementation: OpenCodeAgent)
 3  sandbox     Sandbox DO starts an ephemeral container for the run
 4  clone       container receives only the approved scoped git capability
 5  execute     exactly one harness CLI/ACP lane runs
 6  collect     worker/control plane collects diff, logs, output files, and status
 7  verify      tests/checks or explicit unverified state are recorded
 8  publish     push/PR/publication occurs only through its approved path
```

The Run Execution Agent coordinates this lane. It does not make independent
product decisions, and harness selection does not make that harness the system
orchestrator.

## Cancellation, retry, and unknown outcomes

Cancellation is an authority transition, not a best-effort UI action. The control
plane must stop new claims, revoke lane access where possible, propagate stop to
the lane, and preserve evidence for work already performed.

Teardown releases a terminal run's repository claim after confirmed sandbox
destruction or executor settlement. A local cancellation acknowledgement alone is
not proof of exit; if exit is unconfirmed, the claim expires on its existing
lease. A resumable budget hold keeps the claim even after teardown succeeds.
A run that failed before it started, and a local run with no mailbox record,
never had a writer, so their archive capacity and claim are released at once.

Retries create visible attempts in the same run lineage. They do not silently
replace the original attempt. If the control plane cannot prove whether an
external effect happened, the result is **outcome unknown**. A receipt or later
reconciliation must anchor any retry.
