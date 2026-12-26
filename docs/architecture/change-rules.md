# Change rules and known gaps


New capability lands in one of four places, and the choice is not arbitrary:

| If the change is… | It belongs in | Because |
|---|---|---|
| A new way in (Slack, Teams, a webhook) | ingress + a lane module | every surface authenticates independently |
| A new agent CLI | `harness/` + Dockerfile + catalog | one image, per-run selection, per-harness egress |
| A new live coordination object | a new DO + a migration tag | DOs serialize live conversations, runs, sessions, and dispatch |
| A new model/provider | `model-connections` / AI Gateway | credentials stay at the egress boundary |
| A new shared workspace/domain record | D1 migration + owning control-plane module | shared durable facts need relational ownership and queries |
| A new execution lane | runtime adapter + approval/evidence contract | lanes differ in runtime, not in authority |

**The cost of adding harnesses is real and ongoing:** each one multiplies the
"a CLI changed its stream format" risk (`docs/plans/plan.md` §16). Treat format changes as
breaking, and pin versions. That is the real marginal cost of the
bring-your-own-agent differentiator, not the first adapter.

---

### Cron job queue rollout

The five-minute cron sends one message per queue-safe task to `shiba-jobs`; consumers run independently with three retries delayed by 60 seconds, up to ten messages per batch, and a `shiba-jobs-dlq`. The registry is `apps/backend/src/scheduled-jobs.ts`; existing claims and occurrence keys prevent duplicate provider reads and Slack sends. `automations.tick` stays inline: its load/dispatch/merge sequence has no tick-wide claim, so stable command IDs alone do not prove concurrent budget accounting safe.

The hosted installation needs `shiba-jobs` and `shiba-jobs-dlq` before the deploy that uses them. A self-host or preview deploy creates both queues. No D1 migration is needed.

Queues are optional at runtime: deployments without `JOBS_QUEUE` run each task inline, catching failures independently. To keep that mode on a non-Queues host, omit the jobs producer and consumer entries from its deploy config. A failed queue send is surfaced, not replayed inline, because a partial send may already have accepted jobs.

Rollback: pause the jobs consumer and let active invocations finish; drain or explicitly discard pending jobs before removing the producer/consumer config and `JOBS_QUEUE` binding (or reverting this change). The next cron resumes inline execution. Keep the queues and DLQ until outstanding messages have been inspected; do not replay stale DLQ messages blindly.



Optional operator observability lives in `apps/backend/src/observability.ts`:
Sentry envelopes, anonymous PostHog lifecycle events, OTLP/HTTP JSON delta
counters, and bounded redacted OTLP/JSON run traces. All are default-off and
explicitly configured through Worker env vars.
The authenticated dashboard relay accepts only enumerated events, never raw
errors or request context. No collector credentials enter browser bundles or
sandboxes. Run traces carry ids, hashes, statuses, names, counts and timing
only; they never carry prompts, task text, repository content, diffs, logs,
secrets, cookies or user identifiers. See [configuration](../../apps/web/src/content/docs/docs/configuration.md#optional-monitoring)
for the privacy contract, opt-ins and delivery limits. The inbound Sentry
automation webhook remains separate.

Not bugs — deliberate or inherited, recorded so they are not rediscovered:

- **`/mcp` OAuth is shipped but young.** `oauth-mcp.ts` serves RFC 8414 +
  RFC 9728 discovery, RFC 7591 dynamic registration, `authorize`+PKCE
  (S256 only), `token` exchange with rotating refresh, and `revoke` —
  static bearer tokens still work. The consent surface is new code, so
  treat its edge cases as under-probed rather than settled.
- **Live output has bounded replay.** Rooms persist accepted terminal, status, diff, and child frames. Expired cursors and lost container transport produce explicit gap or uncertainty indicators. Browser reconnect does not resume a lost CLI process.
- **GitHub is the only repo provider — by decision.** The approval gate is
  already provider-agnostic, so adding one later is a provider layer, not a
  redesign. Deferred until GitHub itself is proven live (`docs/plans/plan.md` §17.6).
- **Single deployment owner, not single-person use.** One installation is
  account-owned/self-hosted, while a workspace can have multiple members and
  employees. Do not confuse deployment tenancy with workspace collaboration.
  Changing deployment tenancy is a product decision before any code.
- **Historical specs are not current boundaries.** `spec/GOAL.md` describes the
  original coding-agent spine and is now marked historical. Use it for lane
  history, not for current product scope. `ARCHITECTURE.md` and
  `docs/product/ai-employees.md` own the current boundary.
- **`WORKER_HOSTNAME` empty disables PR screenshots.** Capture fails safe and
  never fails the run — correct failure mode, but T33 is silently dark on any
  deploy that has not set it.
- **`wrangler deploy --dry-run` needs a Docker daemon.** The `CLAUDE.md` gate
  is two-tier: typecheck/lint/test/build runs anywhere; the dry-run tier only
  where Docker is up.
- **No dated live acceptance.** Every capability above is verified by unit
  tests and a dry run, not a recorded cloud run. Until T10's acceptance — and
  the GitHub-specific T37–T39 — are in `docs/verification/verification.md`, the honest status
  stays "local prototype" (§17.9).

---


| To understand… | Read |
|---|---|
| the request pipeline | `apps/backend/src/index.ts` → `agents/orchestrator.ts` |
| how a run executes | `agents/opencode-agent.ts` → `harness/index.ts` → `harness/types.ts` |
| the security boundary | `egress.ts`, `sandbox.ts`, `security.ts` |
| state and persistence | the nine DO classes in §4 (`*-do.ts` plus the agent classes) |
| every ingress surface | `slack-routes.ts`, `chat-lane.ts`, `telegram.ts`, `discord.ts`, `email-handler.ts`, `email-tasks.ts` |
| what is planned and why | `docs/plans/plan.md` (§17 for parity roadmap, §4 for what was cut and why) |

**Do not enable `SHIBA_SCOPED_DO` for personal desktop pairing yet.** Several LocalDispatch callers still resolve the default owner mailbox (`local-routes.ts`, `computers-routes.ts`, `provider-sign-in.ts`) while scoped personal dispatch resolves the account owner, so flag-on daemon routing needs its own review first.

## Effect usage

The workspace catalog in `pnpm-workspace.yaml` pins the Effect 4 version. Use
Effect where it earns its place: retries, timeouts, cancellation, resource
cleanup, and parallel fan-out. Do not use it for simple reads or pure
functions — plain TypeScript stays the default.

The Promise boundary is `apps/backend/src/effect/runtime.ts`
(`runWorkerEffect`, `tryRunPromise`, `effectWithSignal`). Pass
`runWorkerEffect` a `signal` when a person can stop the work. Routes,
Durable Object methods, the frontend and `@shiba/sdk` stay Promise/plain-TS,
and no Effect type crosses into them.

`runWorkerEffect` converts all failures — tagged errors, defects and
interruption — into `RunFailure` using the existing `RunErrorCode` vocabulary.
The original error stays its `cause`, for the logs only. It can hold secrets, so
it is not enumerable. `obs/log.ts` writes only allowlisted diagnostic names and
codes, never its message, stack or arbitrary provider fields. Never send it to a person.

Rules for new Effect code:

- Read the installed source first (`apps/backend/node_modules/effect`, version
  4). Examples for version 2 or 3 are wrong here. `.agents/skills/effect/SKILL.md`
  is the checklist for this work.
- Give a reusable function a name: `Effect.fn("Preview.take")`. The log line
  `api_v1.unexpected_failure` shows these names in `operation`.
- Every retry has an end. Use `withRetry`, except when the service says how long
  to wait (Teams, Slack).
- Pass the stop signal to every wait that a person can stop.
- Keep an API handler thin: read the request, call one function, translate the
  error. The logic of `/api/v1` is plain TypeScript in `apps/backend/src/v1`, and
  Zod schemas there check the bodies.
- Do not wait in a test. Move the clock with `TestClock` from `effect/testing`
  (an Effect) or `vi.useFakeTimers()` (a Promise function).

Change old code to these rules only when you work there anyway.

The Effect seams are:

| Seam | What Effect does there |
|---|---|
| `packages/shared/src/api/v1` | the `/api/v1` contract: `HttpApi` groups and their schemas |
| `apps/backend/src/api/v1` | the thin handlers of that contract, built with `Layer` |
| `effect/runtime.ts`, `run-errors.ts` | the Promise boundary and the tagged run error |
| `sandbox/lifecycle.ts` | `acquireRelease` for containers. Only tests call it now; a live run cleans up in `executeDelegatedTask` |
| `preview/with-static-preview.ts` | the file server, port and browser of a preview, always closed |
| `harness/retry.ts` | the one retry law: capped exponential backoff with full jitter. `http-retry.ts` runs on it, so a new HTTP retry must not write its own wait formula |
| `agents/orchestrator.ts` (`executeDelegatedTask`) | the delegated run and its cancellation |
| `ai/ai-sdk-language-model.ts` | the Effect `LanguageModel` over the AI SDK, used by `side-question.ts` |
| `tools/video-gen.ts` | the wait for a paid video job, which a chat stop interrupts |
| `tools/chrome-browser.ts` | the wait for an action in the person's Chrome, which a chat stop cancels |
| `tools/ask-ui.ts` | the wait for the answer to a question, which a chat stop ends. The question stays open |
| `provider-oauth/antigravity.ts` | the wait for a new Google project at sign-in |

Two further seams use Effect Schema validation; see Schema libraries below.

Every acquired resource (containers, browser/computer sessions, stream
readers, permits) must use `acquireRelease` finalizers. Cancellation is not
rollback: an interrupted write or remote mutation is `outcome_unknown`, never
silently retried.

Dependencies belong to the request/invocation, built from `env` via `Layer`.
Never use a global `ManagedRuntime` that retains Worker request bindings, and
do not introduce `Layer`/`Context.Service` into a module with no injection need.

Suggested future seams: connector/MCP calls, computer-use and browser
sessions, and notification fan-out. `@effect/platform-*`
was removed as unused; do not reintroduce it without a real `Platform` consumer.

### Schema libraries

The rule is "zod 4 + Effect Schema for our code". zod 4 is the default for all
wire/shared contracts — HTTP routes, OpenAPI, `@shiba/sdk`, the frontend and
the rest of `packages/shared`. Effect Schema has two places: the `/api/v1`
contract in `packages/shared/src/api/v1`, and the Worker-boundary validation
seams where Effect pipelines consume decoded values,
`apps/backend/src/custom-agents-schema.ts` and `local-fleet-schema.ts`. These
two are deliberate (plan T52) — do not migrate them to zod.

Never introduce valibot into source code.
