# Shiba architecture

## How agents should use this file

1. Start here for the current system shape, role names, and load-bearing rules.
2. Open the nearest `AGENTS.md` for the directory being edited.
3. Open only the topic note whose trigger matches the task in [Topic index](#topic-index).
4. Treat dated plans, audits, and verification records as evidence for a named question, not as current architecture.

The architecture is a living index. Keep this file short; put mechanism detail in the owning topic note and update that note in the same commit as the behavior change.

## Current shape

Shiba is a self-hosted, Cloudflare-native workspace for AI employees. People and employees share workspace context; employees turn goals into approved plans and tasks; approved work runs through scoped execution lanes; every result returns as reviewable evidence, files, receipts, or a clear blocked/failed state. Publication is a separate human decision, never implied by task execution.

The product target is [AI employees in a shared workspace](docs/product/ai-employees.md). Repository work is one execution lane beside artifact workspaces, employee app actions, local machines, browser/computer-assisted work, research, marketing, operations, automations, and channel-based collaboration.

## Load-bearing rules

- No sandbox, execution lane, or external effect starts before its required human approval.
- Credentials never enter containers. Provider tokens stay in the Worker or the operator-owned execution lane that owns them.
- Authority is scoped to the approved target; a repository token is not a general GitHub credential.
- Publication, posting, sending, or deployment requires its own exact approval when the product contract says it does.
- External channel synchronization creates collaboration content only. It does not inherit agent, coworker, approval, sandbox, or publication authority.
- Browser contracts expose state, metadata, digests, errors, and platform identifiers, never bearer tokens, ciphertext, key material, OAuth verifiers, or channel client secrets.

## Role map

Use product-role names in architecture and implementation names only where the current binding matters.

| Architecture role | Current implementation | Meaning |
| --- | --- | --- |
| **Employee Runtime** | `EmployeeRuntime` Durable Object | Provider-independent per-employee boundary for actor-private conversation state, working memory, routines, cancellation, recovery, resumable streams, lightweight inference/tool turns, and bounded inference-only employee delegation. It never edits a repository or directly performs external effects. |
| **Goal/Plan Ledger** | D1 tables behind `/api/employee-goals` | Workspace-scoped planning and visibility records: owner, lead employee pinned to an immutable profile version, materials, deliverable contract, success criteria, limits, immutable plan versions, lineage links, and computed readiness. A personal artifact-workspace or exact-input repository goal may request execution through the existing run intake; that request only mints the normal frozen human approval and records approval/run lineage. The ledger itself never starts work or grants authority. |
| **Work Orchestrator** | `WorkOrchestrator` Durable Object | Shared-room and run spine for every employee, not only coding: planning, approval queue, run lineage, delegation, and events. It coordinates room and run work while `EmployeeRuntime` owns employee identity, conversation, memory, recovery, and lightweight execution state. |
| **Run Execution Agent** | `OpenCodeAgent` Durable Object | Optional sandbox-side execution child. Despite the historical implementation name, it coordinates the selected harness/runtime and makes no model product decisions of its own. |
| **Harness** | `opencode`, `claude-code`, `codex`, ACP lanes, etc. | A pluggable coding CLI/transport inside the repository execution lane, not the center of the product and not required for ordinary employee chat. |
| **Local Machine Host** | `scripts/shiba-local-daemon.ts` plus `LocalDispatch` | Outbound-only execution host for operator-approved local machines. It authenticates machine enrollment with an Ed25519 device key and short-lived signed credentials; it is an execution lane, not an approval authority. An optional Docker executor can confine non-personal API-key harness commands without changing the approval or mailbox control plane. |

`OpenCodeAgent` is a historical implementation name (see
[Why a run needs `OpenCodeAgent`](#why-a-run-needs-opencodeagent)). Product
architecture uses the role names above. See
[Renaming a Durable Object class](docs/DEPLOY.md#renaming-a-durable-object-class)
before renaming any binding.

The work orchestrator now exposes its run/approval control slice through
`agents/orchestrator-operations.ts`. Each operation declares its authority
`level`, state-changing `effect`, allowed `callers`, and hard `ceiling`; the
same definition drives the authenticated HTTP route and the MCP/tool exposure.
The first migrated slice covers queue/list/read/cancel/archive/clear runs and
list/read/resolve approvals. Single-approval reads use the same principal scope
and retention as the list without returning other records. The dashboard
approval fan-out and Needs You feed still enumerate pending work; schedule
reconciliation reads one retained approval snapshot for all known occurrences.
Run listing is hard-capped for interactive readers;
usage, billing, activity, and v1 aggregate readers use explicit offset pages so
a capped first page is never treated as complete. UI/operator callers preserve
the existing archive-without-cancel lifecycle, while agent/MCP principals may
archive only terminal runs they own. MCP cancel/archive calls return only a
mutation acknowledgement; run detail still requires `runs:read`. Queue
idempotency keys use an exact encoded scoped receipt namespace separate from
legacy `queue:` keys; a legacy receipt replays only when the frozen approval
proves the same queueing owner. Approval resolution remains UI-only because deciding an
approval is a human act; there is still no MCP approve tool. MCP `queue_run` and
run approval listings expose only the credential-free `/links/approvals/<id>`
dashboard link for that human act. The server-mode collaboration read surface
(`mcp-serve.ts`) is registered on the same `/mcp` gateway, uses the `rooms:read`
scope, resolves static tokens to their exact principal and OAuth clients to the
consenting owner, and then reuses room membership, workspace, and Slack-audience
checks; it does not create a deployment-wide room reader. The rest of the
orchestrator is not yet behind the layer and must migrate in behavior-sized
slices rather than file moves.

`GET /api/operational-inbox` is a read-only aggregation facade over the scoped
approval queue, automation occurrence state, room delegation rows, orchestrator
run registries, and durable leaked-container records. It returns link-out
triage items only; approvals, retries, cancellation, room execution, and
sandbox teardown remain mutations owned by their existing surfaces. Run links
carry the owning dashboard session where one exists. Source-read failures set
`incomplete`/`incompleteSources`, and the protective orchestrator, room, or
item caps set `truncated`, so partial coverage is never represented as an
unqualified all-clear.

Proactive check-ins (`SHIBA_CHECKINS`, `notifications/checkins*.ts`) are a
read-only digest over the same sources: the `checkins.tick` scheduled job finds
members whose chosen slot is due in their own time zone, claims the slot in
`checkin_deliveries` (one send per slot), reads approvals they can decide, runs,
tasks, today's schedules and owner/admin credit state, builds text without a
model call, and delivers through `workspace_notifications` plus the existing
notification outbox. Empty digests send nothing; nothing approves or starts work.

## Architectural spine

```text
people and channels
  → authenticated ingress and workspace context
  → EmployeeRuntime: employee identity, actor-private conversation,
    memory, routines, cancellation, recovery, and resumable live state
  → goal/plan/task with exact scope
  → human approval
  → run orchestration and event spine
    (WorkOrchestrator coordinates room and run work)
  → execution lane
  → deliverables, provenance, verification, receipts
  → human review
  → separately approved publication or follow-up
```

## Cloudflare platform map

Shiba is one Cloudflare Worker (`shiba-ai-coworker`) plus one container
application. Every binding below is declared in `apps/backend/wrangler.jsonc`,
the one source for every stage.

```text
                 app.tryshiba.dev  (Cloudflare Access on the dashboard;
                        │           machine callers bypass and authenticate in the Worker)
                        ▼
┌──────────────── Worker: apps/backend/src/index.ts ────────────────┐
│ fetch     dashboard, /api, /agents/*, /mcp, channel webhooks      │
│ queue     shiba-ingest · shiba-webhooks · shiba-email · shiba-jobs│
│ scheduled */5 cron: runScheduledJobs                              │
│ email     inbound employee mail → EmailDirectory → Mailbox        │
└───────┬───────────────────────┬───────────────────────┬───────────┘
        ▼                       ▼                       ▼
  Durable Objects          Shared stores          Async + compute
  (live state,             D1 · R2 · KV ·         Queues + DLQs · Workflows ·
   one SQLite each)        Vectorize              Workers AI · Browser ·
        │                                         Worker Loaders · Send Email
        ▼  only after human approval
  OpenCodeAgent sub-agent ──► Sandbox DO ──► container (harness runs here;
                                              credentials stay in the Worker)
```

### Worker entry points

| Handler | Carries |
| --- | --- |
| `fetch` | Dashboard assets, REST `/api/*`, agent WebSockets under `/agents/work-orchestrator/`, the stateless `/mcp` gateway, and signed channel webhooks (Slack, Teams, Discord, Telegram, GitHub, Linear, Sentry, Stripe). |
| `queue` | Four queues, each with a dead-letter queue and a retry cap. `shiba-jobs` is consumed by `consumeScheduledJobs`; ingest, webhooks and email go through `dispatchQueueBatch`. |
| `scheduled` | One `*/5 * * * *` cron (off on PR previews) that runs `runScheduledJobs`. |
| `email` | Inbound mail for employees with an enabled address, routed by `EmailDirectory`. |

### Durable Objects: who owns live state

Each object owns its own SQLite; nothing else writes to it. Full table:
[State ownership](docs/architecture/durable-objects.md).

| Group | Objects | Keyed by |
| --- | --- | --- |
| Employee | `EmployeeRuntime`, `Memory`, `ModelConfig` | Employee or user |
| Work | `WorkOrchestrator` (runs, approvals, rooms), `OpenCodeAgent` (one per run, a sub-agent stored inside `WorkOrchestrator`), `Automations` | Owner or room, then run |
| Execution | `Sandbox` (container lifecycle), `LocalDispatch` (paired machines), `BrowserSession` | Run, device, or session |
| Collaboration | `ConversationRoom`, `WorkspaceEvents`, `Spaces` | Room or workspace |
| Channels and mail | `Mailbox`, `EmailDirectory`, `DiscordGateway` | Mailbox, global index, gateway |
| Auth and onboarding | `ChatGptAuth`, `UserProviderOAuth`, `Waitlist` | User |

### Shared stores

| Binding | Store | Owns |
| --- | --- | --- |
| `AGENT_AUDIT` | D1 `shiba-audit` | Durable, queryable workspace records: membership, goals and plans, collaboration, integrations, audit. Schema changes only through `apps/backend/migrations/`. |
| `ATTACHMENTS`, `ARTIFACTS`, `FILES` | R2 | Private bytes: email attachments over 256 KB, run artifacts, workspace files. |
| `AGENT_TOKENS` | KV | Agent bearer-token records keyed by token hash. |
| `MEMORY_VECTORS` | Vectorize `shiba-memory` | Agent memory embeddings (768-dim, cosine), filtered by employee. |
| `CONTEXT_VECTORS` | Vectorize `shiba-context` | Embeddings of file and note chunks (`kind: knowledge`) and company brain claims (`kind: brain`), filtered by workspace and kind. Written only through `platform/context-vectors.ts`. |

### Async work and compute

| Binding | Used for |
| --- | --- |
| Queues (`INGEST_QUEUE`, `WEBHOOK_QUEUE`, `EMAIL_QUEUE`, `JOBS_QUEUE`) | Retryable work off the request path; failures land in the matching `-dlq` queue. |
| Workflows (`SLACK_IMPORT_WORKFLOW`, `SLACK_MEDIA_WORKFLOW`, `AUTOMATION_RUN_WORKFLOW`, `MEETING_SUMMARY_WORKFLOW`) | Long multi-step jobs that must survive restarts. |
| `AI`, `LOADER`, `BROWSER`, `SEND_EMAIL` | Workers AI inference, Code Mode isolates, headless Chromium, approval-gated outbound mail. |
| Rate limits (`MCP_`, `OAUTH_`, `AUTH_`, `UPLOAD_`, `TRIGGER_RATE_LIMIT`) | Per-IP limits checked before authentication on the matching routes. |
| `API_KEY_RATE_LIMIT` | Per-key limit on `/api/v1` requests with an API key, checked after the key itself (`v1-auth.ts`). Cloudflare counts each location on its own, so all these limits are approximate. |
| `CONNECTION_TEST_RATE_LIMIT` | Per-connection limit on authenticated live "Test connection" probes (`connection-test.ts`). App account probes match the selected connection ID and provider within the authenticated owner's accounts, including unavailable accounts. |
| `Sandbox` container | One container per approved run, sized by `INSTANCE_TYPE`. It never receives real credentials; the Worker egress proxy attaches them. |

### Why a run needs `OpenCodeAgent`

`WorkOrchestrator` decides *what* runs and holds the approval. It must stay
responsive for every room and every other run, so it does not drive a
long-running harness itself. For each approved run it creates one `OpenCodeAgent`
sub-agent (`subAgent(OpenCodeAgent, runId)`), which:

- owns that run's execution session, progress stream, and result envelope;
- talks to the `Sandbox` Durable Object, which owns the container;
- survives a Worker restart, so recovery can ask it what already happened
  instead of guessing (`inspectExecutionRecovery`);
- isolates a hung or crashed harness to one run.

The name is historical: it drives whichever harness the run selected (OpenCode,
Claude Code, Codex, ACP), not only OpenCode. Ordinary employee chat never
creates one.

### Deploy path

`scripts/deploy.ts` deploys every stage with Wrangler (ADR 0018). Hosted `live`
and dogfood use their committed configs. Self-host installs and `pr-<n>`
previews use a config that `scripts/stage-config.ts` builds from
`wrangler.jsonc`, after `scripts/provision.ts` creates the missing resources.
Read [docs/DEPLOY.md](docs/DEPLOY.md) before changing a
binding or a class name.

## Topic index

Open the row that matches the task. Do not preload the full set.

| Task or branch | Open | What it owns |
| --- | --- | --- |
| Repository layout, package boundaries, or domain ownership | [Repository structure](docs/architecture/structure.md) | One-paragraph system map, domain model, and layer breakdown |
| Deployment shape, app connections, bounded reads, or isolated computers | [Topology](docs/architecture/topology.md) | Employee platform topology and deployment boundaries |
| Durable Object state, SQLite ownership, or coordination state | [State ownership](docs/architecture/durable-objects.md) | Which object owns shared, coordination, and runtime state |
| Credentials, approval authority, scoped tokens, sync secrets, or auth boundaries | [Security and authority model](docs/architecture/security-model.md) | Credential lanes, approval boundaries, external-channel secret handling |
| Slack/Discord/Teams/Telegram lane invariants or channel synchronization acceptance | [Channel acceptance matrix](docs/architecture/channel-acceptance.md) | Cross-channel security invariants and sync-vs-execution separation |
| Goal, plan, approval, run, deliverable, or review lifecycle | [Employee work lifecycle](docs/architecture/request-lifecycle.md) | End-to-end employee work state transitions |
| Company brain: people, projects and customers built from workspace sources | [Company brain](docs/architecture/company-brain.md) | Extraction, review, freshness, search, read tools and access rules |
| Human-in-the-loop browser work | [Browser use](docs/architecture/browser.md) | Browser tools, sessions, and authority boundaries |
| Cloud computer, desktop, preview, or shared computer work | [Computer use](docs/architecture/computer-use.md) | Computer sessions, preview links, and control boundaries |
| Shiba Desktop quick panel, dictation, or screenshots | [Desktop shell actions](docs/architecture/desktop.md) | User-started shell actions, panel bridge, capture overlay, macOS permissions |
| Harness selection, provider transport, or coding CLI behavior | [Harnesses](docs/architecture/harnesses.md) | Harness catalog, transport, model, and runtime adapters |
| Replacing CLI harnesses with providers, the built-in harness, or account machines for subscriptions | [Provider runtime (design)](docs/architecture/provider-runtime.md) | Proposed provider interface, execution paths, and phases |
| Architecture migration, compatibility rule, or known gap | [Change rules and known gaps](docs/architecture/change-rules.md) | How architecture may change and what remains incomplete |
| Internal signing migration | [Internal signing migration](docs/architecture/internal-signing-migration.md) | Signing-key ownership and migration sequence |
| Employee Runtime migration | [Employee Runtime migration](docs/architecture/employee-runtime-migration.md) | Moving employee state and behavior into the runtime boundary |
| Credential broker behavior | [Credential broker](docs/architecture/credential-broker.md) | Brokered credential design and boundaries |
| Infra, auth, harness, and monorepo runtime detail | [Runtime architecture](docs/architecture/runtime.md) | Measured runtime companions outside this short index |
| Dashboard start, view code, chunk groups, session check cost, or setup status speed | [Dashboard loading](docs/architecture/dashboard-loading.md) | What the first screen loads and which server reads it waits for |
| Dashboard/UI structure | [UI architecture](docs/architecture/ui.md) | Frontend surfaces and UI ownership |
| Visual tokens or interface design | `design.md` | Machine-readable visual system |
| Current product contract | [AI employees product contract](docs/product/ai-employees.md) | Product roles, promises, and non-goals |
| Measured implementation snapshot or provenance | [As-built snapshot](docs/architecture/as-built.md) | Dated measured evidence, not the living design |

## Channel synchronization summary

Slack and Teams synchronization are workspace integration lanes, not agent execution lanes. Both use provider-authenticated ingress, durable raw-event storage before side effects, cursor-based backfill, deterministic platform message identity, linked-room mapping, exact outbound echo suppression, and revocation fences. Slack uses signed Events API deliveries; Teams uses Graph subscription lookup plus per-link random client state. Member reply-as-self is a separate delegated user grant, never the application or bot credential. Agent/system messages are not mirrored outward.
 Opt-in direct-message and mutation mirroring is application-fenced per consenting member in private rooms; attachments stay in bounded private storage, outbound mutations use durable idempotent operations, and sync health exposes backlog, pause, and remediation state without credential material.

Use [Channel acceptance matrix](docs/architecture/channel-acceptance.md) for behavior/invariant detail and [Security and authority model](docs/architecture/security-model.md) for credential ownership. Those notes are canonical; this section is only the routing summary.

## Living docs and dated records

Canonical companions: [product contract](docs/product/ai-employees.md), [public architecture guide](apps/web/src/content/docs/docs/architecture.md), [runtime architecture](docs/architecture/runtime.md), [UI architecture](docs/architecture/ui.md), and `design.md`.

Dated records: `docs/plans/plan.md`, `docs/plans/roadmap.md`, `docs/verification/verification.md`, `docs/verification/verification-plan.md`, `docs/verification/`, `docs/audits/`, `docs/operations/launch-checklist.md`, and `spec/GOAL.md`. Open them only when the task names their scope, acceptance evidence, or provenance; they do not override this living index.
