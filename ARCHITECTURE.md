# Shiba architecture

Shiba is a self-hosted, Cloudflare-native workspace for AI employees. People and
employees share workspace context; employees turn goals into approved plans and
tasks; approved work runs through scoped execution lanes; every result returns as
reviewable evidence, files, receipts, or a clear blocked/failed state. Publication
is a separate human decision, never implied by task execution.

The product target is [AI employees in a shared workspace](docs/product/ai-employees.md).
The architecture is therefore larger than the original coding-agent spine:
repository work is one execution lane beside artifact workspaces, employee app
actions, local machines, browser/computer-assisted work, research, marketing,
operations, automations, and channel-based collaboration.

## Role names and implementation names

Use product-role names in architecture and implementation names only where the
current binding matters:

| Architecture role | Current implementation | Meaning |
|---|---|---|
| **Employee Runtime** | `EmployeeRuntime` Durable Object | Provider-independent per-employee boundary for actor-private conversation state, working memory, routines, cancellation, recovery, resumable streams, lightweight inference/tool turns, and bounded inference-only employee delegation. It never edits a repository or directly performs external effects. |
| **Goal/Plan Ledger** | D1 tables behind `/api/employee-goals` | Workspace-scoped planning and visibility records: owner, lead employee pinned to an immutable profile version, materials, deliverable contract, success criteria, limits, immutable plan versions, lineage links, and computed readiness. It never queues work, mints approvals, or grants authority. |
| **Room/Coding Orchestrator** | `CodingOrchestrator` Durable Object | Shared-room and repository-run spine: planning, approval queue, run lineage, delegation, and events. It coordinates room and repository work while `EmployeeRuntime` owns employee identity, conversation, memory, recovery, and lightweight execution state. |
| **Run Execution Agent** | `OpenCodeAgent` Durable Object | Optional sandbox-side execution child. Despite the historical implementation name, it coordinates the selected harness/runtime and makes no model product decisions of its own. |
| **Harness** | `opencode`, `claude-code`, `codex`, ACP lanes, etc. | A pluggable coding CLI/transport inside the repository execution lane, not the center of the product and not required for ordinary employee chat. |
| **Local Machine Host** | `scripts/shiba-local-daemon.mjs` plus `LocalDispatch` | Outbound-only execution host for operator-approved local machines. It authenticates machine enrollment with an Ed25519 device key and short-lived signed credentials; it is an execution lane, not an approval authority. An optional Docker executor can confine non-personal API-key harness commands without changing the approval or mailbox control plane. |

`CodingOrchestrator` and `OpenCodeAgent` are implementation/binding names. Product
architecture uses the role names above. Do not claim either binding has been
renamed until the code and Durable Object migration actually land.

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
approval is a human act; there is still no MCP approve tool. The rest of the
orchestrator is not yet behind the layer and must migrate in behavior-sized
slices rather than file moves.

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

The load-bearing rule is unchanged: nothing executes before the required human
approval, credentials stay out of sandboxes, authority is scoped to the approved
target, and external publication requires its own exact approval.

## Architecture notes

The notes are one file per topic. Use the index below and open only the note for
the area you are changing.

- [Repository structure](docs/architecture/structure.md)
  - [The one-paragraph version](docs/architecture/structure.md#the-one-paragraph-version)
  - [Domain model](docs/architecture/structure.md#domain-model)
  - [Layer breakdown](docs/architecture/structure.md#layer-breakdown)
- [Topology](docs/architecture/topology.md)
  - [Employee platform topology](docs/architecture/topology.md#employee-platform-topology)
  - [Integration sibling](docs/architecture/topology.md#integration-sibling)
  - [Bounded automatic reads and isolated computers](docs/architecture/topology.md#bounded-automatic-reads-and-isolated-computers)
- [State ownership](docs/architecture/durable-objects.md)
  - [Coordination state](docs/architecture/durable-objects.md#coordination-state)
  - [Shared domain state](docs/architecture/durable-objects.md#shared-domain-state)
- [Security and authority model](docs/architecture/security-model.md)
- [Channel acceptance matrix](docs/architecture/channel-acceptance.md)
- [Employee work lifecycle](docs/architecture/request-lifecycle.md)
- [Browser use](docs/architecture/browser.md)
- [Computer use](docs/architecture/computer-use.md)
- [Harnesses](docs/architecture/harnesses.md)
- [Change rules and known gaps](docs/architecture/change-rules.md)
- [Internal signing migration](docs/architecture/internal-signing-migration.md)

**Current companions:** [product contract](docs/product/ai-employees.md) ·
[public architecture guide](apps/web/src/content/docs/docs/architecture.md) ·
[measured as-built snapshot](docs/architecture/as-built.md) ·
[infra/auth/harness/monorepo](docs/architecture/runtime.md) ·
[UI architecture](docs/architecture/ui.md) · `design.md` (machine-readable visual system).

**Dated records:** `docs/plans/plan.md`, `docs/plans/roadmap.md`, `docs/verification/verification.md`,
`docs/verification/verification-plan.md`, `docs/verification/`, and `docs/audits/` are historical
planning, evidence, and review material. Open them only for a specific task,
acceptance, or provenance question; do not use them as the current architecture.
`docs/operations/launch-checklist.md` and `spec/GOAL.md` are useful only when their dated scope
matches the work at hand.
