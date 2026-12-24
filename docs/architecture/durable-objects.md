# State ownership

Durable Objects coordinate live state. They are not the only state in Shiba.
D1 owns durable shared domain records, R2 owns private object bytes, KV owns
small lookup state, Vectorize owns embeddings, and Queues and Workflows carry
asynchronous control. Put each fact in the store that owns its consistency and
query pattern.

## Coordination state

Current Durable Object bindings in `apps/backend/wrangler.jsonc`:

| Durable Object | Coordinates |
|---|---|
| **Work Orchestrator** (`WorkOrchestrator`) | Shared-room conversation, employee/run orchestration, approval queue, retained run lineage, delegation, and event-spine state for room and repository execution. |
| **Run Execution Agent** (`OpenCodeAgent` in current code and binding) | Sandbox-side execution child session, structured input envelope, progress, and result envelope. |
| `Sandbox` | Container lifecycle for one sandbox run. |
| `Automations` | Automation definitions and scheduled trigger coordination. While `SHIBA_SCOPED_DO` is off, all workspaces share one object. Its routine names then appear in the Library and check-ins of the `self-hosted` workspace only. |
| `Mailbox` | Serialized user-facing control mailbox and delivery state. |
| `EmailDirectory` | Global atomic routing index for explicitly enabled per-employee inbound email addresses. It stores only enabled claims; the custom-agent D1 configuration remains the behavior source of truth. It is intentionally separate from the legacy `Mailbox.__directory__` mailbox registry, which still owns registered mailbox rows. |
| `Memory` | Conversation/user memory coordination and gated recall. |
| `Waitlist` | Waitlist signup and access state. |
| `ModelConfig` | Per-user provider/model/runtime configuration. |
| `LocalDispatch` | Durable mailbox for paired-machine and outbound agent-host work, including device enrollment state, owner-scoped host approval/revocation, command leases, acknowledgements, cancellation, and completion. |
| `ChatGptAuth` | ChatGPT subscription authentication state. |
| `UserProviderOAuth` | User provider OAuth state. |
| `Spaces` | Shared workspace/space presence and coordination. |
| `ConversationRoom` | Room-scoped chat/session state, including socket-owned human realtime presence and, behind `SHIBA_AGENT_PRESENCE_V2`, read-only server-derived agent working/waiting-on-approval/idle presence. |
| `WorkspaceEvents` | Workspace event distribution and realtime coordination. |
| **Employee Runtime** (`EmployeeRuntime` in current code and binding) | Per-employee live actor-private conversation coordination, execution checkpoints, durable stream cursors, cancellation, recovery, routines, private working memory, memory-review state, the memory undo journal, one-way thread-to-employee memory promotion whose cap accounting protects the private source, deterministic inspectable memory-file projections, durable pre-dispatch delegation cancellation fences, and exact cancellation/failure receipts. The Markdown/JSONL projections are read-only views; DO SQLite remains the mutable owner. |
| `DiscordGateway` | Discord gateway connection state. |
| `BrowserSession` | Browser control/session state. |
| `ComputerSession` where configured | Dedicated computer allocation, evidence, control, and release. |

The MCP gateway is stateless. `createMcpHandler` runs per request and uses the
same control-plane services as other ingress surfaces.

## Shared domain state

D1 is the system of record for durable, queryable workspace facts. The migration
history includes workspace membership and invitations, collaboration and chat,
files and notes, knowledge indexes, employee profiles and access grants, employee
tool levels, workspace integrations, Slack installation and delivery state, team
model sessions, governance/audit exports, webhooks, founder jobs, shared
computers, connectors, external MCP configuration, coordination, billing, and
other relational domain tables. The lane 1 employee goal tables are also D1
shared domain state: immutable plan versions, CAS revisions, lineage and existing
work links are queryable by authorized workspace members. They are planning and
visibility records only; approval and execution authority still belong to the
existing approval/orchestration paths and are never inferred from a goal row.

Use D1 when several requests or workspace members must query the same durable
fact. Do not mirror a complete D1 record into a Durable Object only because a
live session uses it. Load the record, pin the version or authority snapshot in
the run envelope, and write results back through the owning control-plane path.

## Pending-approvals candidate index (shadow)

`GET /api/approvals` fans out to the caller's user DO, every registered web
session DO, and `default`. Approval records stay authoritative on the DO that
holds them. `SHIBA_APPROVAL_INDEX` (`off` | `shadow` | `on`, default `off`)
enables a payload-free candidate index beside that fan-out. In this change `on`
is treated exactly like `shadow`: **nothing serves `/api/approvals` from the
index.** Serving is a later, separate change.

- **Store.** Separate SQLite tables in the owner DO (`shiba_approval_index*`),
  never `OrchestratorState`, so nothing is broadcast. Rows hold only
  `(sessionId, approvalId, status, createdAt, decidedAt, expiresAt)`: every
  pending row plus each session's newest decided tail.
- **Write path.** Only session DOs (`web:<owner>:<uuid>`) mark changes. After a
  committed `setState`, a digest over the indexed fields decides whether
  anything changed. On change the DO bumps a durable `seq` and dirty mark in its
  kv in the same synchronous tick, starts a single-flight flush, and arms a
  deduplicated SDK `schedule()` retry (the SDK owns the one DO alarm, so
  existing schedules are not displaced). A durable dirty mark is re-armed on wake.
  With the flag `off` the hook does nothing: no marks, schedules or flushes.
- **Owner route.** `POST /internal/approval-index` on the owner DO. The owner is
  the receiving DO's own name, never request input. The session must be in the
  owner's registry with a valid record and no tombstone, and `seq` must be newer
  than the stored one, so a late flush cannot overwrite a newer one. Rows are
  removed when a session is deleted, tombstoned or pruned from the registry.
- **Shadow read.** After the fan-out response is built, a best-effort pass
  (`ctx.waitUntil` where available) reads the owner index, probes the direct DOs
  plus only the candidate sessions in parallel, compares ids with the fan-out
  result and logs `approval_index_shadow`: pending/decided counts for both
  paths, missing/extra approval ids, probe counts and latency per path.
  Failures are caught and can never change the response. Team scope keeps its
  single probe and is not indexed.
- **Reconcile.** The owner DO grants a full-scan claim at most every five
  minutes. The scan probes every registered session, diffs it against its rows,
  repairs differences with a compare-and-set write (skipped if a flush landed
  first) and logs `approval_index_mismatch` (or `approval_index_reconcile` when
  clean) with counts and approval ids.
- **Consistency model.** The index is bounded-stale with repair, not linearizable.
  A lagging flush can hide a new card or show a decided one for a moment; the
  DO's own record is what any later reader would still fetch, and a missed row
  never starts a sandbox. Decide, resolve, input-hash binding,
  `DASHBOARD_APPROVERS` and web-session ownership checks do not use the index.
  An execution stamp changes no indexed field and so does not re-flush.
- **Logs.** Index lines carry counts and approval ids only. The owner appears as
  a short hash; the ambient thread id (a DO name) is replaced.

## Routines of a team's AI employee

D1 owns these routines (`team_routines`, `team_routine_runs`), and the employee's own object does the work.
The five-minute scheduler job `team-routines.tick` takes each due routine once: one D1 transaction adds the run
and moves the next start. It then posts the run to the `routine` surface of the employee, beside Slack and group
chats (`employee-surface-inbox.ts`). That surface drops a copy, answers in the background and settles after a
restart. A run that did not reach its employee is sent again at the next tick, for two hours. An employee does its
routines one after the other, so Slack and group chats keep their places. A routine has one open run at a time: a
start that comes due meanwhile waits for the next tick. So an employee has at most five open runs, and each one
starts before the two hours end. The result stays in the run, and the employee's own storage erases its copy. A
routine keeps its 30 newest runs. When an employee is deleted, its routines go first.

The personal workspace still uses the older interval schedules inside `EmployeeRuntime`.

## Artifact, recall, and lookup state

| Store | Owns |
|---|---|
| R2 | Private artifact bytes, output archives, attachments, and generated files. Paths and metadata may be indexed in D1, but object bytes stay private in R2. |
| KV | Small token/config lookups where eventual consistency is acceptable. |
| Vectorize | Embedding vectors for recall. Retrieval must respect workspace, employee, source, and revocation policy. |
| Queues | Retryable job envelopes. A queue message is not authority by itself. |
| Workflows | Long-running orchestration and retry control. Workflow state is execution control, not domain truth. |

## Ownership rules

1. **Durable Objects serialize live coordination.** Use them for conversations,
   runs, sessions, dispatch, and realtime state that need strong serialization.
2. **D1 owns shared durable records.** Use relational state when workspace
   members, audits, dashboards, and integrations must query the same facts.
3. **R2 owns bytes.** Never place large artifacts or attachments in D1 or DO
   storage.
4. **Authority travels in explicit envelopes.** A run must carry approved scope,
   employee/profile version, resource bindings, expiry, and lineage. Do not infer
   authority from storage location.
5. **Events explain transitions.** Durable domain rows show current state. The
   event spine and receipts explain how the state changed.
6. **Deleting is ownership too.** Lane cleanup, container release, browser or
   computer session release, and artifact retention need explicit owners.

## Adding a stateful service

When you add a stateful service, update all of these in the same change:

- the Durable Object binding and migration tag in `apps/backend/wrangler.jsonc`;
- the matching binding in `alchemy.run.ts`;
- D1 migration and ownership code when the service has durable shared records;
- boundary types in `packages/shared` when another app or lane consumes it;
- this state map;
- the owning layer in `docs/architecture/structure.md`.

Do not add a second orchestration abstraction because one lane needs a new step.
Extend the owning run/event spine unless the new service has a separate live
consistency boundary.
