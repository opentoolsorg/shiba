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

Slack channel synchronization is a workspace integration lane, not an agent/coworker execution lane. Slack has one Events API URL per app, so the verified `/api/slack/events` ingress durably records sync deliveries beside coworker handling; `/api/slack/sync/events` remains the standalone verified ingress for a dedicated deployment. Both paths store before parsing side effects, acknowledge quickly, and retry idempotently through leased D1 event claims. A Slack workspace connects through the encrypted installation credential; one external channel links to exactly one collaboration room and one room to at most one active external channel. Sync metadata, raw-event state, message mappings, member accounts, and outbound receipts live in the `sync_*` D1 tables. Provider tokens never appear in browser contracts, logs, model context, or containers. Backfill is newest-first and cursor-based, expands thread replies through `conversations.replies`, dedupes by `(team, channel, ts)`, and defers behind Slack `Retry-After`/`app_rate_limited` state. DM polling uses a bounded overlap window for mutation reconciliation, does not advance the live watermark after an incomplete scan, and keeps burst overflow in cursor-backed history repair before declaring history complete. Members may separately authorize a user-token reply-as-self lane. Outbound writes carry the durable outbound id in Slack metadata/client message id, persist the returned Slack timestamp before normal echo processing, and suppress only exact echo identities. Installation or member-token revocation blocks later ingest/outbound writes and clears member token material. Unlinking or moving a channel also fences queued outbound writes and edit/delete/reaction application to the currently active room, so stale message mappings cannot write into a former room; relinking the same external channel into the same room continues applying updates to that room. Renewed explicit member DM authorization resumes paused mirrors and reseals the credential against the stable member-account identity, so reauthorization cannot strand encrypted token material. DM outbound echoes use the same per-member message-map scope as polling, suppressing exactly one outward copy rather than duplicating it. Agent/system messages are never mirrored outward. Teams advanced DM sync uses delegated member consent rather than application-only access, honors Microsoft Graph capability limits honestly, refreshes/reseals delegated credentials inside the Worker, mirrors bounded attachments through private storage, and executes channel/DM edit, delete, and reaction operations only when the required delegated scopes and active link/consent fences still hold. Opt-in direct-message sync is application-fenced per consenting member: each external DM/MPIM becomes a private collaboration room for that member plus external-author projections, never a workspace-wide room, and collaboration membership management cannot add human or agent readers to a provider DM mirror. Attachments are mirrored server-side into bounded private R2 storage and downloaded only through authenticated Shiba routes. Human edits, deletes, reactions, and supported attachments are durable outbound operations with deterministic idempotency, consent revocation fencing, exact echo suppression, and uncertain-outcome reconciliation; sync health exposes backlog, volume, rate-limit/pause state, and remediation without credential material.

Microsoft Teams channel synchronization reuses the same provider-neutral `sync_*` authority model but is separate from the Bot Framework command lane. A configured workspace Teams connection uses the deployment Entra application for application-token Graph reads and per-channel change subscriptions. Linking a channel requires the Microsoft Graph team ID as well as the channel ID; the deployment workspace binding is never substituted for either one. `/api/teams/sync/notifications` answers Graph validation, verifies a per-link random clientState before durable storage, stores each delivery idempotently, hydrates basic notifications through the server-side Graph credential when they carry only a message id, and processes created/updated/deleted channel messages into linked collaboration rooms. Graph `missed` lifecycle notifications move the link to live catch-up repair. Graph subscriptions are renewed by the five-minute `teams.sync-retry` job; lifecycle removal or repeated renewal failure pauses the link for repair rather than silently losing messages. Teams outbound writes and message mutations are fenced to the currently active room in the same way, and Teams settings routes are bound to the configured native workspace before the deployment Graph credential may be used. Optional rich-notification encryption uses the configured certificate/private key only inside the Worker. Backfill follows Graph newest-first channel pages and expanded replies with resumable `@odata.nextLink` cursors. Reply-as-self uses a separate delegated Microsoft grant, never the application credential; outbound rows record the returned Graph message id before echo processing and suppress only exact outbound echoes. Agent/system messages are never mirrored outward.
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
