# Security and authority model

Shiba is approval-first. The model below applies to coding and non-coding work.
A design that weakens one invariant is wrong even if a lane still passes its own
tests.

## Invariants

1. **No execution before required approval.** Queueing or planning may happen
   first. A sandbox, local job, app mutation, browser/computer action, or
   publication must not start before the exact approval required by its policy.
2. **Approval freezes scope.** The approved envelope pins the actor, workspace,
   employee profile/version, target, action, resources, runtime/model lane,
   expiry, and limits. The executor cannot widen it.
3. **Credentials never enter a sandbox or untrusted execution environment.** The
   Worker-side control plane or egress proxy attaches scoped credentials. The
   execution environment sees placeholders or narrowly scoped capabilities.
4. **Authority is least privilege by default.** Repository access is scoped to
   the approved repository/ref/action. Integration access is scoped to the exact
   connection/action/resource. Browser/computer access is scoped to the approved
   session/profile or dedicated machine.
5. **Membership is not execution authority.** Workspace membership, employee
   access, connected apps, templates, memory, and browser sign-in state are
   separate grants. Presence of a resource never implies permission to use it.
6. **Child work cannot exceed parent authority.** Delegated or employee-to-
   employee work must carry a bounded subset of the parent scope and remain
   reviewable in the same lineage. Cancelling a parent durably fences admitted
   child trees before first child execution and before their late receipts are
   accepted; propagation partial failure is recorded in the cancellation
   receipt rather than treated as success, so revocation cannot be bypassed by
   an already-running or not-yet-dispatched child completion.
7. **Private context stays private unless explicitly shared.** Recall and context
   selection must carry source, workspace, employee, and revocation policy. A
   response must not leak private memory into a shared surface.
8. **Publication is separate from execution.** Sending, posting, merging,
   purchasing, inviting, deleting, or otherwise changing an external system needs
   its own approval and receipt.
9. **Every external effect is auditable.** Receipts, idempotency keys, provider
   responses, artifact hashes/paths, actor, approval, and run lineage must make
   the effect reconstructable.
10. **Unknown remains unknown.** If the system cannot prove completion or
    non-completion, it records outcome unknown. Retries require a receipt anchor
    or reconciliation path. A connected-app action that was sent but not
    confirmed gets an `unknown_outcome` receipt. The agent is told not to send it
    again (see `docs/PORTS.md`).
11. **Every surface authenticates.** Dashboard, channel ingress, MCP, webhooks,
    local daemon, outbound agent host, browser/computer control, and internal service calls use their
    own authentication and authorization boundary.
12. **Egress is policy-controlled.** Sandbox egress starts deny-by-default and
    opens only for approved destinations. Other lanes use explicit provider or
    connector credentials and audited action paths.

## Approval candidate index is not authority

The shadow pending-approvals index (`SHIBA_APPROVAL_INDEX`, see
`docs/architecture/durable-objects.md`) is a derived, payload-free list of which
sessions may hold approvals. It never grants, resolves or carries approval
content, and nothing serves `/api/approvals` from it. A stale or missing row can
hide or show a card in a shadow comparison; it cannot start a sandbox, because
execution still needs a granted approval on the DO that owns the record. Decide
and resolve, input-hash binding, `DASHBOARD_APPROVERS`, web-session ownership and
approval-before-sandbox do not read it. Its owner route derives the owner from
the receiving DO's name, accepts a flush only for a session in that owner's
registry that is not tombstoned, and guards writes with a monotonic `seq`.
Index log lines carry counts and approval ids only, never task text, payloads,
repository URLs or user identifiers.

## Mobile and versioned API access

`/api/v1` is not an Access trust inheritance path. The Worker verifies a
dashboard session, scoped API key, OAuth token, exact-thread stream ticket, or
paired-device JWT before dispatch. Stream tickets are read-only exact-thread capabilities. Device pairing codes are single-use and
short-lived; refresh tokens rotate on every use, and predecessor reuse
revokes the device rather than minting an independent credential family. Device JWTs are short-lived and receive
only `api:read`/`api:write`; they never receive API-key administration scope.
The mobile facade forwards an already verified device principal into owning
dashboard handlers only as a signed, 60-second internal propagation header. The
header family is stripped at public ingress, so clients cannot mint or replay it
as an external credential.

Notification endpoints are encrypted at rest, redacted in API responses, and
delivered through a retryable outbox. Endpoint revocation removes later delivery
authority. Web Push uses VAPID authorization plus RFC 8291 `aes128gcm` payload
encryption when the browser subscription supplies `auth` and `p256dh` keys;
legacy keyless subscriptions remain wake-only and clients must fetch details
authenticated. Push redirects are not followed with VAPID authority. The dashboard exposes only the public VAPID key for subscription; endpoint URLs and browser encryption keys are posted directly to encrypted endpoint storage and are never rendered back. The service worker receives browser-decrypted notification payloads and uses generic wake content for legacy keyless subscriptions. Dashboard sign-out unsubscribes browser push and revokes the stored endpoint before clearing the auth session. Approval and run payloads resolve to the exact Work inspector, and a muted workspace Agent approvals preference excludes that user from approval fanout. Web Push
endpoint validation rejects loopback/private/local and IP-literal hosts, but URL
validation cannot pin DNS answers; strict anti-rebinding control belongs in an
operator egress policy if a deployment needs it. APNs/FCM/Expo remain reserved
future channel ids.

The `apps/mobile` Expo scaffold consumes only this paired-device boundary. It stores the access/refresh credential family in native secure storage, refreshes through a single-flight rotation path so predecessor tokens are not replayed, renders the exact frozen approval input needed for informed review without reintroducing sealed environment ciphertext, fails closed for unknown approval kinds, and requires explicit approve/reject interaction. Revoking the device is the authoritative reverse action before local credential deletion. Native APNs/FCM/Expo push is still absent; the scaffold must not imply alert delivery equivalent to dashboard Web Push.

## Authority planes

| Plane | Examples | Rule |
|---|---|---|
| Workspace membership | Owner, admin, member, viewer, invitations | Controls who can see and manage workspace resources. It does not execute work. |
| Employee configuration | Instructions, skills, model/runtime, version, readiness | Controls what an employee is configured to do. Hiring does not start work. |
| Resource grant | Integration connection, repo, artifact folder, browser profile, computer, local machine | Controls what may be selected. It is not blanket execution consent. |
| Task approval | Exact work/action/input/target | Controls what may run now. |
| Publication approval | Send, post, merge, publish, purchase, invite, delete | Controls external effects after review. |
| Observation/evidence | Read-only connector reads, screenshots, logs, receipts | Provides proof. It must not become hidden mutation authority. |

### Who can start a run

A sandbox run spends what belongs to the deployment: the sandbox, `GITHUB_TOKEN` and, when the
team has no model key of its own, the deployment's model access. So only a deployment operator can
request one. With the built-in sign-in that is the first account; every invited account is refused,
also as a workspace owner or admin. `refuseRestrictedEmployeeRun` (`team-member-auth.ts`) holds the
rule for room requests and goals. It answers before anything is saved, so a refusal leaves no
handoff and no room. The one exception is a
[personal execution grant](../personal-team-execution-contract.md), which uses the person's own
computer and account. Opening this to a team needs a GitHub connection, a model key and a sandbox
budget for each workspace, and an owner decision.

### What an invited account can read

`enforceTeamMemberApiPolicy` (`team-member-auth.ts`) refuses every API to an invited account unless
its exact path is listed. A listed route needs `X-Shiba-Workspace`, and the gate checks the membership
again on each request: another team answers 404, and a request without the header answers 403. Where a
route also reads `?workspace=` (billing and `/api/usage/breakdown`), both must name the same team.

`/api/operational-inbox` joins several sources, and an invited account gets one of them: work given in
the rooms that it belongs to. Approvals, automations, runs and leaked processes stay out, because
without `SHIBA_SCOPED_DO=1` one shared object holds them for the whole deployment, next to the owner's
personal ones. `/api/search` and `/api/palette/*` read the team's own records with a membership check
in the query. These three also leave out a room whose linked Slack channel does not allow the audience
(`slackAudienceRoomIds`), as the room list does.

`/api/needs-you` stays closed. It reads the runs of the person and the approvals and notices of the
deployment, and its questions are answered through `/api/runs`, which is closed too. MCP, API keys,
custom APIs, providers, automations and the Chrome helper also stay closed; the dashboard does not offer
them to an invited account.

## Recorded workflow skills

A completed run's retained terminal events may be compiled into a draft skill for
the same authenticated owner and session. Compilation is an observation-to-text
transform only: it removes credential-shaped values, cookies, tokens, and sensitive
keys, replaces user-specific values with fresh-input placeholders, and saves the
result as a `draft` in the versioned skill library. The draft still requires the
normal review and activation lifecycle. Attaching or replaying a skill only adds
instruction text and exact skill pins to a newly queued run; it never bypasses or
reuses a prior run approval, and the new run mints its own approval before execution.

## Voice synthesis

Speech transcription and synthesis are inference transformations inside the
Worker. Calling `/api/voice/speak` creates an MP3 for the authenticated caller
and stores it in the internal R2 cache; it does not publish anything, so it
does not itself require task approval. Sending, playing, attaching, or
otherwise publishing that audio into Slack, email, a browser session, or any
other external system remains an external effect and uses the existing exact
publication approval path. Cache keys are SHA-256 digests of the exact text
and effective voice, not plaintext.

Run/approval operations in the work orchestrator declare their authority
level, effect, caller surfaces, and hard ceilings in
`apps/backend/src/agents/orchestrator-operations.ts`. That declaration is a
routing and exposure contract, not authorization by itself: the existing
per-surface authentication, vouched-principal scoping, frozen approval hash,
and human-decision checks still execute in the handler path. Run and budget
approvals hash their frozen run/decision inputs. Exact side-effect approvals
(`email_send`, `email_delete`, `pr_merge`, `pr_publish`, and
`meeting_summary_post`) instead hash a versioned kind-plus-frozen-executor-payload
contract through the shared approval-presentation helper; artifact content digests
inside those payloads are evidence fields, not the approval decision hash. `pr_merge`
freezes canonical execution semantics: an absent method is `squash`, and empty commit
title/message fields are omitted. Dashboard and mobile emitters send that hash, Slack
cards carry it in their interaction pointer, and the chat adapters reload the pending
record and attach the same canonical hash before resolving. Every decision surface
fails closed when a hash-bound approval's hash is absent or stale, and exact
payload approvals with missing or malformed payloads fail closed rather than bypassing
enforcement. Legacy cards without a hash are not migrated; they must be recreated as
fresh approvals. MCP exposure may also
be adapted into agent-tool/codemode surfaces under the same token scope and
principal ownership rules; that exposure is declared in `callers` rather than
implemented as a separate mutation path. `sandbox:exec` mutation tools return
only acknowledgements, so they cannot substitute for `runs:read` detail access.
Queue receipt keys are exact, encoded, and owner-scoped outside the legacy
`queue:` namespace; legacy receipts are compatibility input only when the
retained frozen approval independently proves the same queueing owner. Human
approval resolution is deliberately not projected into MCP or employee tools.

## Sandbox lane guarantees

- The sandbox starts only after approval.
- GitHub egress is refused until the approved repository scope exists.
- Tokens are scoped to the approved repository and never become general GitHub
  credentials inside the container.
- Model and subscription tokens are attached outside the container.
- Custom OpenAI-compatible endpoint keys are per-user secrets, encrypted at rest
  in AGENT_TOKENS under the connecting user's id and never returned by any API.
  The endpoint base URL is validated at connect time (https only, no userinfo,
  no query credentials, no loopback/private/local or IP-literal-internal targets,
  no encoded separators or dot segments, and no host reserved for Shiba's fixed
  provider, git, subscription, or control-plane lanes) and re-validated at every
  use. Queue time freezes connection id, label, normalized base URL, host, and
  path prefix onto the approved route; dispatch revalidates the frozen route
  against the stored connection and key, failing closed when either is gone or
  altered. The endpoint host enters a run's egress allowlist only from that
  frozen pin and can never replace a protected lane's outbound handler. The
  egress proxy rejects encoded path escapes before attaching the key as a bearer
  token, attaches it only for the run's initiating user, only within the pinned
  path prefix, and strips credential query parameters — other runs to the same
  host are denied. The container sees only the dummy key.
- Output archives are private. Owner-only access is minted when requested.
- Harness CLIs are execution tools inside the lane. They do not define workspace
  authority.

## External channel synchronization credentials

Slack channel and opt-in direct-message sync uses distinct Worker-only credential lanes. DM sync is off by default, requires an explicit per-member consent grant, stores each conversation in a private room visible only to that consenting Shiba member plus external-author projections, refuses later member/agent invitations into that mirror, and is fenced again while work is processed. Slack and Microsoft do not provide per-conversation OAuth grants, so Shiba enforces per-member access application-side and revocation pauses mirrors, clears delegated token material where supported, and blocks queued outbound operations; explicit reauthorization is renewed consent, resumes those mirrors, and preserves the stable encryption subject needed to open the resealed credential. Channel unlink/relink transitions likewise fence outbound writes and mutation application to the active room rather than stale mappings, while a relink into the same room retains update continuity. The workspace bot token remains encrypted in the Slack installation store and is used for reads/history only after the active-installation guard passes. A member reply-as-self token is a separate explicit OAuth grant, encrypted against the member account and Slack user identity, and is cleared on disconnect. Browser responses expose only metadata, state, digests, errors, and platform timestamps; they never expose bearer tokens, ciphertext, key material, or OAuth verifiers. Sync ingestion is a signature-authenticated ingress surface and does not inherit agent, coworker, approval, or sandbox authority. External messages become collaboration content only; they cannot start execution without the normal approval boundary. Installation or member-token revocation clears token material and blocks later ingest/outbound use. Outbound mirroring is limited to native human messages in linked rooms and never mirrors agent/system output. Teams sync uses the same separation: settings routes first enforce the configured native workspace binding, Microsoft Graph application credentials remain server-side subscription/read/hydration credentials, delegated member grants are encrypted with Teams-specific purposes, Graph clientState values are stored only as hashes, encrypted notification private keys never leave the Worker, and browser responses expose state and platform ids without tokens, ciphertext, clientState, certificate private keys, or OAuth verifier material.

## Employee platform additions

AI employees broaden the security model beyond the coding sandbox:

- employee profile/version must be pinned in the run envelope;
- tool policy must resolve before an integration action;
- app actions need receipts and idempotency behavior;
- artifact workspaces need private storage and provenance;
- browser profiles and shared computers need explicit grants and release;
- local machine execution must remain tied to the paired user/machine lane;
- outbound agent-host enrollment must bind the operator-approved owner, device key fingerprint, verification phrase, and selected folder roots; revocation must be authoritative for later polls and credential renewal;
- host folder grants are control-plane approval scope and daemon run-root placement checks, not an OS filesystem sandbox around the harness process;
- the optional Docker executor for non-personal local runs keeps model keys on the host-side egress proxy and gives containers only dummy keys, but its internal Docker network is a narrower boundary than Worker-mediated sandbox egress; it is not a claim of Cloudflare sandbox equivalence or LAN isolation;
- employee-to-employee execution remains disabled until the coordination gates
  in `docs/team-employee-coordination.md` pass.

### Routines that start without a person

An employee of a team can start saved work by itself (`team-routines.ts`). For such an employee, this is the only chat turn that no person
starts, so it has the least authority:

- the turn has no tool actor: no apps, no web, no files, and no other employee. Its result stays in Shiba;
- only an owner or admin can save, start or delete a routine. An API key can do none of it;
- before each run, Shiba checks that the employee is active and that the person who saved the routine is still
  an owner or admin. If not, it turns the routine off and says why;
- the kill switch, the company's own AI key and the daily limit of replies apply, as in a chat;
- everyone who can see the employee can read its routines and results.

Do not give this turn a tool actor without a new decision about approvals. Nobody is there to approve an action.

## Self-configuration receipts and undo

Employee tool levels still cannot weaken sandbox, publication, or external-write
approval requirements. A dashboard level change is itself a self-configuration
action: the backend returns a durable receipt containing the previous and new
level and a short-lived single-use undo token. Only the token hash is stored.
Undo restores exactly the previous level for up to ten minutes and requires the
same authenticated human employee-management authority as the original change.
It is a convenience for low-risk tool policy correction, not a way to recall an
action that already ran or to reverse an external effect.

## Labels on outside text

The result and error text of a connected app action reach the model inside the
`wrapUntrusted` envelope. Status fields stay outside it. Webhook bodies, signed,
batched or with a header secret, are escaped inside one `external_data` block. The block
cannot change tools, approvals or execution settings.

## Routine URL watch boundary

URL watches are unauthenticated Worker-side reads of configured public HTTPS
URLs. Userinfo credentials, fragments, localhost and IP-literal hosts, `.local`
and `.internal` names, redirects, and common credential-bearing query parameter
names are rejected. Response reads are bounded, redirected output is not
followed, and query strings are redacted before the URL enters model-visible
task text. Response bodies remain untrusted external data: they are escaped,
secret-scrubbed, and cannot alter tools, approval requirements, or execution
settings. The current guard validates URL syntax and blocked host forms; it is
not a DNS-resolution or egress firewall control. Command and script watches are
not implemented because arbitrary shell execution would need a separate
approval and sandbox design.

## Return targets

A caller-supplied return target (a sign-in `next`, a Better Auth
`callbackURL`, `errorCallbackURL`, `newUserCallbackURL` or `redirectTo`, a
desktop app path) passes `sameSitePath` in `@shiba/shared`. It accepts a
root-relative path or an absolute http(s) URL on the exact site origin, and
refuses `//host`, backslash forms, encoded `/`, `\` or `%` in the path,
control characters, credentials in the URL, and other schemes such as
`javascript:`. Better Auth trusts the loopback dev origins on every
deployment, so the Worker applies this check before Better Auth runs. Provider
OAuth callbacks are built from the request origin, never from request input.
Registered MCP client `redirect_uris` are cross-site by design and are matched
exactly against the client registration instead.

## Practical test

Before shipping a lane or integration, answer these questions in code or docs:

1. What exact approval starts it?
2. What authority does the approval freeze?
3. Where do credentials live, and where do they never appear?
4. What evidence proves the result?
5. How is cancellation propagated?
6. How are retries idempotent?
7. What external effect needs separate publication approval?
8. What is explicitly not enabled yet?

If an answer is missing, the feature is partial. Say that in the UI and docs
instead of treating a successful narrow path as production readiness.
