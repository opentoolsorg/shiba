# Channel parity verification matrix, 2026-11-28

Point-in-time evidence record for branch `devin/p20-verification-matrix`.
The audited implementation head was `c78fa5f9223508432e127230d1cb0499ab6e08d4`
(`fix: fail closed on chat dedupe outages`); this file and the small user-doc
corrections in the same branch do not change runtime behavior. The canonical
invariant owner remains `docs/architecture/channel-acceptance.md`.

This is not live channel acceptance. "External" below means a real deployment
plus real Slack, Discord, Teams, Telegram, email, Apple Shortcut, GitHub, model,
or Cloudflare resources. External rows are blocked only where they need an
authorized non-production tenant/account, operator secrets, or permission to
mutate those services; absence of that evidence is not itself a code failure.

## Evidence used

### Local validation run in this worktree

- `pnpm install --frozen-lockfile` completed successfully.
- Backend focused lane: `pnpm -C apps/backend exec vitest run test/channel-contract.test.ts test/channel-acceptance.test.ts test/email-tasks.test.ts test/telegram.test.ts test/discord.test.ts test/teams.test.ts test/slack-events.test.ts test/pr-publish-approval.test.ts test/pr-publish-orchestration.test.ts test/channel-output-delivery.test.ts` — **10 files, 342 tests passed**.
- Backend invariant lane: `pnpm -C apps/backend exec vitest run test/tradeoff-contracts.test.ts test/phase1-core-loop.integration.test.ts test/trigger.test.ts` — **3 files, 27 tests passed**.
- Existing durable-dedupe lane: `pnpm -C apps/backend exec vitest run test/automations-do-dedupe.test.ts` — **1 file, 7 tests passed**. These are the weaker current tests; they do not close the atomic-admission gap below.
- Frontend focused lane: `pnpm -C apps/frontend exec vitest run src/components/ChannelMatrix.test.tsx src/components/RunProgressCard.test.tsx src/components/DiffView.test.tsx` — **3 files, 25 tests passed**. Happy-dom printed abort-on-teardown noise after passing; no test failed.

These tests use signed fixtures, recording fakes, SQLite/D1 fakes, mock GitHub,
and local adapters. They prove code behavior at those boundaries, not vendor
delivery, real credential handling in a deployed Worker, or live user accounts.
`pnpm docs:check` passed with 0 errors and 4 pre-existing hints, and
`pnpm -C apps/web build` completed 105 pages. `pnpm docs:verify` verified the
product-contract links but then stopped because the repository-root `public/`
directory had not been assembled in this docs-only worktree.

### CI and browser evidence found for this stack

Shiba CI is deliberately label-gated: `build:validate` selects the core lanes,
`verify:shiba` selects the browser lane, and `ci:deferred` is an explicit browser
deferral (`.github/workflows/ci.yml:1-7`, `:93-147`, `:171-220`). No PR was opened
for this branch, so the exact audited head has no GitHub Actions CI result.

| Evidence | Result | What it does and does not prove |
| --- | --- | --- |
| [CI run 46152478227](https://github.com/opentoolsorg/shiba/actions/runs/46152478227), head `82963a9c` | `check` and `verify-shiba` success | `82963a9c` has the same tree as ancestor `9b851082`, so this covers the pre-dedupe-hardening channel stack. Browser evidence is the local Worker/mock-GitHub `core-loop-mock` journey with containers disabled, plus the employee CI journey. It is not a live channel or real sandbox proof. |
| [CI run 46155605418](https://github.com/opentoolsorg/shiba/actions/runs/46155605418), head `7e21e0ed` | `check` success; `verify-shiba` skipped | Covers the full serial test/build lane through the Slack/Discord dedupe-hardening ancestor. It does not browser-verify that head. The later `c78fa5f9` Teams/Telegram dedupe-outage change is outside this run. |
| [CI run 46159325981](https://github.com/opentoolsorg/shiba/actions/runs/46159325981), head `f7ecbe76` | `check` success; `verify-shiba` skipped | Important non-evidence for the audited head: `f7ecbe76` is **not** an ancestor of `c78fa5f9`. Its atomic-dedupe improvement and stronger dedupe test are absent here, so this success cannot be counted for the current branch. See the open gap below. |
| Workers Builds check [141071731882](https://github.com/opentoolsorg/shiba/runs/141071731882), head `c78fa5f9` | success | Cloudflare build/deployability signal only. It runs no Shiba test matrix and proves no channel behavior. |

## End-to-end verification matrix

Status meanings:

- **Proven** means the evidence in that column covers the behavior at the stated boundary.
- **Partial** means some but not all of the behavior or current head is covered.
- **None** means no evidence was found; it does not mean the behavior is broken.
- **Blocked** means evidence requires external authorization/resources outside this local lane.

| Behavior | Locally proven | CI-proven | Browser-proven | External status |
| --- | --- | --- | --- | --- |
| Approval-first execution: chat intake only mints a pending approval; no sandbox or execution starts before approval | Proven. The cross-channel matrix proves intake only posts `/api/runs` and queues nothing when no approval can be minted (`apps/backend/test/helpers/channel-acceptance.ts:327-390`); the core loop test is explicit (`apps/backend/test/phase1-core-loop.integration.test.ts:502-530`). | Proven through ancestor `7e21e0ed` in run 46155605418. | Partial. Run 46152478227 browser-rendered the approval card in the mock core loop and the agent-lifecycle journey used a real Approve click; with `VERIFY_USE_RUNS_API=1`, the core-loop run/publication decisions are API fixture decisions rather than channel button clicks. | Blocked for real channel-originated approvals: needs authorized non-production channel tenants, operator secrets, and permission to post/click/read back. |
| Credential isolation and repo-scoped GitHub egress | Proven. Model secrets remain `shiba-egress-placeholder` in sandbox input, and unscoped/out-of-scope GitHub traffic is refused (`apps/backend/test/tradeoff-contracts.test.ts:21-46`). | Proven through ancestor `7e21e0ed` in run 46155605418. | None for real credential attachment. The browser lane disables containers and uses mock/local boundaries. | Blocked for deployed proof: needs a real deployment, real provider tokens in the Worker egress proxy, a sandbox, and a scoped throwaway repository. |
| Separate immutable PR publication approval, scope pinning, and per-channel approver binding | Proven. The matrix refuses pending/rejected/executed/future/expired approvals, cross-channel approver prefixes, malformed pointers, oversized or wrong-scope proposals, and any GitHub call before a valid decision (`apps/backend/test/helpers/channel-acceptance.ts:305-324`, `:365-389`, `:436-478`). | Proven through ancestor `7e21e0ed` in run 46155605418. | Partial. The 46152478227 browser lane completed the mock publication flow, but publication approval was a guarded fixture API decision against mock GitHub, not a Slack/Discord/Teams/Telegram button click. | Blocked for live proof: needs a throwaway GitHub repository, real repo-scoped token, and real channel button decisions/read-backs. |
| Postback shape and bounds: exact repo/task/approval text, decision line, per-platform caps, no web/email/unknown-thread fallback | Proven in `apps/backend/test/helpers/channel-acceptance.ts:392-433`. | Proven through ancestor `7e21e0ed` in run 46155605418. | None. These are platform postback contracts, not dashboard rendering. | Blocked for vendor rendering/delivery proof on every real platform. |
| Transport authentication and parsing parity for Slack, Discord, Teams, and Telegram | Proven. `channel-contract.test.ts` exercises real signature/JWT fixtures, missing-secret 503s, unauthenticated/tampered refusal, malformed-payload non-throws, stable conversation keys, mentions, adapter credential absence, capabilities, and allowed egress hosts (`apps/backend/test/channel-contract.test.ts:28-323`). | Proven through ancestor `7e21e0ed` in run 46155605418. The c78 change did not alter transport verification/parsing. | None. | Blocked for live proof: real platform signing keys/JWKS rotation, endpoint delivery, tenant/app installation, and callback timing are outside local fixtures. |
| Lane replay handling and dedupe-backend outage behavior | Proven at the lane boundary. Each real webhook handler accepts one authenticated delivery, ignores the replay, refuses unauthenticated work before dispatch, and queues nothing when its dedupe dependency fails; the delivery remains retryable (`apps/backend/test/helpers/channel-acceptance.ts:207-241`, rows registered at `apps/backend/test/channel-acceptance.test.ts:426-432`). | Partial. Slack/Discord behavior is covered through `7e21e0ed`; Teams/Telegram's exact fail-closed outage behavior was added in `c78fa5f9`, which has no GitHub Actions run. | None. | Blocked for real redelivery proof: needs each platform's actual retry behavior against a deployed Worker while the Durable Object backend is healthy and degraded. Also see the atomic-admission gap below. |
| Durable cross-isolate dedupe admission | **Not proven; known gap.** Current `apps/backend/src/automations-do.ts:761-793` does a non-transactional `get` then `put` and truncates every key with `key.slice(0, 200)`. Concurrent first deliveries can therefore both pass admission, and distinct long keys sharing a 200-character prefix can collide. | Not proven for this head. Orphan commit `f7ecbe76` had a successful check run, but it is not an ancestor of the audited head. | None. | Not externally blocked: this is a local code/test gap that needs the atomic-admission slice restored or reimplemented, then CI. |
| Completed-output delivery to originating Slack/Discord/Telegram thread: hash-checked bytes, bounded size, exactly-once receipt, no cross-thread fallback | Proven in `apps/backend/test/channel-output-delivery.test.ts`, including same-length hash substitution, concurrent duplicate delivery, oversized files, uncertain upload outcome, wrong-team Slack credential refusal, and exact Telegram topic routing. | Proven through ancestor `7e21e0ed` in run 46155605418. | None for channel rendering. | Blocked for real upload/read-back proof: needs live workspace files plus Slack `files:write`, Discord attachments, and Telegram document delivery in authorized test places. |
| Slack lane: HMAC events/interactions, thread keys, approval cards, publication cards, history/uploads | Proven locally by the contract suite, acceptance row, Slack event/tests, and registry publication-card tests. | Proven through `7e21e0ed`; Slack implementation is unchanged between that ancestor and the audited head. | None for Slack. | Blocked: needs a non-production Slack workspace/app install, bot membership, signing secret/bot token/approver IDs, Access bypass, real mention/button traffic, and Slack API read-back. Managed OAuth installation is a separate live prerequisite. |
| Discord lane: Ed25519 interactions, command parsing, approval cards, publication cards, history/uploads | Proven locally by the contract suite, acceptance row, Discord lane tests, and registry publication-card tests. | Proven through `7e21e0ed`; Discord implementation is unchanged between that ancestor and the audited head. | None for Discord. | Blocked: needs a Discord developer application, public key/bot token, registered command, test guild/channel, real interaction delivery and button read-back. |
| Teams lane: Bot Connector JWT/serviceUrl validation, tenant/workspace binding, Adaptive Card approvals and publication | Proven locally with generated RS256 keys/JWKS fixture, D1 connection state, acceptance row, Teams worker tests, and the exact c78 dedupe-outage tests. | Partial. Transport/publication and lane behavior through `7e21e0ed` are CI-covered; the exact c78 dedupe-outage change is not. | None for Teams. | Blocked: needs a single-tenant Azure Bot, Entra app secret/tenant/user object IDs, Shiba workspace binding, custom Teams app install, signed installation/mention/action traffic, and Connector read-back. |
| Telegram lane: shared-secret webhook authentication, chat/topic keys, inline approvals, bounded publication callback pointers, document uploads | Proven locally by the contract suite, acceptance row, Telegram tests, and exact c78 dedupe-outage tests. | Partial. Transport/publication and lane behavior through `7e21e0ed` are CI-covered; the exact c78 dedupe-outage change is not. | None for Telegram. | Blocked: needs a BotFather bot, webhook registration with `secret_token`, test group/topic, real `/shiba` and callback-query traffic, and Telegram API read-back. |
| Email lane: first Cloudflare `Authentication-Results` header, DMARC plus SPF/DKIM, exact sender/mailbox allowlists, no email decisions, post-only threaded replies, publication linkage | Proven locally. Dedicated tests cover transport authentication, spoof/domain mismatch, quoted-history stripping, automated mail, sender/mailbox refusal, oversized input, decision refusal, `publishPullRequest: true`, and post-only adapter behavior (`apps/backend/test/email-tasks.test.ts`). The implementation contract is summarized in `apps/backend/src/email-tasks.ts:1-22`. | Proven through `7e21e0ed`; email implementation is unchanged between that ancestor and the audited head. | None for an email-originated flow. The dashboard approval card is only generically browser-covered. | Blocked: needs Cloudflare Email Routing, DNS/DMARC alignment, a registered mailbox, `SEND_EMAIL`, real allowed/spoofed/automated mail, and delivery/read-back. The decisive first Authentication-Results header is deployment-owned evidence that local fixtures cannot prove. |
| iOS/HTTP trigger lane: bearer-authenticated queue-only endpoint | Proven locally in `apps/backend/test/trigger.test.ts`: unset token 503, wrong/missing bearer 401, invalid input 400, exact `/api/runs` queue body, and orchestrator failure 502. | Proven through `7e21e0ed`. | Partial only for the later dashboard approval surface; no browser-driven Apple Shortcut exists. | Blocked: needs a real `TRIGGER_TOKEN`, Cloudflare Access bypass, an Apple Shortcut or equivalent client, and a human dashboard approval. |
| Omnichannel capability matrix on Integrations: six surfaces, honest implemented/partial/planned labels, no fake Live claims, setup links, backend limitation copy | Proven locally by `apps/frontend/src/components/ChannelMatrix.test.tsx`; static facts live in `apps/frontend/src/components/ChannelMatrix.tsx:50-121`. | Proven through `7e21e0ed` as part of the serial workspace test lane. | None found for the current matrix. Older Integrations browser evidence predates this matrix. | Live connection states are blocked per deployment: the UI correctly says "Not verified here" unless a real backend read reports a connection; proving each state needs the external channel/account evidence above. |

## External acceptance still required

A live acceptance pass should be run only in authorized non-production tenants
and should record negative and positive evidence, not just happy-path delivery:

1. **Slack**: signed mention and slash command; bad signature and missing-secret
   refusal; duplicate event/interaction delivery; non-approver button refusal;
   approver run approval; second publication approval; result/file read-back in
   the exact thread; no fallback to another channel.
2. **Discord**: signed command and component interaction; bad signature;
   duplicate interaction id; non-approver refusal; command in unmapped and
   mapped channels; second publication approval; result/file read-back.
3. **Teams**: signed mention/action with the real Bot Framework JWKS; wrong
   tenant/workspace and disabled-generation refusal; duplicate activity id;
   non-approver refusal; second Adaptive Card publication approval; Connector
   read-back.
4. **Telegram**: missing/wrong webhook secret; duplicate update id; group,
   direct-message, and forum-topic keys; non-approver callback refusal; second
   publication approval inside the same chat/topic; document upload read-back.
5. **Email**: DMARC-pass allowed sender; DMARC/SPF/DKIM failure and domain
   mismatch; automated mail; unlisted sender/mailbox; "approve" reply refusal;
   dashboard/Slack first approval; separate publication approval; threaded
   outbound reply through `SEND_EMAIL`.
6. **iOS/HTTP trigger**: wrong bearer refusal; correct bearer queues only;
   dashboard approval starts work; no approval or execution happens on the
   device.
7. **GitHub/publication**: after the second approval only, verify branch, commit,
   pull request, and file content on a throwaway repository; verify a rejection
   leaves the completed run unpublished.
8. **Deployment security**: verify real model/provider credentials are attached
   only by the Worker egress proxy, the sandbox sees placeholders, GitHub egress
   is limited to the approved repository path, and secrets do not appear in
   channel posts, browser bundles, logs, or uploaded artifacts.

## Remaining non-external gaps

- Restore or reimplement the atomic durable-dedupe admission slice before
  treating replay hardening as proven. The missing atomic slice is visible by
  comparing current `apps/backend/src/automations-do.ts:761-793` and
  `apps/backend/test/automations-do-dedupe.test.ts:30-113` with orphan commit
  `f7ecbe76` (`Make delivery dedupe admission atomic`): the current branch lacks
  the transaction, long-key/malformed-key regression test, and key length/control-character
  rejection. This is the highest-confidence correctness gap found in the audit.
- The exact audited head still needs a PR CI run with `build:validate`; use
  `verify:shiba` when browser validation is required, or explicitly choose
  `ci:deferred`. The Workers Builds success is not a substitute.
- No browser evidence currently covers the Integrations channel matrix itself,
  and no browser or fixture evidence can substitute for real platform button
  rendering and callback behavior.
- The CI browser lane sets `VERIFY_ENABLE_CONTAINERS=0`; it does not prove a real
  sandbox, real model execution, or credential attachment inside a deployed
  container.
