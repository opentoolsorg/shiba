# Repository structure

```text
shiba/
├── ARCHITECTURE.md            # canonical architecture entrypoint
├── README.md                  # product-facing overview
├── docs/product/              # product contracts and acceptance boundaries
├── docs/architecture/         # living architecture notes
├── spec/                      # contracts; some files are slice- or era-specific
├── apps/
│   ├── backend/               # Cloudflare Worker: API, Durable Objects, queues,
│   │                          # workflows, integrations, execution control, static assets
│   ├── installer/             # standalone browser-driven installer Worker vertical slice
│   ├── frontend/              # React dashboard source, built into apps/backend/public
│   ├── mobile/               # Expo React Native paired-device approval scaffold
│   ├── web/                   # Astro + Starlight marketing/docs site
│   ├── docs/                  # mintlify docs source, static-exported into the backend
│   └── local-daemon/          # optional paired-machine daemon
└── packages/
    ├── shared/                # protocol and control-plane types used across boundaries
    ├── sandbox/               # sandbox provider interface and built-in adapters
    ├── selfhost/              # scoped npm artifact for pinned no-checkout installs
    ├── sdk/                   # typed `/api/v1` client generated from the OpenAPI contract
    ├── app-core/              # DOM-free headless React state for web/native shells
    └── ui/                    # reusable dashboard primitives
```

## The one-paragraph version

One Cloudflare Worker (`apps/backend`) serves the API and hosts the built React
dashboard. Durable Objects coordinate live conversations, runs, sessions,
mailboxes, and realtime state; D1 holds durable shared domain records; R2 stores
private artifact bytes; KV stores token lookups; Vectorize stores embeddings;
Queues and Workflows carry asynchronous work. `EmployeeRuntime` is the
provider-independent per-employee boundary for actor-private chat, memory,
routines, cancellation, recovery, resumable streams, and lightweight tool turns.
The shared-room and repository-work spine is exported as
`WorkOrchestrator`; it coordinates room/repository work while `EmployeeRuntime`
owns the employee boundary. Approved work enters the run/event spine and is claimed by one
execution lane. Repository work uses an ephemeral Sandbox
container and a sandbox-side **Run Execution Agent** — currently implemented as
`OpenCodeAgent` — which coordinates exactly one selected harness. Artifact, app,
local-machine, browser, computer-assisted, research, marketing, and operations
work follow the same approval, evidence, and publication boundaries even when
they do not use a repository sandbox. The MCP gateway is stateless
(`createMcpHandler` per request), not a Durable Object. Nothing runs before the
required approval; credentials never enter containers.

## Dashboard shell routes

The hosted dashboard is a catch-all SPA, not one file-backed route per surface.
The Worker serves the shell only at the six canonical flat destinations —
`/home/`, `/threads/`, `/work/`, `/custom-agents/`, `/memory/`, and `/settings/` —
plus the two memory pages with an address of their own (`/knowledge/brain/` and
`/knowledge/wiki/`), sign-in and special public shell paths. Retired flat view paths are public
308 aliases in `packages/shared/src/dashboard-routes.ts`; the redirect target
carries the hosted surface in `?tab=` and preserves unrelated deep-link query
keys. The SPA resolves that query to the owning surface component, while the
Electron shell consumes the same shared map instead of hardcoding retired paths.

## Domain model

The canonical work chain is:

```text
Workspace → Member → Employee profile/version → Goal → Plan → Task
  → Approval → Run/attempt → Action/tool call → Deliverable/version
  → Verification → Receipt/publication
```

| Concept | Architectural meaning |
|---|---|
| **Workspace** | Shared boundary for people, employees, context, integrations, work, memory, and audit. Has explicit membership, roles, and human ownership. |
| **Employee** | Durable identity with instructions, responsibilities, skills, model/runtime bindings, allowed resources/tools, versioned configuration, and readiness state. Hiring/configuring does not start work. |
| **Goal** | Owner-led outcome with success criteria, scope, materials, deliverable contract, execution limits, and lead employee pinned to a profile version. The lane 1 ledger is planning/visibility state, not execution authority. |
| **Plan/task** | Human-reviewable decomposition. Tasks can belong to people or employees and can produce child goals/tasks when authorized. |
| **Approval** | Exact frozen authority: actor, employee version, target, action, resources, expiry, and limits. Generic consent is not execution authority. |
| **Run/attempt** | Durable execution lineage with events, cancellation, retry, receipts, and parent/child relationships. |
| **Execution lane** | Sandbox harness, artifact workspace, app/tool integration, paired local machine, browser/computer session, automation, or non-repository reasoning/output lane. |
| **Deliverable** | Durable output with provenance, lineage, verification state, and versions. A PR is one publication form, not the only output. |
| **Publication** | A separately approved external effect, idempotently anchored to a receipt. Execution success never implies permission to publish. |

Employee-to-employee delegation is a regulated child-authority path, not a
hidden agent network. The EmployeeRuntime inference-only slice exposes
`list_agents` and `delegate_agent`: the roster is access-filtered, child
selection is server-side, lineage is server-derived, recursion is capped at six
hops, child conversations are isolated per root/asker lineage, child tool
capability, exact resource, and approval-level authority is intersected with the
parent's current ceiling and can only narrow,
and blocked children return Status/Result/Evidence/Unblock lines. This slice
does not start repositories, sandboxes, collaboration execution handoffs, or
external effects; those remain under the existing approval and orchestration
paths. The review-only `employee-coordination.ts` ledger is still not execution
authority. Each employee has an Off / Ask / Auto level for asking other
employees (`employee-tool-levels.ts`, capability `mcp:shiba:delegate_agent`,
default Auto, set by a manager with receipt and undo). Off removes both tools
from the turn; Ask holds admission behind an exact-payload approval
(`employee-delegation-approval.ts`) so a rejection creates no child
conversation. The level changes whether a person approves; it grants no
authority.

A person can read one delegation and its child's messages through
`GET /api/custom-agents/:id/runtime/delegation?delegationId=&conversationId=`
(`handleDelegationExchange` in `employee-runtime-routes.ts`). The route is
read-only and returns one delegation plus the child conversation's user and
assistant messages, nothing else from the child (no private memory, no
interactive conversation). The delegation is looked up in the asker's runtime
object under the caller's actor-scoped conversation key, so only the person
who owns the parent conversation finds it, and that person must still have view
access to both the asker and the target employee. Every refusal (other
member, other workspace, lost access, missing or malformed id) is the same 404
body. The child runtime object serves only `delegation:` conversations.

In the employee chat (`BotRuntimeChat`, `DelegationExchangeCard`) each
delegation reads "A asked B" with its task, status, hop, and the inherited
permission list; "Open exchange" reads the route above on demand, so it works
after a reload and shows nothing to anyone who is refused. The read is
dropped if the card closes or the employee, conversation or workspace changes
first, and the server's asker and target names win over current names. In a
room, a handoff's chain (`collab/handoff-chain.ts`) lists each hop as a person
or employee in the order sent, with its status, a marker when earlier handoffs
fall outside the list, and the handoffs left in the room task (the smaller of
the shared root budget and the depth still allowed); every handoff is still
sent by a person.

Team employee access requires a verified workspace email. A non-email
principal cannot match a workspace member and receives the same 404 as
a caller with no employee access on routes that enforce this policy.

The primary employee route and the room router share the active profile lookup.
A team workspace does not use a primary employee: a person mentions one.
An archived or deleted profile falls back to the earliest active employee the
caller can chat with. A retained room membership alone cannot route work or
supply a routing candidate.

## Layer breakdown

| Layer | Key files | Role |
|---|---|---|
| **Presentation** | `apps/frontend`, `apps/mobile`, `apps/web`, `apps/docs` | Dashboard, paired-device mobile shell, public docs, marketing surfaces. Frontend is built by turbo into `apps/backend/public`; Cloudflare Workers Assets serves it. |
| **Ingress/API** | `apps/backend/src/index.ts`, `routes/`, channel ingress | Authentication, workspace selection, REST/RPC, Slack/Teams/Discord/Telegram/email/webhook/MCP ingress. |
| **Employee runtime** | `apps/backend/src/employee-runtime-do.ts`, `employee-runtime-store.ts`, `employee-runtime-routes.ts` | Provider-independent actor-private conversation state, memory, routines, execution checkpoints, stream cursors, cancellation, recovery, turn guards, memory review/undo, inspectable memory projections, and lightweight tool turns. |
| **Goal planning ledger** | `apps/backend/src/employee-goals-store.ts`, `employee-goals-routes.ts`, `role-journey-contracts.ts`, `apps/frontend/src/components/EmployeeGoalsPanel.tsx` | Workspace-scoped employee goals, immutable plan versions, links to execution/lineage, honest readiness explanation, and a narrow personal artifact-workspace execution request path. That path only mints the ordinary frozen approval and records lineage; it performs no execution, publication, or permission grants itself. |
| **Work orchestration** | `apps/backend/src/agents/orchestrator.ts` | Shared-room conversation, goal/plan/task interpretation, approval queue, delegation, and run lineage. Current implementation `WorkOrchestrator`. |
| **Run execution control** | `apps/backend/src/agents/opencode-agent.ts`, sandbox/run modules | Structured execution envelope, progress/events, result envelopes. Conceptual Run Execution Agent; current implementation `OpenCodeAgent`. |
| **Authority and policy** | approvals, workspace/employee access (`governance/employee-route-auth.ts`), tool policy, funding/receipt modules | Decide whether a run/action is executable, what exact resources it may use, and whether a result may be published. Per-employee access (none, view, chat, manage) is enforced once, before route dispatch, from a path table: every method other than GET on `/api/custom-agents/:id` and its `archive` and `restore` suffixes needs manage, and so does the same path under the `/api/v1/org-agents` and `/api/v1/employees` aliases, because an alias is rewritten after that check. A new alias for an employee route needs its own entry. A member with no matching rule gets chat; owners and admins get manage. Creating or importing a team employee writes a manage rule for that person, in the same batch as the profile. |
| **Execution lanes** | sandbox harnesses, artifact workspace, integrations, local daemon, browser/computer sessions | Perform approved work. Lanes share lineage and evidence contracts but have lane-specific runtimes. |
| **Coordination state** | Durable Object bindings in `apps/backend/wrangler.jsonc` | Serialized live state for conversations, employee runtimes, runs, mailboxes, per-employee email routing, realtime sessions, dispatch, provider auth, and computer/browser sessions. |
| **Shared domain state** | D1 migrations and query modules | Durable workspace/domain records and relational queries. |
| **Artifacts and recall** | R2, KV, Vectorize, memory modules | Private object bytes, token lookup, embeddings/recall, governed memory. |
| **Async control** | Queues and Workflows | Retryable jobs and long-running orchestration. They are infrastructure lanes, not places to hide authority decisions. |
| **Integrations** | workspace integrations, connector port (Composio), external MCP | Connected apps and tools. Connections/grants are workspace authority; execution still requires task-level approval/policy. |
| **Deployment** | `scripts/deploy.ts`, `scripts/stage-config.ts`, `scripts/provision.ts`, `apps/backend/wrangler*.jsonc`, turbo, `apps/installer`, `packages/selfhost` | Infrastructure definitions, environment-specific deploys, preview/dev configuration, pinned source-release acquisition, bootstrap orchestration, and the bounded browser-driven installer experiment. |

## Keep this document current

When adding a stateful service, update `apps/backend/wrangler.jsonc`,
the state map in `docs/architecture/durable-objects.md`, and
the owning layer row here. When adding an execution lane, document its approval
input, evidence/result envelope, egress/credential model, cancellation behavior,
and publication boundary before treating it as production-capable.

## Versioned mobile/API seam

`/api/v1` is the stable external API surface. `apps/backend/src/v1/mobile.ts` is a facade that rewrites mobile-ready resource routes into the owning authenticated domain handlers for approvals, employees, rooms, workspace connections, the paired local-machine fleet, and verified artifacts; it must not copy domain authorization or integrity logic. `apps/backend/src/v1/openai-compatible.ts` adapts employee runtime chat to `/api/v1/models` and `/api/v1/chat/completions` through the explicit `inferenceOnly` runtime lane. That lane is enforced inside EmployeeRuntime by removing every model-visible tool and delegation tool, withholding the automatic tool actor, rejecting contradictory tool/delegation authority, and preserving the flag in recovery metadata. The facade filters `/models` by employee view access, requires employee chat access for completions, and translates the durable runtime stream into OpenAI chunks without adding repository, sandbox, credential, connected-app, external MCP, or other external-effect authority. New mobile/OpenAI contract schemas live in `packages/shared/src/v1-api.ts`; `apps/backend/src/v1/openapi-mobile.ts` converts them with zod and `scripts/generate-v1-openapi.ts` additively merges them into the legacy hand-maintained OpenAPI document. Employees are bearer-capable because they alias the org-scoped custom-agent D1 surface and pass the already authenticated principal through. `packages/app-core` is the portable headless React state layer for web and future native shells; it consumes `@shiba/sdk`, owns no DOM storage or rendering, and exposes `useThread`, `useApprovals`, `useEmployees`, `useRunStream`, and resource hooks for devices, notification endpoints/preferences, artifacts, computers, runs, run activity/failure, and subagents. `v1/devices.ts`/`device-auth.ts` own QR or single-use-code pairing, rotating refresh tokens, revocable devices, and short-lived device JWT verification. `v1/stream-tickets.ts` proves exact run-backed thread ownership before minting a read-only exact-thread 60-second SSE URL capability; tickets minted by a paired device carry that device identity into SSE revocation rechecks. `notifications/channel-fanout.ts` owns encrypted endpoint storage, preference filtering, the retryable delivery outbox, and webpush/Slack/email adapters; webpush sends an RFC 8291 `aes128gcm` encrypted payload when browser subscription keys are present and retains wake-only delivery only for legacy keyless endpoints. The dashboard notification settings surface registers `/app/push-sw.js` with PushManager, stores no endpoint/key material in UI state, and `/links/{entity}/{id}` plus notification clicks resolve into authenticated dashboard surfaces before rendering private data. Committed approval/run spine events and workspace question events enqueue notification jobs without blocking execution. `apps/mobile` is the first native consumer of this seam: an Expo React Native scaffold that redeems pairing codes, stores the credential family in native secure storage, single-flights refresh rotation, and exposes an explicit frozen-input approval inbox/decision flow through `@shiba/sdk` and `@shiba/app-core`. Its `expo export` build proves an Android Metro bundle only; it is not a signed app-store artifact. APNs/FCM/Expo are reserved channel ids rather than implemented adapters. For paired-device callers the facade strips the external bearer and propagates the verified principal to owning handlers through a signed 60-second internal identity header; public ingress strips that header family so it cannot be supplied by clients. Approvals, rooms, workspace connections, paired local-machine fleet records, and thread artifacts remain session-only unless device identity propagation explicitly covers them: their owning routes require verified human approval authority, workspace membership, or private user/session runtime-store identity rather than an org credential. Generated OpenAPI security metadata must preserve that distinction.
