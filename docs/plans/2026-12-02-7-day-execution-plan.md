# Shiba — 7-day execution plan (3–9 Dec 2026)

| | |
|---|---|
| **Window** | Thu 3 Dec → Wed 9 Dec 2026 (7 days, 1 buffer slot) |
| **Owner** | 1 senior engineer + N coding agents. Cards are dispatchable. |
| **Cadence** | One card = one branch = one PR, merged same day. |
| **Hard rule** | The approval gate is not negotiable. Pre-dispatch, hash-bound, human-only. No unattended runs, no "always allow", no MCP approve verb, no credential inside a container, no `SHIBA_*` default changes. |
| **Source of truth** | This file. If a fact here is wrong, fix it in the same PR as the code. |
| **Devin dispatch** | `docs/plans/2026-12-02-devin-7-day-dispatch.md` — the same week expressed as 24-hour sub-agent lanes with paste-ready tickets |

---

## 1. Verified starting position (live tree, 2 Dec 2026)

| # | Fact | Status | Evidence |
|---|---|---|---|
| 1 | `@shiba/selfhost` is unpublished | **True** — registry 404 | `packages/selfhost/package.json` `0.1.0`, `publishConfig.access: public`, no `private` |
| 2 | The publish pipeline already exists and has never run | **True** | `.github/workflows/release.yml:97-127` (pack, allowlist check, `npm publish --access public --provenance`, `NPM_TOKEN` at :101); `scripts/release.mjs:124-128` stamps the version |
| 3 | 0 tags, 0 releases | **True** | `git tag` → empty |
| 4 | A self-host smoke harness exists | **True** | `pnpm selfhost:smoke` → `scripts/self-hosting-smoke.mjs` |
| 5 | Node floor disagrees across 4 docs | **True** | `engines` = `>=22.23.4` (`package.json:96-98`); `self-hosting.md:20` correct; `local-development.md:6,39,105`, `deployment.md:12`, `remote-access-setup.md:192` say `22.13.0+` |
| 6 | The hero's primary action is not the product | **True** | `apps/web/src/pages/index.astro:93-94`; the only app link is nav "Open app" (`MarketingNav.astro:100,104`) |
| 7 | No recorded live end-to-end run | **True** | newest `docs/verification/verification.md` entries are 2026-11-01, each says no push/deploy/provider call/sandbox execution |
| 8 | Model egress runs in the Worker, never in the container | **True — the load-bearing architectural fact** | `apps/backend/src/egress.ts:1-4`: handlers "run in the Worker, not the container, so credentials are attached here and never reach repository processes" |
| 9 | Sandboxes that cannot enforce Worker egress need an explicit opt-in | **True** | `apps/backend/src/config/flags.ts:132` → `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS`, default `0`; `:110` `SHIBA_SANDBOX_EGRESS_ALLOWLIST` |
| 10 | Sandbox providers are pluggable and contract-tested | **True** | `packages/sandbox/src/{registry.ts,resolve.ts,contract-suite.ts}`, adapters: `cloudflare`, `docker-local`, `computesdk`, `e2b` |
| 11 | Rooms are hibernating Durable Objects; long jobs are Workflows | **True** | `conversation-room-do.ts`; `platform/workflows.ts:22,44,76` (SlackImport, AutomationRun, SlackMedia) |
| 12 | The shared computer is off and internet-free by design | **True** | `wrangler.jsonc:61` `SHIBA_SHARED_COMPUTER: "0"`; `computer-session.ts:72-74` and `adapters/sandbox/cloudflare/durable-object.ts:632,639` set `enableInternet: false` |
| 13 | 28 destinations in 5 areas, typed and test-covered | **True** | `apps/frontend/src/app-navigation.ts:37` (`APP_NAV_ITEMS`), `:85` (`APP_AREAS`), `app-navigation.test.ts` |
| 14 | Metering is prepaid-only | **True** | per-run debit ledger, Stripe top-ups, no plans/seats/caps |

**What this changes:**

1. The front door is **hours**, not a project. Publish is a token plus one workflow run; the pack allowlist and provenance already exist.
2. The egress claim has a **provider constraint**, and it changes the plan's fallback. If the Cloudflare container can't bind on D5, falling back to `docker-local` requires `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1` (`flags.ts:132`) — which means that run **cannot** claim edge-enforced egress. The run doc must then say "egress not edge-enforced on this provider", or the week produces a dishonest artifact. That is the single most important correction in this file.
3. Docs drift is a **test problem**: four files disagree with `engines`, so fix four files and add a check.

---

## 2. Architecture decisions for the week (ADR)

Each decision is binding for the week. An agent that needs to violate one stops and comments instead.

### ADR-1 — Approval stays pre-dispatch and hash-bound
- **Context:** the product's only unduplicated claim. Approval binds a frozen input hash to actor, target and action; nothing dispatches before it.
- **Decision:** no card in this plan adds an approval bypass, a "remember this" path, or an approve verb over MCP. Retries and mutations need a new approval; a mutated input must fail the hash comparison (`parent-execution-recovery.ts:35-38` shows the comparison shape).
- **Consequence:** automation stays "queue run → pending approval" forever this week. That is the feature.
- **Forbids:** auto-approve rules, unattended field, approval reuse, post-hoc approval.

### ADR-2 — Model traffic exits through the Worker, never the container
- **Context:** credentials must never be reachable by repo-authored code.
- **Decision:** all provider calls go through `egress.ts` handlers; the container gets no provider key, no gateway token. `enableInternet: false` stays for the computer path.
- **Consequence:** the live test suite must *prove absence* of credentials inside the sandbox (grep for the key prefix), not merely prove the call worked.
- **Forbids:** passing `AI_GATEWAY_TOKEN`, `OPENAI_API_KEY`, `GITHUB_TOKEN` into sandbox env for convenience. `SHIBA_SANDBOX_ENV_PASSTHROUGH` is non-secret only (`flags.ts:117`).

### ADR-3 — The proof run pins the `cloudflare` sandbox provider
- **Context:** egress enforcement is a provider capability; `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS` exists because docker-local and some hosted providers can't enforce it (`flags.ts:132`).
- **Decision:** D5–D6 run on `SHIBA_SANDBOX_PROVIDER=cloudflare`. If it cannot bind, the fallback is allowed **only** with a written downgrade in the run doc: provider, why, which claims no longer hold.
- **Consequence:** the "credentials never enter the container" and "egress narrowed per run" claims are tied to this provider choice, and the doc must state the tie.
- **Forbids:** silently switching providers to make a test green.

### ADR-4 — Rooms own presence and claims; Workflows own long jobs
- **Context:** `conversation-room-do.ts` is a hibernating DO with presence and a 60s TTL; `platform/workflows.ts` holds SlackImport, AutomationRun and SlackMedia.
- **Decision:** agent presence this week is **not** rewritten (out of scope), but any presence value the plan touches must be read from the DO, never inferred from handoffs in the UI.
- **Consequence:** a workflow never becomes the approval boundary; approvals stay in the request path.
- **Forbids:** adding a presence write on keystroke (wakes the DO and bills for it).

### ADR-5 — Prepaid ledger is the only metering model this week
- **Decision:** the pricing page is generated from the ledger constants; no plans, seats, allowances, rollover or caps.
- **Consequence:** every published number needs a `file:line` behind it, and the cost table in the run doc comes from real ledger rows.
- **Forbids:** invented tiers to look like competitors.

### ADR-6 — Navigation is a typed union, so a "6 destinations" claim must be test-enforced
- **Context:** `AppNavView` is a union; `areaForView()` throws on unmapped views; tests iterate `APP_NAV_ITEMS`.
- **Decision:** the IA collapse is out of scope this week, but no new destination may be added, and any card touching navigation must keep `pnpm typecheck` and the nav tests green.
- **Consequence:** "28 → 6" is a two-week job (308s, command-palette pruning, presence), not a Friday task. This week's only navigation change is the CTA label consistency (D4).
- **Forbids:** a partial rail change that leaves two navigations live.

### ADR-7 — Channel capability is declared, not implied
- **Decision:** any channel statement shipped this week must match adapter declarations (`post/edit/react/upload/download/history/recent/authorName/placeName`). Teams is post/edit/download; Telegram has no history; Email is post-only.
- **Consequence:** copy is generated from declarations, and refusals are quoted verbatim.
- **Forbids:** "works with Teams" without the qualifier.

### ADR-8 — License: decide, do not migrate
- **Decision:** record the call and its revisit trigger in writing on D7. AGPL-3.0-only stays for the week.
- **Consequence:** no relicensing PR mid-proof; the trigger is a number or an event, not a feeling.

---

## 3. Definition of done (D7 gate, four checks, each with a number)

1. **Install:** `npx --yes @shiba/selfhost@latest --plan` succeeds from an empty dir on a machine that never saw the repo; documented path reaches a first approval card in **≤ 20 min, ≤ 6 typed commands**.
2. **Docs truth:** `grep -rn "22\.13" apps/web/src/content/docs/docs` returns nothing, and `pnpm check:ci` fails if a doc drifts.
3. **Proof:** one dated run doc — model call → frozen approval hash → container execution → GitHub PR — with a video, a refused mutated input, zero credential hits inside the sandbox, and **a second person reproducing it**.
4. **Front door:** exactly one primary CTA, it resolves to `app.tryshiba.dev`; three above-fold claims, each linking to its artifact; `/pricing` numbers each trace to `file:line`.

---

## 4. Live-test matrix

Every test is run against a real deployment, not a mock. `L` = local only allowed; `P` = production/staging required.

| ID | Day | Test | Env | Command / action | Expected | Artifact |
|---|---|---|---|---|---|---|
| LT-1 | D1 | Published artifact resolves | P | `curl -s -o /dev/null -w "%{http_code}" https://registry.npmjs.org/@shiba%2Fselfhost` | `200` | PR body |
| LT-2 | D1 | Installer plans from empty dir | P | `mkdir /tmp/e && cd /tmp/e && npx --yes @shiba/selfhost@latest --plan` | plan printed, no repo needed | `docs/verification/install-2026-12-03.md` |
| LT-3 | D2 | Clean-machine install | P | follow `self-hosting` on a fresh account | first approval card reached; time recorded | timing table in same doc |
| LT-4 | D3 | Bootstrap idempotency | P | `pnpm bootstrap` twice | second run no-ops, no duplicate KV/D1 | terminal capture |
| LT-5 | D3 | Drift check fails closed | L | edit a doc to `22.13.0`, `pnpm check:ci` | non-zero + `file:line` named | CI log |
| LT-6 | D4 | Hero CTA enters product | P | open `/` at 390 and 1440, click primary | lands on `app.tryshiba.dev`; one primary CTA | screenshots ×2 |
| LT-7 | D4 | Pricing traces to code | L | `grep` each published number | every number maps to `file:line` | PR table |
| LT-8 | D5 | Deploy is green and boots | P | CI deploy run; `wrangler tail` | deploy green; boot log lines | tail capture |
| LT-9 | D5 | Container binding resolves | P | dispatch a trivial tool call | capsule returned, not a 500 | `live-stack-2026-12-07.md` |
| LT-10 | D5 | Egress narrowing is real | P | call an allowlisted host, then a non-allowlisted one | 200 then refusal logged | `live-model-2026-12-07.md` |
| LT-11 | D5 | Credentials absent inside sandbox | P | `env` inside sandbox, `grep` for key prefix | zero hits | same doc |
| LT-12 | D6 | Lease kill fails closed | P | kill lease mid-run | recorded failure reason, no silent retry | `container-exec-2026-12-08.md` |
| LT-13 | D6 | Mutated input refused | P | approve, then replay with one changed char | hash-mismatch refusal | `github-effect-2026-12-08.md` |
| LT-14 | D6 | PR exists, ordering proven | P | inspect logs with ms timestamps | PR URL + no dispatch before approval | same doc |
| LT-15 | D6 | Chained journey ×2 | P | run the full journey twice | same artifact shape, different ids | bundle diff |
| LT-16 | D7 | Independent reproduction | P | second person follows the run doc | reaches a PR unaided; duration recorded | run doc |

**Live-test discipline:** every P test records the deployment name, commit SHA, and the exact flag values in force. A test that can't name its commit is a screenshot, not evidence.

---

## 5. Day cards

Session order per day: **human-only task first** (token, account, recording), then agent cards, then the live test that proves the day.

### Day 1 · Thu 3 Dec — Publish the installer

**D1-T1 — Publish `@shiba/selfhost@0.1.0`** · owner **human** · blocks D1-T2, D2-T1
- Account: npm automation token, publish rights on `@shiba`; repo secret `NPM_TOKEN` (`release.yml:101`).
- Action: **Actions → Release**, `version=0.1.0`, `channel=stable`. Pipeline stamps `CHANGELOG.md`, root `package.json`, `packages/selfhost/package.json` (`release.mjs:124-128`), tags, releases, uploads the source tarball + `.sha256`, publishes with provenance.
- Acceptance: `git tag` lists `v0.1.0`; registry returns 200; release page shows a copy-pasteable install line.
- Trap: the workflow commits the stamped version back to `main`. Branch protection that blocks the bot kills the run **after** tagging — check rules before pressing Run.
- Fallback: `cd packages/selfhost && npm publish --access public` once, then repair CI. Record which path was used in the run doc.
- Rollback: `npm unpublish @shiba/selfhost@0.1.0` within 72h if the artifact is wrong; delete the tag.

**D1-T2 — Verify the artifact, not the pipeline** · owner agent · depends D1-T1
- Files: `docs/verification/install-2026-12-03.md`
- Steps: `npx --yes @shiba/selfhost@latest --plan` from an empty dir → `--dir /tmp/shiba-probe` → open `node_modules/@shiba/selfhost/lib/release-manifest.json`, check `url`/`sha256`/`version` → `pnpm selfhost:smoke`.
- Acceptance: `--plan` exits 0 with a plan; manifest `version == 0.1.0`; `url` points at the tag just cut; smoke passes.
- Guardrails: don't edit the CLI to make it plan; don't hand-edit the manifest.
- Commit: `d1(release): verify the published installer end to end`

**Live tests:** LT-1, LT-2.

---

### Day 2 · Fri 4 Dec — Docs truth and a clean-machine rehearsal

**D2-T1 — One Node floor** · owner agent · docs-only
- Files: `apps/web/src/content/docs/docs/local-development.md:6,39,105`, `deployment.md:12`, `remote-access-setup.md:192`
- Steps: `22.13.0+` → `22.23.4+` in all five mentions; sweep for pnpm/Docker/wrangler version claims in the same pass.
- Acceptance: `grep -rn "22\.13" apps/web/src/content/docs/docs` → empty; `pnpm docs:check` green.
- Guardrails: don't touch `engines`, don't touch `self-hosting.md:20` (already right).
- Commit: `d2(docs): align the Node floor with package.json engines`

**D2-T2 — Make drift impossible** · owner agent · depends D2-T1
- Files: `scripts/check-node-docs.mjs` (new), `package.json` (`check:ci`)
- Steps: read `engines.node`; scan `apps/web/src/content/docs/docs/*.md` for `Node(.js)? <semver>`; exit non-zero naming `file:line`; add a fixture self-test that mutates a doc and expects failure.
- Acceptance: `pnpm check:ci` green; hand-edit one doc to `22.13.0` → script fails and names that file:line; revert.
- Guardrails: don't loosen the regex; don't exclude files to pass.
- Commit: `d2(chore): fail CI when docs disagree with engines.node`

**D2-T3 — Clean-machine rehearsal** · owner **human** + agent · depends D1-T2
- Environment: fresh user account or fresh machine; no pnpm store, no `~/.wrangler`, no `~/.config/.wrangler`, no `~/.shiba`, no Docker images.
- Steps: follow the self-hosting doc with a stopwatch; log every command, error, and per-step seconds; fix the top three blockers; number the rest as tickets.
- Acceptance: LT-3 passes — first approval card reached from that install; the doc has a numbered failure list and a timing table.
- Trap: your own caches. `~/.wrangler` alone will make you skip the Access step and think the doc works.
- Commit: `d2(docs): clean-machine install rehearsal and the three fixes it forced`

**Live tests:** LT-3.

---

### Day 3 · Sat 5 Dec — One command, measured

**D3-T1 — Idempotent bootstrap + dry run** · owner agent · depends D2-T3
- Files: `scripts/setup.mjs`, `apps/web/src/content/docs/docs/self-hosting.md`
- Steps: move D1 create/apply, KV/R2/Vectorize creation, Access app, AI Gateway binding into the script with existence checks; add `--dry-run` that prints every resource and creates nothing; make Docker optional in the documented path and state what is lost (no code execution) vs kept (chat, approvals, planning).
- Acceptance: LT-4 — a second `pnpm bootstrap` succeeds unchanged; `--dry-run` prints resources and mutates nothing; clean machine → running worker in ≤ 6 typed commands.
- Guardrails: no secrets written to disk; no `--force` that skips checks; keep `SHIBA_SHARED_COMPUTER` untouched.
- Commit: `d3(chore): one-command idempotent bootstrap with a dry run`

**D3-T2 — Prerequisites that stop scaring people** · owner agent · serialize after D3-T1 (same file)
- Files: `self-hosting.md`
- Steps: rewrite the table into **required** (Node 22.23.4+, pnpm 10, Workers Paid), **created by bootstrap** (the eight Cloudflare products), **optional** (Docker, AI Gateway BYOK, GitHub PAT, Access); make the command block match D3-T1's verified sequence byte for byte.
- Acceptance: `pnpm docs:check` green; the doc's commands are the ones that passed LT-3/LT-4.
- Commit: `d3(docs): split prerequisites into required, automated, optional`

**D3-T3 — Measure the install** · owner human + agent
- Steps: three timed runs, `npx` → first approval card, on a clean Mac with Workers Paid; per-step breakdown; fix the step > 40% of total or ticket it with a reason.
- Acceptance: median recorded; if ≤ 20 min it may be published, otherwise it stays internal until fixed.
- Evidence: `docs/verification/install-2026-12-05.md`.
- Trap: Workers Paid provisioning usually dominates. It is not code — say so rather than blaming the toolchain.

**Live tests:** LT-4, LT-5.

---

### Day 4 · Sun 6 Dec — The front door sells the proof

**D4-T1 — Hero enters the product** · owner agent
- Files: `apps/web/src/pages/index.astro:93-94`, `apps/web/src/components/marketing/MarketingNav.astro:100,104`
- Steps: primary CTA → `https://app.tryshiba.dev/tasks/`; secondary → `/docs/self-hosting/`; tertiary → GitHub; embed the 25s tour above the fold (poster, muted, captions, click-to-play); **one label for one destination** across hero, nav and docs.
- Acceptance: LT-6 — one primary CTA at 390 and 1440, resolves to the app, video plays inline, no CLS.
- Guardrails: don't rename the app route; don't add a second product link that competes with the primary.
- Commit: `d4(web): make the primary CTA enter the app, embed the tour`

**D4-T2 — Pricing from the ledger** · owner agent · parallel-safe
- Files: new `/pricing` route + nav entry (do not add a top-level nav destination — link from the footer and hero secondary)
- Steps: read the top-up bounds and the debit ledger constants; write only those numbers; state what a credit buys (one run, debited by run, refundable, no rollover).
- Acceptance: LT-7 — every published figure maps to `file:line` in the PR body; zero "coming soon"/"contact sales" rows.
- Commit: `d4(web): add pricing page built from the debit ledger constants`

**D4-T3 — Status + changelog** · owner agent · parallel-safe
- Steps: `/status` static and honest ("deployed prototype" until D7 proves otherwise); `/changelog` generated from releases with v0.1.0 as the first entry.
- Acceptance: both build; changelog shows v0.1.0 + release date; no fabricated uptime percentage.
- Commit: `d4(web): add honest status and release-generated changelog`

**Live tests:** LT-6, LT-7.

---

### Day 5 · Mon 7 Dec — Live stack, first real call

**D5-T1 — Deploy the real stack** · owner **human** + agent
- Account: Workers Paid, Cloudflare Access app, AI Gateway, one GitHub PAT scoped to a scratch repo (contents + pull requests only).
- Steps: deploy via `pnpm deploy:alchemy` or `.github/workflows/deploy-worker.yml` — never by hand; bind D1 (migrations applied), R2, KV, Vectorize, AI Gateway, `Sandbox` image from `build-sandbox-image.yml`; confirm the container binding at `wrangler.jsonc:285`; set `INTERNAL_SIGNING_KEY` ≥ 32 chars; **pin `SHIBA_SANDBOX_PROVIDER=cloudflare`** (ADR-3) and keep `SHIBA_SHARED_COMPUTER=0`.
- Acceptance: LT-8, LT-9 — CI deploy green; `wrangler tail` shows boot; a trivial tool call returns a capsule rather than a 500.
- Evidence: `docs/verification/live-stack-2026-12-07.md` — one row per service, each with the command that proved it, plus commit SHA and flag values.
- Trap: a PAT in Worker secrets is a live credential. Record its rotation date in the same doc.
- Commit: `d5(ops): deployed live stack pinned to the cloudflare sandbox provider`

**D5-T2 — First live model call, with the refusal** · owner agent · depends D5-T1
- Steps: one brief that needs a model call; capture request id, gateway route, token counts; capture the per-run egress allowlist; call a **non-allowlisted** host and capture the refusal; dump `env` inside the sandbox and grep for the key prefix.
- Acceptance: LT-10 + LT-11 in one artifact — id, narrowed hosts, a refusal, zero credential hits, and the ledger debit row.
- Guardrails: never widen the allowlist to make the test pass; never export provider env into the sandbox.
- Commit: `d5(proof): live model call with egress narrowing and credential-absence evidence`

**Live tests:** LT-8, LT-9, LT-10, LT-11.

---

### Day 6 · Tue 8 Dec — Real effects

**D6-T1 — Container execution + fail-closed kill** · owner agent
- Steps: dispatch a sandbox-requiring tool call; capture the signed capsule (signature, actor, target, action, hash), lease id + TTL, command, exit code, cold-start ms; kill the lease mid-run once.
- Acceptance: LT-12 — capsule + lease + output in one bundle; the kill yields a recorded failure reason and no retry.
- Trap: a retried dispatch double-executes. Confirm the per-(room, message, slot) claim in `collaboration-reply-claims.ts` also covers a straight run.
- Commit: `d6(proof): signed capsule execution and fail-closed lease kill`

**D6-T2 — PR bound to the approval, and the mutation refusal** · owner agent
- Steps: approve the frozen input; capture approval id + `input_hash`; open a PR on the scratch repo; capture number/URL/SHA; replay with one mutated character and capture the hash-mismatch refusal (`parent-execution-recovery.ts:35-38`); export logs with millisecond timestamps showing no clone/container/API call before approval.
- Acceptance: LT-13 + LT-14 — PR URL, hash, refusal, and ordering proof in one doc.
- Commit: `d6(proof): approval-bound GitHub effect with mutation refusal`

**D6-T3 — One journey, twice** · owner agent · depends D6-T1, D6-T2
- Steps: chain brief → plan → approval → container → PR → evidence bundle under one run id; delete every manual step; delete every re-trigger path that skips a new approval; run twice; diff the bundles' shapes; fix state leakage (cached token, leftover branch).
- Acceptance: LT-15 — two runs, same shape, one approval each, zero manual steps between approval and PR.
- Commit: `d6(proof): single chained journey, reproducible twice`

**Live tests:** LT-12, LT-13, LT-14, LT-15.

---

### Day 7 · Wed 9 Dec — Publish the proof

**D7-T1 — Record and document** · owner **human** + agent
- Steps: 90–120s recording — pending card with the frozen input → approve → container → PR; **no cuts across the approval boundary**, visible clock; write `docs/verification/2026-12-09-live-run.md` from Appendix B, including what remains unverified and the provider/egress caveat if any (ADR-3).
- Acceptance: LT-16 — a second person reaches a PR from the doc alone, duration recorded; the PR URL in the video matches the committed artifact.
- Trap: a sped-up or cut video reads as fake to exactly the audience you want to convince.
- Commit: `d7(docs): live run evidence with video, hashes, and limits`

**D7-T2 — Claims that point at artifacts** · owner agent
- Steps: three above-fold claims, each linked — pre-dispatch frozen approval → run-doc hash + video timestamp; self-hosted in your Cloudflare account → install path + tarball sha256; multiplayer across Slack/Teams/web → exact capability statements backed by adapter declarations (ADR-7); delete every claim without a link; replace the README line "No live end-to-end cloud run is claimed." with a scoped claim + link.
- Acceptance: three claims, three links, zero unsupported claims; README diff shown.
- Commit: `d7(web): tie above-fold claims to their evidence`

**D7-T3 — Gate and license call** · owner human
- Steps: run the four DoD checks; record each with its number; append the verification entry in the existing style; make the license call and write the trigger ("revisit when a corporate design partner is blocked by §13, or when a competition requires MIT/Apache").
- Acceptance: four pass/fail rows with numbers; license decision + trigger committed; what was cut listed.
- Evidence: `docs/verification/2026-12-09-week-gate.md`.

**Live tests:** LT-16.

---

## 6. Parallelisation (multiple agents)

| Safe in parallel | Must serialize |
|---|---|
| D4-T1 · D4-T2 · D4-T3 (different files) | D2-T1 → D2-T2 (the check must see fixed docs) |
| D3-T1 code vs D4-x marketing | D3-T1 vs D3-T2 (same `self-hosting.md`) |
| Any docs card vs any `apps/backend` card | D6-T1 → D6-T2 → D6-T3 (shared run state + scratch repo) |
| D5-T2 evidence writing vs D4-x | Any nav change with any `app.tsx` change |

Contention: the same doc file, the same D1 migration, the same scratch repo, and `package.json` scripts — assign **all** script additions to one card (D2-T2) to avoid three-way conflicts.

---

## 7. Cut order when the week slips

1. `D4-T3` (status/changelog) — no claim depends on it.
2. `D3-T3` (timing) — useful only once the install is stable.
3. `D4-T2` (pricing) — the gate does not require it.
4. `D5-T2` credential-absence capture — **do not cut**; it is half the differentiator.

Never cut: `D1-T1`, `D1-T2`, `D2-T1`, `D2-T2`, `D6-T1..T3`, `D7-T1`. Those are the two claims the product rests on: you can install it, and the gate actually holds.

---

## 8. Website — seven changes, with the reason

| # | Change | Why | Where |
|---|---|---|---|
| 1 | Primary CTA enters the product; self-host secondary | Today neither hero button shows the product; the only app link is a nav item | `index.astro:93-94` |
| 2 | The gate gets a hash and a timestamp above the fold | "Approved before it runs — here is the hash" is the claim no competitor can copy | hero + run doc |
| 3 | Install line on the landing page | A technical buyer decides in 15 seconds whether this is real | second screen |
| 4 | Real prepaid prices, no tiers | Seat-based competitors can't match per-run debit; invented tiers erase the difference | `/pricing` |
| 5 | Capability matrix over "works with Slack/Teams/web" | Naming the gap buys more trust than implying parity | `/docs/channels` |
| 6 | "What this does not do" | No preserved logins, no unattended approvals, no SSO. Highest-trust block on any page, free to write | below pricing |
| 7 | One label per destination | "Open app" in nav + "Self-host" in hero reads as two products | nav + hero + docs |

Send the new site URL and the repo it builds from, and this list becomes a diff against the live page: CTA hierarchy, above-fold claims, copy, and whether the install command on it resolves.

---

## 9. Freeze list (with triggers, not vibes)

| Frozen | Trigger to unfreeze |
|---|---|
| Persistent computer with preserved logins | Reframe instead (D7). No date — it is the differentiator |
| Teams history/upload parity | After the proof run is public and a Teams user asks |
| IA collapse 28 → 6 | Next week, as its own 10-day block with 308s and palette pruning |
| Plans, seats, allowances | First design partner asks for committed spend |
| License migration | The recorded trigger from D7-T3 |
| Auto-approve / "always allow" | Never |

---

## Appendix A — live-run evidence template

```md
# Live run — <date> — <shape>

## Environment
- Worker: <name>  Account: <id>  Commit: <sha>
- Provider: SHIBA_SANDBOX_PROVIDER=<cloudflare>  Egress enforced: <yes|no + reason>
- Flags: SHIBA_SHARED_COMPUTER=<v> SHIBA_ROUTER_CLASSIFY=<v> SHIBA_SANDBOX_EGRESS_ALLOWLIST=<v>

## Approval
- Approval id: <id>  input_hash: <hash>  Actor: <user>  Target: <repo#branch>  Action: <tool>
- Approved at: <ts.ms>  Dispatched at: <ts.ms>   (approval MUST precede dispatch)

## Execution
- Capsule: <sig id>  Lease: <id> TTL <n>s  Cold start: <ms>  Exit: <code>
- Egress allowlist: <hosts>  Refused host: <host + status>
- Credential absence: <grep result: 0 hits for prefix>
- Model: request <id>, <in>/<out> tok, $<cost>

## Effect
- PR: <url>  Commit: <sha>  Branch: <name>

## Cost
- Ledger row: <id>  Total: $<amount>

## Reproduced
- By: <name>  At: <ts>  Duration: <min>  Doc fixes needed: <n>

## Not verified
- <Teams publish, preserved logins, multi-tenant load, egress caveat if any>
```

---

## Appendix B — command recipes

| Purpose | Command |
|---|---|
| Release | **Actions → Release** (`version`, `channel`); preview: `node scripts/release.mjs plan 0.1.0 stable` |
| Installer smoke | `pnpm selfhost:smoke` |
| Bootstrap | `pnpm bootstrap` (→ `scripts/setup.mjs`); `--dry-run` first |
| Deploy | `pnpm deploy:alchemy` (→ `scripts/deploy.mjs`) |
| Live provider tests | `pnpm test:live` |
| Acceptance suite | `pnpm test:acceptance` |
| Route drift | `pnpm routes:check` / `pnpm routes:generate` |
| Docs checks | `pnpm docs:check` |
| CI parity | `pnpm typecheck && pnpm lint && pnpm lint:imports && pnpm check:ci && pnpm build && pnpm test:built && pnpm check:deploy` |
| Tail a deploy | `wrangler tail --config apps/backend/wrangler.jsonc` |

---

## Appendix C — env/flags in force during the proof

| Flag | Value | Why it matters |
|---|---|---|
| `SHIBA_SANDBOX_PROVIDER` | `cloudflare` | Only this provider enforces Worker egress (ADR-3) |
| `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS` | `0` | If `1`, the egress claim is void for that run |
| `SHIBA_SANDBOX_EGRESS_ALLOWLIST` | pinned hosts | Per-run narrowing evidence (LT-10) |
| `SHIBA_SHARED_COMPUTER` | `0` | Preserved-login refusal stays intact |
| `SHIBA_ROUTER_CLASSIFY` | as configured | Ambiguous-routing card behaviour |
| `INTERNAL_SIGNING_KEY` | ≥ 32 chars | Capsule signing |
