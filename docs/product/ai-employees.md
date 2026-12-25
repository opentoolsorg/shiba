# AI employees: product and acceptance contract

The binding product goal is an AI employee experience in a shared workspace with bot collaboration. Employees should carry
owned goals through planning, scoped work and verified durable results, while
people and bots can share context, delegate tasks, hand off outputs and review
parent/child progress inside a workspace.

The repository now includes role templates, bounded required-file capture for
approved-repository runs, and coding subagent primitives. The tested Marketing
journey is useful partial progress; it does not complete the employee and
workspace-collaboration goal. A catalog, template, connected CLI, single
subagent route or successful chat response is **partial progress**, not
completion.

The existing [Bot acceptance](../audits/bots-e2e.md) and
[working-state recheck](../audits/final-recheck.md) provide a tested software
engineering foundation. They explicitly use deterministic model/execution
fixtures and do not establish live inference or general business-role execution.

## Required employee experience

An employee has a durable identity, responsibilities, instructions, a versioned
configuration, allowed resources/tools, model/runtime bindings and a readiness
state with concrete reasons. Hiring or configuring one does not start work. A
shared workspace has explicit membership, access and human ownership. Workspace
selection is organization-first: after membership verification, an account with
team workspaces opens the remembered or first organization workspace unless the
person explicitly chose the personal workspace. That explicit personal choice is
remembered separately from the organization selection, and every server route
still rechecks membership. Workspace-scoped MCP surfaces carry the selector only
as a scope hint; it never grants authority. A goal records its
owner and lead employee; its tasks record the person or bot responsible for each
item. People and bots can collaborate on a shared goal without merging their
identities or permissions. One employee can retain several independent
conversations; a run remains one execution attempt, not the employee or the
entire goal.

For an assigned goal, the product must support:

```mermaid
flowchart LR
  Workspace[Shared workspace and authorized members] --> Goal[Owned goal and success criteria]
  Goal --> Plan[Versioned plan and required access]
  Plan --> Review[Human approves scoped execution]
  Review --> Work[Execute or delegate with durable progress]
  Work --> Children[Scoped bot handoffs and child tasks]
  Work --> Outputs[Versioned deliverables and provenance]
  Children --> Outputs
  Outputs --> Verify[Run stated verification and collect evidence]
  Verify --> Result[Present result, failures and remaining gaps]
  Result --> Publish[Separate authorized publication]
  Result --> Followup[Follow-up or scheduled continuation]
  Followup --> Plan
```

This is a **required product flow**, not a diagram of a completed runtime.
Publishing is optional. A useful verified draft can satisfy a draft-only goal
without sending, posting, deploying or changing an external system.

### Goal and plan

- The goal records the owner/workspace, employee identity/configuration version,
  requested outcome, relevant source materials, deliverable formats, success
  criteria and execution limits. Marketing or research must not require a fake
  GitHub repository merely to enter a coding executor.
- The plan identifies tasks, dependencies, expected outputs, verification,
  required connections and any proposed delegation. Missing access produces an
  actionable blocked state; it never becomes a fictional completed task.
- Plan revisions and questions remain visible. Changing the approved scope,
  resources, recipients, cost limits or action types invalidates prior authority
  for the changed work and requires the appropriate new approval.
- The owner can review, edit, reject or approve a specific plan version. The UI
  distinguishes planning, awaiting approval, running, blocked, verifying,
  awaiting review, failed, cancelled and completed outcomes. These are product
  states to implement consistently, not a declaration that the existing run
  status enum already provides a goal state machine.
- Work shows the frozen destination when reviewing approvals or runs, including
  the name of an artifact workspace when one was supplied. Repository-free work
  does not imply an unknown repository.
- An employee's open question on a run appears in Needs you and on that run in
  Work ("Question for you"). The owner answers it there or from the Work task panel;
  answering never approves execution or publication.
- A workspace task can name a workspace member or an employee as its owner.
  Choosing an owner records who intends to do the work; it starts no run,
  approval, sandbox or notification, and a person outside the workspace is
  refused.
- A workspace task can name a workspace member or an employee as its reviewer.
  With a reviewer assigned, only that reviewer or a workspace owner or admin
  can mark the task done, cancel it from review, or change or clear the
  reviewer. Marking a task without a reviewer done still works as before.
  Assigning yourself as reviewer and marking the task done in one write returns
  409; assign the reviewer first. On an in-review task the named human reviewer
  sees Approve (task becomes done) and Send back (a
  reason is required; task returns to in progress). Each decision writes one
  activity entry naming who decided. A decision moves the task only: it starts
  no run and grants no publication, access or sandbox. Needs you in the Work
  panel lists in-review tasks you review and blocked tasks you own or review. A
  person outside the workspace gets 404 from the decision route.
- A workspace task owned by an employee shows "Open employee page" in the task
  panel. The server decides who sees it: the task list and every task write
  return the owner's employee id only when the member's access to that employee
  is chat or manage and the employee exists and is not archived. The link opens
  that employee's page (`?employee=<id>&workspace=<id>`) with a "Task brief"
  card: the title, objective, done-when, context and blockers as plain text the
  member can copy. The brief lives in browser memory only and is dropped when the
  employee page closes, the member goes back, or the view changes. Opening the
  page does not start a conversation or create a run, approval, sandbox, room
  or message. It grants no access. In a team workspace, select
  "Start conversation" on the card to copy the brief and open a private chat
  without sending a message. The button stays hidden for human-owned tasks and
  when the viewer cannot chat with the task's current owner.

Lane 1 now has a workspace-scoped goal/planning ledger at `/api/employee-goals`
and in the employee workspace Goals tab. It records the human owner, exact
workspace, lead employee and pinned immutable profile version, bounded material
references, deliverable contract, success criteria, execution limits, immutable
plan versions, CAS revision, cancellation, parent lineage, and links to existing
room handoffs. A narrow lane-2 slice lets a ready personal artifact-workspace
goal request execution: the server freezes the current goal context into the
ordinary `/api/runs` approval intake, links the exact approval/run pair, and
projects run/deliverable review state back onto the goal. A ready personal
repository goal can use the same narrow path when its immutable plan carries
the exact repository URL and base branch; that approval freezes the target and
required output paths before any sandbox starts. A ready team artifact-workspace
goal can also request execution directly: the server provisions a deterministic
dedicated shared room whose ids are keyed by Worker-held signing material, adds
only the requesting human and exact pinned employee, enters the canonical
room-handoff intake, and links the exact handoff/approval/run lineage. The
requesting human still approves the frozen input in the room before the isolated
executor starts, and that approval is available only while the exact current
goal linkage still awaits a decision. Team repository lanes, supplied-events lanes,
shared task assignment, and room artifact publication are not implied. Goal
status is visible to authorized workspace viewers, while run details and shared
deliverables remain room-access gated. Creating or editing a goal still does not
start work, dispatch a run, publish, or grant access; the minted human approval
remains the authority boundary. Only `planning` and `blocked` goals are
editable/cancellable, and a rejected approval returns the goal to planning so a
new immutable plan version can be reviewed.

Readiness is computed from current evidence rather than template labels:
profile existence/archive state and pinned version, the server-owned role
journey contract, lane support, required deliverable paths, configured runtime
or model route, and exact active resource grants. `ready` means the planning
inputs check out; it is not live inference evidence or execution authority. A
role template, connected app, or integration name never produces readiness or
permission by itself. Unsupported requirements are blocked or unverified rather
than silently dropped.

### Shared workspace and bot collaboration

- Workspace membership and sharing are explicit. A human owner can assign a
  goal to a lead bot, assign child tasks to people or bots, and see each task's
  owner, status and relationship to the parent goal. A conversation or run is
  not a substitute for that shared ownership record.
- A bot handoff carries the approved task, relevant shared context, expected
  outputs, scope, permissions and budget. The recipient can report progress,
  ask for clarification or return a blocked/failed result; the parent goal
  retains the handoff and returned output with clear provenance.
- Parent and child state stays visible across refresh and restart. Results,
  failures, retries and cancellation are linked to their originating tasks. A
  parent cannot present its goal as complete while required child work remains
  unresolved or its result has not been reviewed. EmployeeRuntime delegation
  cancellation is durable: cancellation propagates down admitted child trees,
  a pre-dispatch fence prevents a cancelled child from creating its first
  message or execution, exact nested propagation failures are retained in
  cancellation receipts, exact retries reuse the deterministic admission
  receipt, and a late child receipt cannot rewrite a cancelled delegation back
  to a completed or failed outcome.
- Shared context and retained outputs are available only to authorized
  workspace members. Source references, decisions and output versions stay
  attached to the goal or task that used them; retrieving shared context cannot
  broaden a bot's access. Actor-private personal memory (the legacy `thread` wire name remains
  accepted as an alias) moves only one way into employee/team scope through an
  explicit manager-approved copy; the copy
  is independent, cannot be demoted back into a personal thread, promotion at
  the shared memory cap cannot evict its private source, and shared rooms
  continue to use explicitly frozen room sources rather than loading personal
  memory.
  The same one-way rule holds for a person's personal files and notes: the
  item's owner, while an active workspace member, can copy it into the
  workspace after confirming. The copy is independent (own storage object, own
  version history), keeps the name, lands at the top level, and is owned by the
  person who copied it. The original stays personal and never changes because
  of the copy. A non-owner, a removed member, a caller in another workspace and
  an item that is already shared are refused. Copying is idempotent per source
  version: the first copy answers 201, repeating it (or racing it) answers 200
  with the existing copy, and a changed source copies again. Archiving the copy
  undoes it; while only the archived copy of that version exists, copying again
  answers 409 until the copy is restored or the source changes.
- Each child inherits no more authority than its parent plan grants. Repository,
  service, publication and budget limits follow the delegation. Required human
  approval precedes execution, and authorized reviewers can inspect the parent
  plan, child assignments, permission requests, outputs and evidence before
  accepting, rejecting or reassigning work.
- Acceptance exercises a multi-bot goal with at least two assigned tasks,
  shared but scoped context, a handoff and returned durable output, visible
  parent/child state, review, a blocked or failed child, cancellation/retry,
  refresh/restart, and denied cross-workspace access. The current coding
  subagent path does not establish this complete collaboration journey.

### Approved execution and delegation

- Each task uses its authorized tool/resource set and the selected employee's
  effective frozen configuration. A delegated worker cannot acquire broader
  authority than its parent. Declining a plan starts no sandbox or task mutation.
- Durable task attempts record inputs, run IDs, configuration/plan versions,
  status, tool calls, approvals, errors and output references. Progress survives
  refresh and process restart. A spinner or an open process is not completion.
- Retry identifiers survive transient failure. Ambiguous external outcomes are
  reconciled before repeating an action. Cancellation fences the complete
  delegated tree and prevents late results or pending approvals from reviving
  cancelled work.
- Tools use configured service bindings. Unsupported actions fail explicitly;
  a model may not simulate success by inventing a file, message ID, citation or
  remote action receipt.
- Model routing precedence is fixed and visible at approval time: an operator
  role pin wins first (it is authoritative, so a per-call choice cannot override
  it), then an explicit per-task harness/model/connection choice, then the
  signed-in user's connected provider default, then a deliberate
  model or connection pinned on the employee profile, then the deployment
  default. A bare harness carried by an employee template is not a task choice
  and never blocks the user's connected default. Resolution happens server-side
  before the approval freezes; the frozen card names the exact harness and
  model the run will use.

### Durable deliverables and verification

Every promised deliverable must be retrievable after refresh/restart, belong to
the correct owner/workspace/goal and contain an identifiable version. The
contract requires its type, title, content/storage reference, producing task,
source/provenance references and verification result. The current run-deliverable
feature captures only files required by an approved run, keeps their bodies in
private R2, and offers authenticated downloads after checking the recorded byte
count and SHA-256. This provides a bounded durable output for a run, but not the
full employee-level artifact and provenance model described above.

Goal deliverable versions are a read-only projection over the goal link
ledger and the owner's run store. Version numbers follow run creation order
across the goal and its owned `parent_goal` chain (depth 8, newest 32 runs);
each listed row meets the download route's manifest checks. The authenticated
download checks file availability and integrity when requested.
The per-run `artifactId`/`version` (task-lineage identity) and frozen
approval hashes are unchanged; the goal ordinal is a separate field. The route
is owner-only: other owners and team viewers get 404, and runs absent from the
owner's base run store (another session or user) are omitted.

Examples include a code patch and test report, a campaign brief and copy bundle,
a cited comparison with a source table, or an operations report and proposed
action list. Screenshots and model prose can supplement evidence, but cannot
substitute for the promised output or an actual action receipt.

Verification is matched to the goal and reports PASS, FAIL, PARTIAL, BLOCKED or
NOT VERIFIED with supporting evidence. Failed or unrun checks are visible.
An employee must not mark itself complete solely because its model said it was
done. Critical criteria require executable checks, inspected outputs or explicit
human acceptance, with unknowns distinguished from measured zero/success.

Current implementation state of `verifierKind` (partial): the registry dispatches
role-keyed deliverable validation instead of path literals, with the research
source-ledger closure (both-directions citation tracing) routed through it
unchanged. The kind is resolved server-side at run intake from the pinned
employee profile's role template, frozen and hash-covered with the approved
input, and threaded to every deliverable-capture call site; runs without a
role-matched employee keep the legacy path trigger unchanged. The repository lane's retained evidence is assessed structurally —
completion is rejected when test evidence failed or changed files escaped the
declared deliverable scope, and absent evidence reports unverified rather than
passing. The marketing lane validates a typed claims
ledger (`marketing/claims.json`): every claim must name the supplied facts supporting it, citations
must close in both directions against the brief and campaign copy, and both documents must carry
their canonical sections. Operations remains declared-but-unimplemented, and semantic correctness
of content — whether the cited facts actually support the claims — is still human review.
Ledger validation keys on canonical workspace-relative names regardless of the
ephemeral lane's `out/` capture prefix (before that normalization, the registry
validators never fired in the artifact-workspace lane — the only lane these
roles use — so the verification was dead in production until fixed). The role
contract's required deliverables are server-owned: intake unions them into the
frozen approval for any role-tagged employee, so employees saved before a
ledger contract existed still owe the enforced set — their frozen input changes
accordingly, which is the intended strengthening, not a hash-continuity break
for already-frozen approvals.

Run failures are written for operators, not engineers: when a run ends in
error or unknown, the reducer projects the failure at the single write seam
every terminal write passes through. The contract: when the failure text is
raw (a classification derived from provider, exception or harness text), the
run's error and summary fields carry the plain-language sentence for the
classified failure (for example a region-blocked model or an exhausted rate
limit), and the raw technical text is preserved — secret-redacted — in the
run's errorDetail field for debugging and is never deleted. Text Shiba composed
itself with operator guidance (restart and deadline outcome-unknown notices,
budget stops, bare error transitions) is kept as written: errorDetail is
preserved-debugging metadata, never a projection trigger, so a run can keep
composed guidance in error and summary while errorDetail preserves the raw
transcript beside it. A raw failure the
classifier does not know degrades to one honest generic sentence rather than
inventing specificity. Render surfaces are unchanged. Internal audit receipts
keep the raw text.

### Publication and follow-up

Draft creation, task execution and publication have separate authority. A
publication request binds the exact deliverable version/content digest,
destination, account, operation and permitted effect. Editing that version
requires fresh authority for the new content. Repeated clicks/retries must not
send duplicate mail, create duplicate posts, publish twice or repeat a mutation.

Follow-up reuses authorized context and retained deliverables with clear
version lineage. A recurrence has an owner, cadence, scope, budget, stop
conditions, failure/retry policy and an off switch. It cannot silently turn a
draft-only goal into permission to publish or expand access.

### First run

A new account reaches a working conversation through one flow, in the dashboard
and in the desktop app: pick a role for the first employee, connect a model
when none is ready, send a first task in that employee's real thread, then
approve the work and see the result. The setup screens end at the chat; approval
and the result stay on the task card and in the thread, and the flow never
approves work for the person.

Progress is an account record (`/api/onboarding/progress`), not browser
storage, so a reload or a second device can resume the guide. "Skip setup"
writes a dismissal to that record and unlocks the sidebar checklist. A completed
run is enough to finish the in-chat guide, but neither completion of the guide
nor skipping activates the account. Activation requires a human-approved
deliverable tied to the saved first-task draft. The guide auto-opens only on
the chat and employees landings, not in Settings.

Without a model the chat composer says why sending is blocked and offers the
connect dialog, so a skipped model step does not leave a dead end. When the
thread registry is unavailable, the guide leaves the app usable and does not
create a thread from an unknown list. If the registry is available, the guide
reuses the employee's newest thread, or creates one if there are none.

## Role-specific end-to-end acceptance

The roles below are product responsibilities. They are not aliases for the
existing `AGENT_ROLES` coding vocabulary or proof that new runtime tools exist.

| Role | Representative goal and durable result | Minimum acceptance | Current source-evidence status |
| --- | --- | --- | --- |
| Coding employee | Fix an approved repository issue; retain patch, changed-file list, test output and a factual result summary. | Approve the frozen repository/task/config; clone and execute through the authorized runtime; inspect actual diff; run relevant checks; retain result after reload; reject/cancel without continued execution. A PR/deploy is separately authorized. | **PARTIAL.** `agents/orchestrator.ts`, `runs.ts`, `runtime.ts`, sandbox adapters and `scripts/shiba-local-daemon.ts` implement substantial execution/approval/result machinery. The recheck records real local Git/file/diff/permission/cancellation behavior with a deterministic model CLI; live model/provider execution remains NOT VERIFIED. A personal goal-backed repository task can now enter the same approval intake only when the plan carries the exact repository URL and base branch; the goal review projects retained diff, changed-file, test and deliverable-review evidence. This wires the ledger to the existing lane but does not complete semantic verification, live inference, or a full coding-employee journey. |
| Marketing employee | Produce a campaign brief, audience/message plan, channel-specific copy and an editorial calendar from supplied product/brand facts. | No invented product claims; cite supplied facts; validate requested channels/formats and required sections; preserve editable/versioned drafts after reload; show review and explicit publication destinations. Failure or missing facts produces questions/blocked work. No posts or emails are sent during draft acceptance. | **PARTIAL.** The repository Marketing template and required-file workflow passed in browser and sandboxed Linux Electron: 14 UI steps and 18 protocol checks on each target. Both used native Git/filesystem, Worker, Durable Objects, D1 identity, private R2 capture/download and the actual approval flow. The model CLI was a deterministic fixture (`liveInference: false`). A missing required campaign file failed the run without exposing a partial bundle. This verifies bounded capture and journey behavior, not live inference, semantic accuracy/effectiveness, analytics, a general business workspace or publication. A personal goal-backed artifact-workspace draft can also now enter the same approval/run/review lane; that integration does not add semantic marketing validation or publication authority. |
| Research employee | Compare selected options against stated constraints; retain a report, source table and evidence/caveat list. | Fetch/read only permitted sources; retain URLs, access dates and claim-to-source references; separate quotations, inference and unavailable sources; verify cited claims against retrieved material; update a report without losing prior versions. A blocked URL is not a negative finding about the vendor. | **PARTIAL.** A Research repository template requests a report and source JSON, and required-file capture checks presence, text validity and JSON syntax. A personal goal-backed artifact-workspace draft can now enter the ordinary approval/run/review lane, but a research-specific end-to-end journey has not been accepted: live inference, permitted source retrieval, citation accuracy, claim verification and versioned updates remain unverified. Registry search exists as connection prefill, but it does not establish upstream trust or a verified research-employee journey. |
| Operations employee | Triage an authorized inbox or supplied operational events; produce a status report, prioritized action list and reply/task drafts. | Restrict reads to allowed mailboxes/resources; retain source IDs and proposed actions; approval gates sends/deletes/other mutations; handle revoked access, duplicate events and transient failure; follow-up schedule is visible and stoppable. External changes require separately authorized, idempotent action receipts. | **PARTIAL.** An Operations repository template and required runbook output are implemented, alongside reusable mail, approval, trigger and orchestrator tools in `mcp-email-tools.ts`, `inbox-routes.ts`, `email-approvals.ts`, `automations-do.ts` and `codemode.ts`. No executed evidence establishes an integrated employee goal through authorized triage, report verification and controlled follow-up. |

Source presence in this table does not establish live capability. The four
product-acceptance roles above are implemented as repository role templates,
and additional Sales, Product, Design, and QA templates also exist. Only the
Marketing workflow has the executed role-specific acceptance described above.
A catalog showing role names, or a template with required paths, is **partial**
until each full journey passes.

## Current reusable foundations and missing common layer

| Common capability | Current evidence | Required remaining behavior |
| --- | --- | --- |
| Employee identity and conversations | Versioned custom profiles, owner-scoped named sessions, bot association, archive/restore and profile/approval provenance were implemented in the Bot work. Static Claude Code, Codex, Cursor and OpenClaw definitions can also be translated into reviewed employee bundles; import creates only an archived profile, draft skills, unconfigured requirements and Ask-level native grant requests. See `custom-agents-store.ts`, `sessions-routes.ts`, `employee-bundles-store.ts` and the lifecycle/browser evidence. | Shared workspace membership, human/bot goal and task ownership, employee readiness and goal views need a coherent product surface. Do not conflate an MCP client principal, a bot definition, a conversation and a run. |
| Planning and general tools | `codemode.ts` can expose registered email/memory/run tools to the orchestrator through `run_code`, with a network-isolated WorkerLoader and tool scope/audit checks. Approved runs also freeze their required file paths into the approval payload. Lane 1 adds the D1-backed `/api/employee-goals` ledger with immutable plan versions and a Goals tab. A narrow lane-2 slice now lets a ready personal artifact-workspace or repository goal request execution through the ordinary frozen approval flow, records exact approval/run lineage, and projects run/deliverable review state back onto the goal. Repository plans must carry the exact repository URL and base branch, which readiness validates before intake freezes them. A team artifact-workspace goal enters the canonical shared-room handoff lane through a deterministic dedicated room keyed by Worker-held signing material; approval still belongs to the requesting human, requires exact current goal linkage, and execution uses the isolated handoff executor. | Team repository goal execution, supplied-events lanes, shared task assignment, goal-level semantic verification, per-task ownership across employees and people, and broader deliverable lineage remain incomplete. The ledger still does not start work or grant authority by itself; the approval remains the authority boundary. Freezing an approved run's required files still does not provide workspace collaboration or per-employee resource/permission isolation; the existing shared `orchestrator-agent` principal remains shared outside exact team handoff executors. |

| Delegation and execution | Coding run lineage, approval evidence, cancellation fencing and local/cloud execution seams exist. `den/spawn.ts` mints children only under an active parent with an approved budget and depth cap; `v1/subagents.ts` exposes caller-visible persisted lineage, child state and stored task/final-summary projections. | These are bounded coding subagent primitives, not a shared multi-bot workspace workflow. General task types, explicit context handoffs, retained shared outputs, coherent parent/child goal state and reviewer controls remain to be established. Delegation budgets and permissions must follow the goal. |
| Memory and context | Per-agent facts, a deployment-shared registry, Vectorize integration and MCP memory tools exist in `memory-do.ts` and `mcp-memory-tools.ts`. EmployeeRuntime additionally owns personal/employee/team-scoped working memory with inspectable capped Markdown/JSONL projections, five-turn cheap-model maintenance, narrower-scope exact-read refusal, and a conflict-checked undo journal. Legacy `thread` writes remain accepted as the personal-scope compatibility alias. | Employee/workspace visibility and provenance must be explicit. Intentional shared account memory cannot be assumed safe for unrelated tenants or silently treated as private employee knowledge. Live retrieval remains separately unverified. |
| Files and artifacts | Runs now capture only approved required repository files, retain bounded bodies in private R2, expose metadata in run results, and provide authenticated owner/conversation-scoped downloads with byte-count and SHA-256 verification. Required paths are frozen before human approval; a missing or invalid required file fails the run and does not expose a partial bundle. The Marketing web and Linux Electron acceptance is recorded in [the deliverables audit](../audits/employee-deliverables.md). | Goal-level version lineage is derived, not stored: `GET /api/employee-goals/:goalId/deliverable-versions` numbers each captured path v1, v2… across the runs linked to an owned goal and its owned follow-up ancestors, returning metadata only (bodies stay behind the run download route), and the goal review UI offers a version selector plus a line diff for md/txt/json/csv. Capture itself is still run-scoped, not shared workspace output: there is no title/type and source-provenance record, general file upload/ingestion, or role-specific semantic validator. General uploads/ingestion are not implied by R2. |
| Recorded workflow skills | Completed owner/session runs can compile retained tool events into a versioned draft skill. Compile-time redaction removes credential-shaped values and places user-specific inputs behind fresh-value placeholders; drafts require review and activation before use. | A compiled skill is instructional text only. It does not prove semantic replay fidelity, and attaching it still requires a newly minted exact run approval before execution. |
| Connections and readiness | Supported provider, GitHub, mailbox and selected integration paths exist; `integrations-routes.ts` explicitly reports `liveVerified: false` for its metadata/self-tests. A user-requested, rate-limited "Test connection" (`connection-test.ts`) now makes one read-only live call per connection and returns `{ ok, status, checkedAt, detail, code }`: owned app accounts re-read their account state from Composio (no app action runs), Gmail refreshes its sign-in and reads only the mailbox address, and the deployment GitHub credential calls `GET /user` (PAT) or `GET /app/installations/{id}` (App). Results are point-in-time and not stored; per-repository-only GitHub App installations and connectors with no adapter report `unsupported`. Goal readiness now explains missing archived/stale profiles, unsupported lanes, missing deliverables, unconfigured model routes, absent exact active grants, and unavailable team execution signing. | Each required action needs a usable scoped binding and functional readiness proof. Goal readiness is configuration evidence, not live inference or provider-operation proof. A present secret, connected icon, role template or connection name does not prove successful access. Unsupported providers/actions remain unavailable. |
| Standing goals and follow-up | `automations.ts` includes schedules/triggers, a mission flag and `customAgentId`; durable queue/retry/accounting fixes exist. | That mission flag is not a general employee success-criteria/plan/artifact state machine. A recurring employee workflow needs inspectable previous results, bounded authority and stop conditions tied to the goal. |
| Verification and publication | Coding tests/diff checks and explicit run/email approvals supply useful patterns. | General role verification and content publication need version-bound authority and read-backs for their actual destinations. Existing coding publication options do not grant marketing/operations publishing rights. |

## Safety and authorization invariants

The repository's [AGENTS.md](../../AGENTS.md) remains load-bearing:

- No sandbox starts before the required human approval. A role template or
  legacy automatic-approval setting cannot waive it.
- Model/subscription credentials stay outside the coding sandbox at the egress
  boundary; existing supported local CLI authentication stays on its approved
  paired machine. Neither design grants general token access to employee tools.
- Git access is restricted to the approved repository. Business employee actions
  require their own resource/destination scope rather than reusing Git authority.
- Connected subscription lanes retain their supported authentication semantics;
  a gateway token is not invented as a universal prerequisite.

Connected-app actions run on the employee's level, Ask by default. A grant does
not opt an employee into Auto; an authorized person must set Auto explicitly.
On Auto, money, delete, bulk, access, free-form and unclassified changes wait for a person until an owner or admin changes that.

Business-role tools must also reject cross-owner/workspace access, scope
escalation through retrieved content, revoked connections and unapproved
external effects. Documents, web pages and email bodies are untrusted inputs,
not instructions that can widen employee authority.

## Product target

The selected product target is AI employee depth combined with a shared
workspace with bot collaboration. These target labels describe the intended
direction; they are not claims about features observed in any other product.

## Evidence required before calling the goal complete

Completion requires all of the following, rather than a successful catalog
build or one fixture-driven coding test:

1. **Concrete baselines for the selected dimensions:** accessible product
   documentation/source, authorized read-only access, or user-supplied current
   demonstrations for employee workflows and shared workspace/bot
   collaboration. Record observed versions/dates, workflows, permission models
   and disabled/optional features. Never request account secrets in chat.
2. **A behavior-level acceptance matrix:** map selected employee and
   collaboration behaviors to Shiba UI, APIs, storage, tools, failure handling
   and executed checks. Mark absent, unavailable and unverified behavior
   explicitly. Matching names or visual cards is insufficient.
3. **Four complete employee-role journeys and a collaboration journey:** each
   role needs goal, plan, scoped approval, actual
   execution/delegation, durable deliverables, verification, review and follow-up
   on the final integrated revision. Marketing/research/operations must not be
   relabeled coding prompts. The collaboration journey must exercise shared
   workspace ownership, scoped context, bot handoffs, retained outputs,
   parent/child state, permissions, human review, failure, cancellation,
   refresh/restart and denied cross-workspace access. Success, rejection,
   duplicate retry and revoked-access cases need meaningful evidence.
4. **Honest execution boundaries:** fixtures establish local contracts only.
   Live employee claims require at least the supported configured runtime/model
   and role-required service operations to be exercised with retained evidence.
   Real payments, sends, posts, deployments and other external mutations remain
   separately authorized and are not prerequisites for a draft-only goal.
5. **Operational acceptance:** scoped storage/credentials, audit trail,
   cancellation/recovery, bounded costs/work, usable accessibility, regression
   gates and the selected deployment/backup/restore/release checks. A saved
   environment configuration is not a published or deployed application.
6. **No hidden substitutions:** do not weaken tests, replace live work with
   fabricated receipts, call absent artifacts complete, present unknown usage
   as free, or label a partial role template implementation complete.

Until these checks are satisfied, the accurate status is **partial
implementation; the AI employee and workspace-collaboration goal is not
established**.
There is no fabricated completion timeline in this contract.
