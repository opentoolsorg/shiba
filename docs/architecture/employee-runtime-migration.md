# Employee runtime migration

This document audits the current architecture and defines the migration to a
provider-independent AI employee runtime. It is an architecture plan, not a
claim that the target state exists.

## Audit

Shiba already has more employee infrastructure than a coding-only
orchestrator name would suggest. The migration should move ownership and
boundaries, not rebuild every subsystem.

| Area | Current state | Migration problem |
|---|---|---|
| Employee identity | `org_custom_agents` and `org_custom_agent_versions` store versioned employee profiles in D1. `CustomAgentConfig` carries role, instructions, library links, tool scopes, approval policy, repository, harness, model, and sandbox preferences. | `harness` is now optional for new employees, but identity, model policy, tool authority, repository preference, and execution lane configuration still share one configuration blob. |
| Orchestration | `apps/backend/src/agents/orchestrator.ts` uses Cloudflare Agents SDK and AI SDK through `Think`. It owns approvals, run lineage, chat sessions, delegation, cancellation, and recovery. | The object is keyed by user/session/thread rather than by employee. Employee identity is metadata attached to a run or session, not the coordination boundary. The class name and large parts of its state model remain coding-run centric. |
| Chat and Work modes | Chat mode already exists. `conversation-mode.ts` disables tools for plain chat and allows selected read-only/generation tools for a single turn. App-only Work turns use the employee tool policy. | Both modes depend on the legacy orchestrator and its session naming. Work execution still centers on delegated coding runs and sandbox evidence contracts. |
| Coding providers | OpenCode, Claude Code, Codex, and other harnesses sit behind `harness/` transport shims. `OpenCodeAgent` is the sandbox-side execution child even when it drives another harness. | Provider selection is no longer mandatory in employee profile creation. Run admission still falls back to deployment coding-provider defaults when sandbox work is approved. |
| Sandbox execution | Sandbox containers provide isolated execution. Approval is minted before a sandbox starts, and egress attaches credentials outside the container. | This is the correct high-trust lane for terminal/code work. It is not optional enough: approval, evidence, and run concepts assume this lane in several contracts. |
| Memory | `Memory` Durable Objects store facts and owner memory. Vectorize stores embeddings. Memory routes and MCP tools exist. | Memory is split across agent-named facts, owner memory, conversation state, knowledge modules, and files. There is no single employee-private/thread/shared model with uniform tenant checks. |
| Workspace knowledge | D1, R2, files, notes, knowledge ingestion, projects, and semantic search already exist. | These capabilities are workspace features, not yet a repository-independent employee workspace with private files, generated artifacts, and shared knowledge under one permission model. |
| Tools and integrations | The lazy tool catalog, MCP registry, connected app actions, browser tools, media tools, and employee tool policy exist. `employee-run-tools.ts` resolves authority server-side. `EmployeeRuntime` now supplies this registry to direct multi-step model turns using the server-resolved employee actor, and streams inspectable tool activity. Governed workspace knowledge search and exact-source knowledge reads are exposed as read-only native actions. Search uses the exact `workspace` grant sentinel; reads require grants for the exact file/note IDs returned by search. Retrieval still filters each file/note chunk or source through owner/workspace permissions. Approval-required actions still execute through the existing exact-payload approval boundary. | Tooling remains distributed across legacy orchestrator, runtime, browser, terminal, external APIs, and employee delegation. Owner-reviewed external MCP actions are available to the runtime through execution-bound authority, but browser/terminal execution and durable Work orchestration are not fully unified yet. |
| Scheduling and automation | `Automations`, queues, workflows, alarms, Slack/email ingress, routines, and run recovery exist. `EmployeeRuntime` now has a first guarded routine-scheduling slice using Agents SDK persistent interval schedules. | Runtime routines are actor-conversation scoped, inference-only, deduplicated, capped per employee, minimum-interval bounded, manager-controlled in workspaces, cancelled with their owning conversation or archived employee, and fail closed for teams, on the route and in the object. D1-backed routine inspection, event triggers, delegation-depth limits, spend budgets, and notification policy remain. The employee details panel now exposes conversation-scoped routine inspection, creation, and cancellation controls. |
| Frontend | Custom employee profiles, roster/workspace surfaces, approvals, work views, files, memories, skills, and integrations exist in the dashboard. | Creation no longer forces a harness, but operation still exposes coding/repository concepts to non-technical users. There is no single employee-centric runtime surface for chat, work, memory, files, tools, schedules, and history. |
| Deployment state | Durable Objects coordinate live state. D1 owns shared records. R2 owns bytes. Vectorize owns embeddings. Queues and Workflows carry asynchronous control. | This ownership model is sound. The migration must not mirror all of D1 into the employee object. It needs a stricter split between durable domain state and live execution coordination. |

## Product benchmark consequences, November 27, 2026

External workspace products validate these production-critical directions without
changing Shiba's architecture or trust boundary:

- Onboarding should hand the user to the employee thread instead of making Work the home surface.
- The dashboard should explain the runtime as an employee workspace, not as a repository-run console.
- Workspace employees should use workspace-owned provider authority; member keys must not be spent accidentally.
- Team chat has a daily reply limit for each workspace. Scheduling and Work execution still need budget accounting before they open for teams.
- Missing app connections should become actionable employee-thread surfaces, not hidden settings errors.
- Governed file, terminal, browser, and paid data/API tools should share the approval, credential, audit, and spend boundary.
- Employee runtime streams need one durable conversation writer, resumable cursors, bounded evidence, and idempotent delegation receipts.

Immediate implementation order: onboarding/thread-first creation, workspace-owned
provider authority with spend caps, resumable single-writer streams, inline
connection recovery, then governed file/terminal/data tools.

## Coding-agent network benchmark, November 28, 2026

`reason-machines/reason-network` and outbound execution-host implementations reinforce
the same boundary from the execution side:

| Pattern | Shiba migration consequence |
|---|---|
| Reason Network keeps a team directory of live coding sessions with person, machine, agent kind, repo, branch, busy/idle state, and current activity. | Employee presence must be runtime/workspace metadata, not a repository run. Collaboration should address employees and live conversations rather than broadcast to anonymous coding sessions. |
| Reason Network binds stable session names to conversation identity, preserves offline names and queued mail, uses idempotency keys, and reports queued/accepted/handed-off/replied receipts. | Shiba delegation needs durable conversation identity, exactly-once handoff semantics, idempotency keys, and inspectable delivery receipts before agents can safely coordinate other agents. |
| Reason Network separates human approval popups from ordinary agent messages. | Approval must remain a first-class execution-boundary object; it cannot become prompt text or a chat message another agent can imitate. |
| A production agent host is outbound-only, signs host requests, persists command outcomes, stream cursors, and unacknowledged events in SQLite, and scopes local file/terminal/browser tools to approved roots. | Shiba local execution providers should use outbound enrollment, signed control-plane requests, SQLite-backed restart-safe cursors, and explicit workspace/root grants. Credentials remain outside the execution environment. |
| Coding adapters such as Claude Code and Codex should remain removable host adapters rather than employee identity. | This confirms the Shiba direction: OpenCode/Claude/Codex are optional execution providers behind the runtime contract. |

These benchmarks do not replace Shiba's Cloudflare trust boundary. They add
two concrete requirements to the remaining migration: resumable/cursor-based
execution transport and receipted, idempotent employee-to-employee delegation.

Reason's private-preview API adds a useful access rule for the workspace-files
and Work execution phases: preview metadata is listed only inside the exact
owned execution context for the calling identity, the list endpoint never mints
viewer credentials or restarts execution, and read/use permissions are separate
(`jobs:read` plus `devices:use`). Shiba should follow that split rather than
treating a preview URL as a bearer capability: D1 should store execution-scoped
preview metadata, the viewer route should check the current actor/workspace on
every access, and any shareable preview should be a separate explicit grant with
expiry and revocation. This is also consistent with outbound machine
execution models: the execution host is outbound-only, while control-plane
authorization decides who may inspect its live outputs.

## Target ownership

Use one ownership rule for the target architecture:

- D1 owns shared, queryable domain records: employee profiles and versions,
  workspace membership, approvals, audits, files metadata, shared knowledge,
  tool grants, schedules, and execution history indexes.
- The `EmployeeRuntime` Durable Object owns live per-employee coordination:
  active conversations, checkpoints, cancellation, retries, working memory,
  in-flight execution state, and recovery leases.
- R2 owns object bytes for documents, generated artifacts, attachments, and
  private employee files.
- Vectorize may own optional semantic recall after tenant and employee
  permissions are enforced. FTS5 in SQLite owns exact search.
- Queues, alarms, and Workflows own asynchronous delivery and retry control.
  They never create authority by themselves.
- Sandbox harnesses are execution providers. They are not employee identity,
  memory, or chat infrastructure.

```mermaid
flowchart LR
  actor[Authenticated user or API key] --> worker[Cloudflare Worker adapter]
  worker --> authority[D1 employee profile, access, approvals, audit]
  worker --> runtime[EmployeeRuntime Durable Object]
  runtime --> sqlite[(DO SQLite<br/>messages, pinned profiles,<br/>memories + FTS5, checkpoints)]
  runtime --> model[Workers AI direct inference<br/>Chat mode, no sandbox]
  runtime --> memory[Employee, thread, and shared memory scopes]
  runtime --> cancel[Cancellation, recovery,<br/>execution checkpoints]
  worker --> tools[Employee tool policy<br/>scoped credentials]
  worker --> approval[Human approval gate]
  approval --> coding[Optional coding provider<br/>OpenCode, Claude Code, Codex]
  coding --> sandbox[Isolated sandbox container]
  sandbox --> evidence[Diffs, artifacts, PR evidence]
  worker --> storage[R2 document and artifact bytes]
  worker --> vector[Vectorize optional semantic recall]
  runtime -. future provider contract .-> tools
  runtime -. approved execution only .-> coding
```

The solid path is the current trust boundary: the Worker authenticates and
scopes the actor, the employee object coordinates live state, and sandbox work
remains approval-gated. The dotted paths are the migration target: the runtime
chooses providers without transferring employee identity or memory ownership to
those providers.

## Migration phases

### Phase 0. Runtime foundation

Implemented in this branch:

- Add the `EmployeeRuntime` Durable Object binding and migration tag.
- Add shared wire contracts for employee runtime chat, memory, state, and
  cancellation.
- Store conversation messages, pinned profile envelopes, execution checkpoints,
  and employee-private working memory in the object's SQLite storage.
- Add FTS5 memory search with employee/thread separation. Memory create,
  update, and delete are server-mediated: employee-scope mutation requires
  manage authority, while thread memory mutation is bound to the caller's
  actor-scoped conversation.
- Add an authenticated `/api/custom-agents/:id/runtime/*` adapter. The Worker
  loads the employee profile from D1 and forwards a server-owned frozen
  envelope. The caller cannot invent identity, instructions, version, harness,
  repository, or model authority.
- Add direct chat inference through the AI SDK. Personal chat uses Workers AI.
  Team chat uses only the company's own key (`company-chat-model.ts`).
  Verification standin calls no model. Rules for a team:
  - `admitTeamTurn` runs before the message is saved. It checks the kill switch
    and the key, then counts one reply toward the daily limit. Chat, stream, a
    delegated employee and a recovery replay each count once. A refused message
    is not saved. Summaries and memory reviews do not count.
  - Without a key the turn ends with `no_key`, and at the limit with
    `daily_limit`. It never uses Workers AI or a member's own key.
  - Only a signed-in member with chat access can start a reply. API keys are
    refused on every address.
  - Before each model step the runtime reads the membership again. A turn of a
    removed member stops and keeps its text. A resumed stream checks every ten
    seconds.
  - The `queue_run` tool is never offered, because a team's sandbox run needs an
    approved room task.
  - Built-in, connected-app and MCP tools work only for the one person enrolled
    for this employee version. For another member they are absent. Each call uses
    that person's own notes, files and tasks. A custom API uses the workspace's
    stored credential, and every member with chat access can ask for it: Auto runs
    at once, and Ask needs that member's own approval.
- A tool at Ask ends the turn with a pending approval. `RuntimeApprovals.tsx`
  shows it in the chat, with the workspace header. The approvals address alone
  decides who sees and answers it. The next turn of the same person in the same
  conversation takes over the open approvals (`takeOverEmployeeActionApprovals`),
  and its prompt names each approved call. Payload, version, expiry and single use
  do not change.
- Namespace conversations by the authenticated actor at the Worker boundary so
  shared employees do not expose private threads. Cancellation is bound to the
  scoped conversation and recovery requires manage authority.
- Add cancellation plus checkpointed interrupted-execution recovery. Manager-initiated, optionally thread-scoped recovery replays the exact pinned user message when no full assistant response was persisted, replaces a partial one, completes already-persisted executions without duplicating them, and leaves a refused team replay interrupted for a later try.
- Add an explicit `inferenceOnly` chat lane for request/response API facades. The lane carries no tool actor or delegation authority, exposes an empty model tool set at the EmployeeRuntime boundary, is persisted for interruption recovery, and still permits only runtime-owned transcript/checkpoint state. Implemented first consumer: the versioned OpenAI-compatible chat facade.
- Add SSE streaming for runtime chat and a details-panel runtime chat surface
  that streams answers, stops generation, and lets authorized managers recover
  interrupted work for the selected thread without creating a sandbox. Runtime
  state explicitly marks interrupted or abandoned running executions as
  recoverable so restarts do not hide the recovery action.

This slice proves the boundary only. It does not complete resumable streaming,
tools, scheduling, workspace files, provider switching,
or the full employee memory migration.

### Phase 1. Decouple employee identity from coding providers

Implemented in this branch: `harness` is optional in saved employee profiles, onboarding no longer injects OpenCode, and the composer omits harness authority when an employee has no explicit coding provider.

Remaining:

- Make `codingModel`, `defaultRepoUrl`, and `sandboxProvider` clearly grouped
  optional execution-provider preferences rather than peer identity fields.
- Add provider-independent model configuration for direct inference.
- Keep existing saved profiles valid by treating their harness fields as a
  migration-backfilled `coding` provider preference.
- Update employee creation so non-technical users can create a conversational
  employee without selecting a repository, sandbox, or coding harness.
- Add migration tests for old profiles, archived profiles, version pinning,
  and cross-org isolation.

### Phase 2. Move chat onto the employee runtime

- Move the main employee conversation surface from the legacy orchestrator to
  the runtime. Implemented first lane: thread-backed personal conversations
  for employees render the runtime SSE surface in the main chat panel when the
  thread has no legacy orchestrator messages. Existing legacy threads stay on
  the compatibility lane so profile edits do not hide their history. A team
  member chats in the **Chat** section of the employee page
  (`EmployeeChatSection.tsx`), with one private conversation for each employee.
  Work mode, team rooms, and default threads remain on the compatibility orchestrator until
  their migration lanes are verified.
- **Turn into task** in a personal runtime thread opens the approval-gated
  Work composer with the current draft. **Back to chat** returns to the same
  thread with the draft intact; neither action starts a run.
- Make streams resumable after disconnects through the Agents SDK chat patterns
  or an equivalent checkpointed transport. Implemented first slice: streamed
  events now carry durable sequence IDs in EmployeeRuntime SQLite, network
  disconnects do not abort inference, and clients can replay/resume through
  `/runtime/chat/stream/resume`, and the runtime chat surface automatically
  reattaches to a live nonrecoverable execution after reload. Shared-thread
  writer arbitration remains.
- Keep every turn safe. Implemented rules in `employee-runtime-do.ts`:
  - One conversation runs one live turn. A second send gets 409, and nothing is saved for it.
  - A turn that still runs after 14 minutes is stopped as failed, so a stuck provider cannot hold a chat.
  - Every turn ends in `settleTurn`: save the text, close the execution, send the final event, free the chat.
  - A turn that fails, is cancelled or reaches the token limit keeps its text. `cut_off` is a failed execution. The buffered route still answers 200 with that text and the code.
  - `employee-runtime-errors.ts` maps provider errors to a code and a sentence. Raw provider text is never stored, sent or logged.
  - On start, executions that a restart killed become `interrupted` with their partial text. Recovery replaces that text.
  - A prompt holds at most 40 messages and 120,000 characters of history. The oldest messages leave first, and the first one left is from the person.
  - The final event repeats the answer only while it fits. The deltas always carry the whole text.
  - The turn guard never changes the system prompt or the tool list. It adds a message, and at five minutes it sets `toolChoice: "none"`.
- Share employee identity, memory, and conversation context across Chat and
  Work modes.
- Add cancellation of live streams, checkpoint replay after eviction, retry
  budgets, and interruption recovery tests.
- Keep the legacy orchestrator as the compatibility lane until dashboard and
  channel callers migrate. Remove it only after callers move.

### Phase 3. Make execution providers pluggable

- Define one execution-provider contract: prepare, approve, execute, stream,
  cancel, checkpoint, recover, and emit evidence.
- Implement direct inference as the default provider.
- Implement app/tool execution as a provider using existing employee tool
  policy.
- Implement sandbox coding as a provider around the existing approval and
  `OpenCodeAgent` lane. Preserve approval-before-sandbox and credential
  isolation exactly.
- Add provider-switching tests that prove identity, memory, and execution
  history survive a switch.

### Phase 4. Consolidate memory and knowledge

- Separate employee-private, thread-specific, and shared company knowledge in
  the schema and retrieval APIs.
- Migrate existing Memory DO facts and owner memory before changing Vectorize
  behavior.
- Add memory CRUD, review, consolidation, summaries, reusable skills, and
  essential-memory context selection. Implemented first slice: the runtime now
  maintains bounded per-conversation working summaries after batches of older
  messages, includes them as untrusted context while retaining recent messages,
  clears them with the owning conversation, and reviews each consolidated
  summary for at most three deduplicated, secret-shaped-memory-filtered,
  thread-scoped durable facts/preferences. Automatic memories carry provenance,
  are removed with the owning cleared conversation, and become manual when the
  user edits or essential-marks them; pruning evicts nonessential memories
  before essential ones. Reusable skills, cross-thread consolidation,
  employee-scope promotion, and Vectorize migration remain.
- Enforce tenant, workspace, employee, and thread permissions inside retrieval,
  not only in route handlers.
- Keep Vectorize optional and degrade to FTS5 when it is absent.

### Phase 5. Build repository-independent workspaces

- Use R2 for bytes and D1 for metadata. Implemented first retrieval slices: employees can use governed hybrid knowledge search across current files/notes after explicit workspace/actor/role grants, then read bounded textual excerpts only from exact file/note grants. Personal sources remain owner-only, inline reads are size-bounded, and binary or oversized content fails closed instead of entering model context.
- Support folders, notes, documents, generated artifacts, private employee
  files, and shared company knowledge.
- Treat repositories as linked resources only when a task needs one.
- Add permission and lifecycle tests for private files, shared files, generated
  artifacts, and deleted employees.

### Phase 6. Unify tools and approvals

Implemented first runtime slice: `EmployeeRuntime` now constructs the existing
employee tool catalog for both buffered and streaming inference. The Worker
adapter, not the client, resolves the raw tool actor; the runtime stores that
actor in checkpoint metadata so interrupted turns recover with the same
authority. Model-selected catalog calls re-check D1 membership, grants,
resources, policies, audit records, and exact-payload approvals before
execution. Owner-reviewed external MCP actions use the runtime execution ID as
their durable invocation context. Streaming surfaces bounded, redacted,
inspectable tool activity in the runtime chat UI.

Implemented second slice: `knowledge_search` is now part of the governed employee tool catalog. The policy UI grants it through the exact `workspace` sentinel without letting callers choose arbitrary resource identifiers, Ask-mode approvals freeze the same query payload and grant resource, and retrieval continues to enforce per-source personal/workspace visibility inside knowledge search.

Implemented third slice: `knowledge_read` follows a search hit for one exact file/note grant. It returns only bounded textual excerpts with source identity, version, digest, and truncation metadata; personal/workspace access is rechecked inside the read, oversized or binary content is rejected, and strict input validation prevents payload smuggling.

Still required before the phase is complete:

- Build one tool registry across native tools, MCP servers, browser automation,
  terminal execution, external APIs, connected apps, and employee delegation.
- Attach per-employee permissions, credential scopes, audit records, and
  approval requirements to the registry entry.
- Enforce approval at the execution boundary after model selection, never as a
  prompt instruction.
- Add audit tests for denied tools, unapproved side effects, expired approval,
  cross-tenant credentials, and recursive delegation.

### Phase 7. Add employee scheduling and collaboration

Implemented first guarded runtime slice: recurring employee routines are
persistent Agents SDK interval schedules owned by the employee runtime. They
are scoped to the actor-private conversation, execute inference-only turns
without tool actor authority, deduplicate equivalent schedules, cap active
routines per employee, enforce a five-minute minimum interval, cancel with
conversation clearing or employee archival, and refuse creation and execution
in a team workspace. Workspace creation requires manage
authority, while deletion remains scoped to the owning actor conversation. The
employee details panel exposes conversation-scoped routine inspection, creation,
and cancellation controls; workspace managers remain the only workspace actors
allowed to create schedules.

Implemented first inference-only delegation slice: runtime turns expose
`list_agents` with access-filtered roster metadata and server-derived live
runtime status, plus `delegate_agent` for server-selected employee delegation by
description. Delegation passes only the explicit task/context into a hash-keyed
child conversation, pins the child employee version, persists lineage and child
execution IDs in runtime SQLite, caps trees at six hops, rejects cycles, and
intersects the child tool capability, exact resource, and Ask/Auto/Off
level ceilings with the parent's currently resolved authority so permissions can
only narrow. Concurrent child delegations from one parent execution are refused. Blocked or unavailable children return bounded
Status/Result/Evidence/Unblock lines. An empty primary inference turn is retried
once on the configured review model or Workers AI backup before the existing
fallback is used; the backup turn is toolless so it cannot duplicate an
effect the primary turn already attempted. This is not repository, sandbox, room-handoff, external
publication, or personal-memory sharing authority. Parent abort signals are propagated to the child
fetch, but durable cancellation/receipt fencing for an already admitted child tree
remains a required follow-up before this can satisfy the full collaboration
cancellation contract.

Still required before the phase is complete:

- Move the personal interval routines above to the D1 schedules that team
  routines use (`team-routines.ts`, [durable-objects.md](durable-objects.md)).
- Use Queues/Workflows for retryable execution where exact-once side effects
  require stronger orchestration.
- Add event-triggered routines, durable cross-runtime delegation receipts,
  spend budgets, and notification policy.
- Test duplicate event delivery, recursive delegation recovery, interrupted
  execution, and schedule recovery.

### Phase 8. Finish the employee-centric frontend

- Put profile, chat, work, activity, memory, skills, tools, files, schedules,
  approvals, and history under one employee surface.
- Make custom employee creation prompt-driven and hide coding-provider choices
  unless the user asks for repository execution.
- Add dashboard integration tests for creation, chat, memory, provider choice,
  approvals, interruption recovery, and employee isolation.

## Verification rule

A phase is complete only when its migration is deployed behind a compatible
contract and its tests verify real behavior. Typecheck alone does not count.
For execution work, verification must prove that no sandbox starts before the
required approval and that credentials never enter a container.
