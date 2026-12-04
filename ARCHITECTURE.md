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
| **Goal/Plan Ledger** | D1 tables behind `/api/employee-goals` | Workspace-scoped planning and visibility records: owner, lead employee pinned to an immutable profile version, materials, deliverable contract, success criteria, limits, immutable plan versions, lineage links, and computed readiness. A personal artifact-workspace goal may request execution through the existing run intake; that request only mints the normal frozen human approval and records approval/run lineage. The ledger itself never starts work or grants authority. |
| **Room/Coding Orchestrator** | `CodingOrchestrator` Durable Object | Shared-room and repository-run spine: planning, approval queue, run lineage, delegation, and events. It coordinates room and repository work while `EmployeeRuntime` owns employee identity, conversation, memory, recovery, and lightweight execution state. |
| **Run Execution Agent** | `OpenCodeAgent` Durable Object | Optional sandbox-side execution child. Despite the historical implementation name, it coordinates the selected harness/runtime and makes no model product decisions of its own. |
| **Harness** | `opencode`, `claude-code`, `codex`, ACP lanes, etc. | A pluggable coding CLI/transport inside the repository execution lane, not the center of the product and not required for ordinary employee chat. |
| **Local Machine Host** | `scripts/shiba-local-daemon.mjs` plus `LocalDispatch` | Outbound-only execution host for operator-approved local machines. It authenticates machine enrollment with an Ed25519 device key and short-lived signed credentials; it is an execution lane, not an approval authority. An optional Docker executor can confine non-personal API-key harness commands without changing the approval or mailbox control plane. |

`CodingOrchestrator` and `OpenCodeAgent` are implementation/binding names. Product architecture uses the role names above. Do not claim either binding has been renamed until the code and Durable Object migration actually land.

The room/coding orchestrator now exposes its run/approval control slice through
`agents/orchestrator-operations.ts`. Each operation declares its authority
`level`, state-changing `effect`, allowed `callers`, and hard `ceiling`; the
same definition drives the authenticated HTTP route and the MCP/tool exposure.
The first migrated slice covers queue/list/read/cancel/archive/clear runs and
list/resolve approvals. Run listing is hard-capped for interactive readers;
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

## Architectural spine

```text
people and channels
  → authenticated ingress and workspace context
  → EmployeeRuntime: employee identity, actor-private conversation,
    memory, routines, cancellation, recovery, and resumable live state
  → goal/plan/task with exact scope
  → human approval
  → run orchestration and event spine
    (CodingOrchestrator coordinates room/repository work)
  → execution lane
  → deliverables, provenance, verification, receipts
  → human review
  → separately approved publication or follow-up
```

## Topic index

Open the row that matches the task. Do not preload the full set.

| Task or branch | Open | What it owns |
| --- | --- | --- |
| Repository layout, package boundaries, or domain ownership | [Repository structure](docs/architecture/structure.md) | One-paragraph system map, domain model, and layer breakdown |
| Deployment shape, integration sibling, bounded reads, or isolated computers | [Topology](docs/architecture/topology.md) | Employee platform topology and deployment boundaries |
| Durable Object state, SQLite ownership, or coordination state | [State ownership](docs/architecture/durable-objects.md) | Which object owns shared, coordination, and runtime state |
| Credentials, approval authority, scoped tokens, sync secrets, or auth boundaries | [Security and authority model](docs/architecture/security-model.md) | Credential lanes, approval boundaries, external-channel secret handling |
| Slack/Discord/Teams/Telegram lane invariants or channel synchronization acceptance | [Channel acceptance matrix](docs/architecture/channel-acceptance.md) | Cross-channel security invariants and sync-vs-execution separation |
| Goal, plan, approval, run, deliverable, or review lifecycle | [Employee work lifecycle](docs/architecture/request-lifecycle.md) | End-to-end employee work state transitions |
| Human-in-the-loop browser work | [Browser use](docs/architecture/browser.md) | Browser tools, sessions, and authority boundaries |
| Cloud computer, desktop, preview, or shared computer work | [Computer use](docs/architecture/computer-use.md) | Computer sessions, preview links, and control boundaries |
| Harness selection, provider transport, or coding CLI behavior | [Harnesses](docs/architecture/harnesses.md) | Harness catalog, transport, model, and runtime adapters |
| Replacing CLI harnesses with providers, the built-in harness, or account machines for subscriptions | [Provider runtime (design)](docs/architecture/provider-runtime.md) | Proposed provider interface, execution paths, and phases |
| Architecture migration, compatibility rule, or known gap | [Change rules and known gaps](docs/architecture/change-rules.md) | How architecture may change and what remains incomplete |
| Internal signing migration | [Internal signing migration](docs/architecture/internal-signing-migration.md) | Signing-key ownership and migration sequence |
| Employee Runtime migration | [Employee Runtime migration](docs/architecture/employee-runtime-migration.md) | Moving employee state and behavior into the runtime boundary |
| Credential broker behavior | [Credential broker](docs/architecture/credential-broker.md) | Brokered credential design and boundaries |
| Infra, auth, harness, and monorepo runtime detail | [Runtime architecture](docs/architecture/runtime.md) | Measured runtime companions outside this short index |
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
