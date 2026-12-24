# Infra, auth, harness, and monorepo architecture

Refreshed 2026-11-25 from the current branch. This document explains how the
backend actually carries work end to end. It supersedes the September coding-
spine assessment. Read `docs/architecture/as-built.md` for measured counts and
`ARCHITECTURE.md` for the employee-platform target.

## 1. End-to-end runtime path

```text
dashboard / channel / automation / API / MCP
  → surface-specific authentication
  → workspace and employee context resolution
  → composer pin or structured task intake
  → route preflight: employee, target, harness, model, runtime, resources
  → exact approval record
  → approved dispatch through the run/event spine
  → execution lane
  → progress/events/artifacts/receipts
  → verification or explicit unverified/unknown state
  → human review
  → separate publication approval when an external effect is requested
```

The implementation labels are still legacy:

- `WorkOrchestrator` is the live Work Orchestrator implementation.
- `OpenCodeAgent` is the live Run Execution Agent implementation for sandbox
  execution.
- Harness names describe execution CLIs or transports. They do not own product
  orchestration.

## 2. Intake and authority

Intake has three important boundaries.

1. **Human composer pins outrank model prose.** The latest user message can pin
   target, employee/custom agent, project context, skills, attachments, task,
   model route, and environment metadata. The model cannot widen those fields
   through a tool call.
2. **Targets freeze before approval.** `workspaceTarget` is a user-facing
   selection. It normalizes into `executionTarget` before dispatch. Current
   target kinds are `repository`, `artifact-workspace`, and `connected-app`.
3. **Route preflight happens before a container or lane starts.** Harness,
   model, connection, runtime, organization scope, publication request, personal
   execution snapshot, and target are validated before approval is executable.

The queue stores the exact den identity fields and original child budget covered
by the approval hash. A budget does not authorize spawning: each child needs
approval of its own frozen input.

`connected-app` is currently a schema boundary, not proof of production
execution. It describes a requested action. It does not grant permission or make
the action executable.

## 3. Repository and artifact sandbox flow

The sandbox lane is the most complete execution lane:

1. `WorkOrchestrator` approves and dispatches a structured run.
2. `OpenCodeAgent` receives the structured envelope.
3. `SandboxRuntimeAdapter` prepares an ephemeral container.
4. Repository targets clone the approved repository/ref. Artifact workspace
   targets initialize an isolated git-backed workspace without a repository.
5. The scoped executor constrains commands. Exactly one harness lane runs.
6. The adapter captures hidden git checkpoints, progress signals, files, diffs,
   test evidence, and errors.
7. Artifact workspace output is exported privately. Expected deliverables are
   checked against produced files.
8. A pull request or other external publication requires the relevant
   publication path. A completed run is not publication authority.

Artifact workspace rules are explicit:

- ephemeral workspace deliverables must be inside `out/`;
- workspace templates require an ephemeral workspace identity;
- expected deliverables are required unless an ephemeral workspace identity is
  present;
- publication and repository grants are not implied.

### Pull request state on run rows

A run keeps `pullUrl` as immutable provenance of the pull request it opened.
Where that pull request stands now (draft, open, merged, closed) is an external
fact, so it is not written into the event-sourced run record. `WorkOrchestrator`
holds it as a separate projection (`prStates`, keyed `owner/repo#n`,
case-folded), and every run it serves (`/api/runs`, `/api/runs/:id`) carries a
serialization-only `pullRequest` object beside `pullUrl`. `state` is absent
until a signed delivery or a truthful read lands; the dashboard then reads
"PR linked", never a guessed state.

State enters the projection two ways:

1. **Push.** A signed `pull_request` delivery routed to the owning orchestrator
   (`/internal/pr-lifecycle`) records state for every action, including draft
   and reopen moves that wake no run. GitHub's `updated_at` orders deliveries
   that arrive out of order, and a webhook that lands while a REST read is in
   flight wins.
2. **Lazy read.** Serving a run schedules one credential-scoped
   `GET /pulls/:n` for its pull request, resolved with
   `resolveGitHubCredential` for that exact repository. At most one read per
   pull request is in flight and at most four per orchestrator. The next-read
   deadline is held in memory, not in persisted state, and is set by the last
   known state: 5 minutes for an open pull request, 24 hours for a merged or
   closed one, 1 minute when nothing was ever observed. A failed read backs
   off by the same interval. Reads are never issued on a timer or from the
   browser; after a restart the first serve reads once.

Commits are the expensive part: every `setState` broadcasts the whole
orchestrator state and every connected client refetches runs. So the
projection commits only when state or draft changes, or when an unchanged
observation is more than 30 minutes old, so that a healthy pull request is
re-persisted at most twice an hour. Failed and unchanged reads commit nothing.
An open state not re-confirmed for an hour is no longer served as fact (a
revoked credential with no webhook would otherwise leave "PR open" forever),
so the row reads "PR linked" until a read or delivery lands; merged and closed
states do not expire. Entries for pull requests no run names are pruned on
each commit.

The projection is trusted only for a pull request inside the run's own
repository, because `pullUrl` can come from agent-influenced output; a foreign
URL gets no `pullRequest` and no read. A webhook binds to a run only by exact
`owner/repo#n` identity, never by substring of `pullUrl`.

Known limit: the PR owner index that routes a webhook to its orchestrator is
global and last-writer-wins, so a second workspace claiming the same pull
request takes over routing. Projection state itself never crosses workspaces.

The dashboard refetches runs when the
orchestrator state changes, so a webhook-recorded move reaches open run rows
without polling. `PullRequestCard` still reads live `/pr/status` for the
selected thread and remains the authority when the two differ.

## 4. Local runtime flow

`LocalRuntimeAdapter` does not execute work in the Worker. It uses the
`LocalDispatch` mailbox:

```text
approved envelope → LocalDispatch mailbox → paired operator daemon
  → local harness execution → posted result shape → normal run evidence path
```

The local lane is intentionally narrower today:

- no cloud desktop;
- no per-run environment variables yet;
- no attachments yet;
- no repository setup path yet;
- local artifact work requires a no-repository target, matching nonempty
  approved deliverables, no personal repository grant, and no publication;
- the harness must advertise `local` in its supported runtimes.

The security boundary is the pairing token plus the approved mailbox job. A
daemon claim is not authority to invent new work.

The outbound Agent Host lane extends the same mailbox instead of opening a
listener on the user's Mac or VPS. Enrollment uses a single-use pairing code,
registers only the host's Ed25519 public key and fingerprint, and requires the
operator to compare a three-word phrase bound to that code and key before
approval. Approval also pins selected host-local folder roots. After approval
the host receives a fifteen-minute HMAC credential bound to the host, owner,
key fingerprint, and exact folder-grant hash; every host request also carries
an Ed25519 proof over method, path, timestamp, nonce, body digest, and
credential id. `LocalDispatch` queues a pinned local run as a leased
`tool.call`, delivers it at most once through the host's outbound long poll,
and accepts the result only for that lease. A lost or expired lease is
cancelled rather than redelivered. The host validates that its configured run
root is inside an approved folder root before it polls or executes.

The daemon can additionally confine non-personal API-key runs in per-command
Docker containers with `SHIBA_LOCAL_EXECUTOR=docker`. This is an executor
backend on the already paired host, not a second control plane or runtime lane:
approval, machine pinning, leasing, cancellation, and result evidence remain in
`LocalDispatch`. The host still clones the repository and collects diff/file
evidence outside the container. Only allowlisted setup commands, harness argv,
native harness sessions, and test commands run in the configured image
(`SHIBA_RUNNER_IMAGE`, defaulting to the same `shiba-sandbox:local` image built
from `apps/backend/Dockerfile`). Containers use an internal per-run Docker
network, drop all Linux capabilities, disallow privilege escalation, run as the
operator's host uid/gid where the platform exposes one, and mount only the
per-run root. The daemon binds a reverse proxy on
the network gateway, gives the harness a dummy provider key plus the proxy base
URL, strips container-supplied credential headers and credential query keys,
requires a per-run opaque capability path, allows only the pinned inference API
path prefixes, and attaches the operator's real OpenAI/Anthropic key only in
that host-side proxy. Personal subscription execution, subscription harnesses, OpenCode, and
other non-API-key harnesses are refused in this slice rather than falling back
to host execution. This Linux-only slice is narrower than Cloudflare Sandbox egress: the
internal network has no internet route, but Docker does not by itself promise
the same Worker-mediated host/path policy or isolation from host-local services. Do not describe it
as Cloudflare sandbox equivalence.

## 5. Employee app-tool flow

Not every employee action uses the sandbox lane. A turn pinned to a custom
employee can use worker-side app tools. `beforeTurn` in the orchestrator:

- resolves the selected employee and employee version;
- resolves actor and workspace scope;
- checks current grants and policy;
- resolves selected reviewed skill versions;
- enables only the tools allowed for that context;
- treats skills as untrusted instructions, never grants;
- keeps catalog search separate from execution permission.

This path can support read/research/draft-retention behavior without a
repository. It does not prove that connected-app mutations are production-ready.
Mutations still need action-specific approval, adapter support, receipts, and
idempotency behavior.

## 6. Watched routine requests

A schedule trigger may carry one declarative public HTTPS URL watch. The
`Automations` Durable Object reads at most 16 KiB before dispatch, with a
five-second timeout and exactly one immediate retry. The first successful read
only records a SHA-256 baseline. Later ticks compare that baseline with the
last hash whose wake was durably queued: unchanged output and failures record
`lastSkip` and never queue work. Changed output is escaped, secret-scrubbed,
truncated to the remaining approval-task budget, and embedded as untrusted
external data in the approval task. The hash advances only after queueing, so
a failed or skipped wake is retried on a later tick instead of being lost.
A durable one-minute lease prevents overlapping ticks from probing or waking
the same routine twice. This pre-dispatch watch is observation only. It does
not start a sandbox, bypass `runWhen`, budgets, overlap policy, or exact human
approval. Command and local script watches are not implemented, and the reason
is structural rather than incidental: a watch must evaluate inside the Worker
before any model wake, a Worker cannot execute shell commands, and running
probes inside a sandbox before approval would violate the approval-first
invariant. A command watch therefore needs a different host — for example a
paired local daemon — with its own trust design before it can exist at all.

### Queue failures and later occurrences

By default, a schedule does not queue a new occurrence while an earlier one can
still hold a live approval.

- **Definite failure.** The queue refuses the request with a 4xx status, or
  automations are disabled. This includes 429, because the queue checks its limit
  before it saves an approval. Nothing was queued, so the next occurrence runs.
  The routine shows the redacted reason.
- **Unknown outcome.** The queue call times out, or returns 408, 5xx or no
  approval id. An approval can exist that the schedule did not see. A retry of
  the same occurrence uses the same command id, so it recovers that approval.
  A refused retry does not clear the unknown outcome.
- **Release.** An unknown outcome blocks later occurrences for the approval TTL
  (24 hours) plus one hour. Every routine run needs a person to approve it, and
  no approval can resolve after its TTL. The hour covers an approval created
  after the recorded tick time. The new occurrence has its own command id.

If routines ever start without a person, review the release rule first.

## 7. Editable draft approvals

The dashboard can edit an email draft while it remains in `draft` state. Once a
draft is queued for approval, it is immutable and the approval freezes the exact
recipient, subject, and body. Rejection or a pre-transmission failure returns it
to editable draft state.

## 8. Harness architecture

The harness seam is the execution transport inside a lane, not the product
center.

Important properties:

- one run selects exactly one harness;
- egress hosts are composed for the selected harness, never as a union of all
  harnesses;
- parser error envelopes throw, so provider errors cannot become successful
  progress text;
- subscription harnesses are separate explicit lanes and are dark without their
  deployment flags;
- capability data must drive runtime support, reasoning levels, verification
  support, and UI availability;
- Dockerfile pins and harness catalog versions must remain synchronized.

The old statement “OpenCode is the coding harness” is no longer architecturally
sufficient. OpenCode is one harness lane. `OpenCodeAgent` is the legacy name of
the sandbox execution child that can coordinate multiple harness lanes.

## 9. Model and credential routing

Model routing is frozen before approval. Depending on the lane, the route can
come from a role pin, an employee/custom agent default, a user connection, an
explicit run selection, or deployment defaults.

Credential rules remain load-bearing:

- real provider and subscription credentials never enter the sandbox;
- the sandbox sees placeholders or dummy keys;
- the egress proxy or Worker-side control plane attaches credentials;
- repository credentials are scoped to the approved repository path;
- named subscription accounts are secret names, never credential material in
  task input;
- a stored secret or successful callback is not proof that a provider works.
  Capability probing and run evidence are required.

## 10. Auth surfaces

Every ingress surface authenticates independently:

- dashboard/session auth;
- Cloudflare Access where configured;
- Slack, Discord, Telegram, GitHub, email, and webhook signature or secret
  checks;
- MCP bearer/OAuth behavior;
- `/api/v1` session, scoped API key, OAuth token, stream-ticket, or paired-device JWT verification;
- local daemon bearer/pairing;
- internal Worker-to-Durable-Object signing.

Do not inherit trust across surfaces. A valid Slack message is not dashboard
authority. A valid MCP token is not local-daemon authority. A paired machine is
not a workspace admin.

## 11. Monorepo ownership

| Area | Owner |
|---|---|
| API, Durable Objects, runtimes, integrations, execution control | `apps/backend` |
| Dashboard client | `apps/frontend` |
| Public docs/marketing | `apps/web` |
| Desktop shell (Electron main, preload, setup page) | `apps/desktop` |
| Shared wire contracts | `packages/shared` |
| Generated visual tokens | `packages/theme` (generated from `design.md`; do not hand-edit) |
| Local daemon | `apps/local-daemon` and related scripts |
| Deployment | `scripts/deploy.ts`, `scripts/stage-config.ts`, `scripts/provision.ts`, `apps/backend/wrangler*.jsonc` |

Boundary types that cross Worker, dashboard, sandbox, MCP, or daemon belong in
`packages/shared`. Keep that package free of Worker bindings, provider clients,
DOM dependencies, and credentials.

The desktop shell is the one consumer that cannot load `packages/shared` as
source: Electron's main process runs plain CommonJS, while the package publishes
TypeScript. Its build therefore bundles each entry with esbuild and imports only
the dependency-free subpaths (`@shiba/shared/dashboard-routes`,
`@shiba/shared/desktop-bridge`) rather than the barrel. Keep the package a
build-time dependency of `apps/desktop`, and never make a bundled entry require
source from it at runtime; `apps/desktop/scripts/packaged-smoke.cts` launches
the packaged app under xvfb on the desktop lane and fails when no window opens.

## 12. Current structural risks

1. `apps/backend/src/agents/orchestrator.ts` is 8,057 lines. It owns too much:
   conversation, employee policy, intake, approval, dispatch, recovery,
   artifacts, publication, and channel behavior.
2. Legacy names still shape the execution contract. `delegate_coding_task`
   and `OpenCodeAgent` make non-coding work look like a special case even
   when the implementation has outgrown that model.
3. Documentation must not claim that connected-app execution or employee-to-
   employee execution is production-ready before the adapters, approval, and
   receipt gates exist.
4. Runtime and harness capabilities must remain explicit. A harness that works
   in a sandbox does not automatically work locally or for artifact output.
5. The dogfood config is a second hand-written copy of `wrangler.jsonc`. Its
   bindings, vars and queues need the parity checks in `pnpm check:deploy`.

## 13. What to improve first

1. Split orchestrator responsibilities into owned modules before adding more
   employee-platform behavior.
2. Introduce product-role terminology in new contracts while preserving current
   binding compatibility.
3. Add a general execution-envelope name beside the legacy coding input types.
   Do not break shipped wire contracts.
4. Make connected-app action execution pass the same approval, receipt,
   cancellation, idempotency, and evidence gates as repository execution.
5. Keep artifact, local, browser, computer, and app-tool lanes independently
   verified. Do not use one lane's success as proof of another.
6. Add automated deploy-parity checks for bindings, secrets, vars, workflow and
   queue declarations, migrations, and container settings.
