# Devin dispatch — 7 days × 24 hours, sub-agent lanes

Companion to `docs/plans/2026-12-02-7-day-execution-plan.md`. That file says **what** is true at the end of each day; this file says **how a fleet of sub-agents gets there in a 24-hour window**: lanes, budgets, prompts, merge order, and stop conditions.

| | |
|---|---|
| **Goal** | A stranger can install Shiba from npm and watch one recorded, reproduced run where a frozen approval precedes a real container execution and a real GitHub PR. |
| **Budget** | 7 calendar days × 24 h. Agent-parallel, human-gated. |
| **Hard limit** | The approval gate is pre-dispatch and hash-bound. No lane may add an auto-approve path, an approve-over-MCP verb, approval reuse, or a credential inside a container. A lane that needs one has misread its ticket. |
| **Second limit** | This week compresses the 30-day plan's **Block 1 (install) and Block 2 (proof)**. Block 3 — 28 → 6 destinations, presence rewrite, route retirement — is **not in scope** and must not be attempted. Half of it ships two navigations. |
| **Third limit** | Nothing is claimed before it is measured. Every number that lands on the site has a run doc or a ledger row behind it. |
| **Day files** | `docs/plans/devin-week/` — one self-contained file per day (start state, lanes, tickets, 24 h clock, verification, failure playbook, handoff). Hand a session one file, not the folder. |

---

## 1. Kickoff prompt (paste this into Devin once)

```
You are executing docs/plans/2026-12-02-devin-7-day-dispatch.md in repo opentoolsorg/shiba.

Operating model:
- One lane = one sub-agent = one git worktree = one branch = one PR. Never two lanes in one branch.
- Read the lane's ticket before writing code. Its acceptance is a command with an expected output; "implemented" is not acceptance.
- Run only the scoped tests for your lane during the day; the full suite runs once at integration.
- Stop and ask the human when: you need the npm token, the Cloudflare account, the GitHub PAT, a recording, or anything in the "never" list. Name exactly which one.
- Never touch: approval creation, dispatch ordering, SHIBA_* flag defaults, SHIBA_SHARED_COMPUTER.
- Post a status line at the end of each 8-hour block: lane id, branch, PR, what passed, what is blocked, minutes used.

Report at the end of each day with the day's exit criteria marked pass/fail and the evidence path for each.
```

---

## 2. Operating model

### Lanes

| Term | Meaning |
|---|---|
| **Lane** | One sub-agent, one worktree, one branch, one PR, one acceptance command. |
| **Day** | Up to 5 lanes. Day is done when its exit criteria pass, not when lanes finish. |
| **Human gate** | Work only a person can do: npm publish token, Cloudflare Workers Paid, GitHub PAT, screen recording, final DoD verdict. A lane blocks, it does not improvise. |
| **Integration window** | The last 6 h of each day: merge lanes in the stated order, run the full gate once, record the day's evidence. |

### Branches and worktrees

```bash
git fetch origin main
git worktree add ../shiba-d3-l1 -b d3/l1-bootstrap origin/main
```

Branch naming: `d<day>/l<lane>-<slug>`. PR title: `d<day>(<area>): <imperative>`. One reviewer (human). Docs-only lanes may auto-merge; anything touching `apps/backend` or `apps/frontend` needs a human merge.

### Shared files — serialize, never parallel

These are the contention points. If two lanes list the same file, the later lane is **blocked-by** the earlier one:

`package.json` (scripts) · `apps/web/src/content/docs/docs/self-hosting.md` · `apps/frontend/src/app-navigation.ts` · `apps/frontend/src/app.tsx` · `apps/backend/wrangler.jsonc` · `.github/workflows/release.yml` · `docs/verification/verification.md`

### Merge order inside a day

1. Docs and config lanes (low risk).
2. `apps/web` lanes.
3. `apps/frontend` lanes.
4. `apps/backend` lanes, one at a time, each followed by `pnpm typecheck`.

### Stop-and-ask triggers (hard)

- Needs `NPM_TOKEN`, a Workers Paid account, a GitHub PAT, or Access configuration.
- A test can only pass by weakening the approval gate, widening an egress allowlist, or setting `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1`.
- The same CI error survives two fix attempts.
- A lane discovers its ticket is wrong (wrong path, wrong assumption). Report the correction; do not silently re-scope.

---

## 3. Day 1 · Publish + docs truth

**Day goal:** `npx --yes @shiba/selfhost@latest` resolves, and no doc contradicts `engines.node`.
**Exit criteria:** registry 200 · tag `v0.1.0` · `pnpm selfhost:smoke` green · `grep -rn "22\.13" apps/web/src/content/docs/docs` empty · drift check fails on injection.

| Lane | Owner | Budget | Blocked by | Files |
|---|---|---|---|---|
| L1 | **human** | 30 min | — | npm token, Actions run |
| L2 | agent | 2 h | L1 | `docs/verification/install-2026-12-03.md` |
| L3 | agent | 2 h | — | `local-development.md`, `deployment.md`, `remote-access-setup.md` |
| L4 | agent | 3 h | L3 | `scripts/check-node-docs.mjs`, `package.json` |
| L5 | agent | 2 h | L4 | docs sweep, `pnpm docs:check` |

### D1-L1 — Publish `@shiba/selfhost@0.1.0` · owner **human**

```
Create an npm automation token with publish rights on @shiba. Set repo secret NPM_TOKEN.
Run Actions -> Release with version=0.1.0, channel=stable.
The pipeline stamps CHANGELOG.md, package.json and packages/selfhost/package.json
(scripts/release.mjs:124-128), tags, releases, uploads the source tarball + sha256,
then npm publish --access public --provenance.
Watch for: branch protection blocking the bot commit AFTER tagging.
Accept: git tag lists v0.1.0; https://registry.npmjs.org/@shiba%2Fselfhost returns 200.
Fallback: cd packages/selfhost && npm publish --access public, then repair CI. Record which path.
```

### D1-L2 — Verify the artifact, not the pipeline · agent · 2 h

```
Empty dir: npx --yes @shiba/selfhost@latest --plan, then --dir /tmp/shiba-probe.
Open node_modules/@shiba/selfhost/lib/release-manifest.json: check version, url, sha256
point at v0.1.0. Run pnpm selfhost:smoke.
Write docs/verification/install-2026-12-03.md section "published artifact" with the raw output.
Accept: --plan exits 0 with a plan; manifest version == 0.1.0; smoke passes.
Never: edit the CLI or the manifest to make this pass.
Commit: d1(release): verify the published installer end to end
```

### D1-L3 — One Node floor · agent · 2 h

```
Replace 22.13.0+ with 22.23.4+ in:
apps/web/src/content/docs/docs/local-development.md:6,39,105
apps/web/src/content/docs/docs/deployment.md:12
apps/web/src/content/docs/docs/remote-access-setup.md:192
Sweep the same docs for pnpm/wrangler/Docker version claims.
Accept: grep -rn "22\.13" apps/web/src/content/docs/docs -> empty; pnpm docs:check green.
Never: touch root package.json engines; do not touch self-hosting.md:20 (already correct).
Commit: d2(docs): align the Node floor with package.json engines
```

### D1-L4 — Drift check · agent · 3 h · blocked by L3

```
New scripts/check-node-docs.mjs: read engines.node from root package.json, scan
apps/web/src/content/docs/docs/*.md for /Node(\.js)?\s*(\d+\.\d+\.\d+)/, exit non-zero
listing file:line for any mismatch or missing floor. Add a fixture self-test that mutates
a doc and expects failure. Wire into check:ci in package.json (the ONLY lane allowed to
edit package.json scripts this week).
Accept: pnpm check:ci green; hand-edit one doc to 22.13.0 -> non-zero + file:line named.
Never: loosen the regex, exempt files, or skip on CI.
Commit: d2(chore): fail CI when docs disagree with engines.node
```

### D1-L5 — Docs sweep · agent · 2 h · blocked by L4

```
Run pnpm docs:build && pnpm docs:check. Fix anything the sweep surfaces that is a version
or prerequisite claim. Do not rewrite marketing copy.
Accept: pnpm docs:check green; built docs contain 22.23.4 in every Node mention.
Commit: d1(docs): sweep version claims after the Node floor fix
```

**24 h clock:** H0–H1 human publishes (L1) while L3 starts · H1–H4 L3+L2 in parallel · H4–H8 L4 · H8–H10 L5 · H10–H12 integration merge + full `pnpm typecheck && pnpm test:built` · H12–H24 buffer for publish failures (the usual overrun) and the first `install-2026-12-03.md`.

---

## 4. Day 2 · Install speed + front door

**Day goal:** ≤ 6 typed commands to a running worker (idempotent), and the hero's primary CTA enters the product.
**Exit criteria:** second `pnpm bootstrap` no-ops · `--dry-run` mutates nothing · hero has exactly one primary CTA at 390/1440 · `/pricing` numbers each trace to `file:line` · timed install median recorded.

| Lane | Owner | Budget | Blocked by | Files |
|---|---|---|---|---|
| L1 | agent | 6 h | — | `scripts/setup.mjs`, `self-hosting.md` |
| L2 | agent | 2 h | L1 | `self-hosting.md` (table only) |
| L3 | agent | 3 h | — | `apps/web/src/pages/index.astro`, `MarketingNav.astro` |
| L4 | agent | 4 h | — | new `/pricing` route |
| L5 | agent | 2 h | — | `/status`, `/changelog` |
| L6 | **human** | 1 h | L2 | timed install ×3 |

### D2-L1 — Idempotent bootstrap + dry run · agent · 6 h

```
Audit scripts/setup.mjs (pnpm bootstrap) against the manual steps in self-hosting.md.
Move into the script, all with existence checks: D1 create + migrations, KV, R2, Vectorize,
Cloudflare Access app, AI Gateway binding. Add --dry-run that prints every resource it would
create and mutates nothing. Make Docker optional in the documented path and state exactly what
is lost (no code execution) and what still works (chat, approvals, planning).
Accept: a second pnpm bootstrap run succeeds unchanged (the acceptance most lanes fail);
--dry-run prints the resource list and creates nothing; clean machine -> running worker in <= 6
typed commands.
Never: write secrets to disk; add a --force that skips checks; touch SHIBA_SHARED_COMPUTER.
Commit: d3(chore): one-command idempotent bootstrap with a dry run
```

### D2-L2 — Prerequisites table · agent · 2 h · blocked by L1

```
Rewrite the prerequisites table in self-hosting.md into three groups: required
(Node 22.23.4+, pnpm 10, Workers Paid), created by bootstrap (the eight Cloudflare
products), optional (Docker, AI Gateway BYOK, GitHub PAT, Access). Make the command block
match D2-L1's verified sequence exactly.
Accept: pnpm docs:check green; every command in the block is one that passed L1.
Commit: d3(docs): split prerequisites into required, automated, optional
```

### D2-L3 — Hero enters the product · agent · 3 h

```
apps/web/src/pages/index.astro:93-94 -> primary CTA to https://app.tryshiba.dev/tasks/,
secondary to /docs/self-hosting/, tertiary GitHub. Embed the existing 25s approval tour above
the fold: poster frame, muted, captions, click to play.
One label per destination: MarketingNav.astro:100,104 already says "Open app" — use that string
in hero, nav and docs. Remove the competing label.
Accept: exactly one primary CTA at 390 and 1440; it resolves to the app; video plays inline;
no layout shift.
Never: rename the app route; add a second product link that competes with the primary.
Commit: d4(web): make the primary CTA enter the app, embed the tour
```

### D2-L4 — Pricing from the ledger · agent · 4 h

```
Build /pricing from real constants only: Stripe top-up bounds, per-run debit, refunds,
no plans, no seats, no caps. State what a credit buys: one run, debited by the run,
refundable, no rollover. Link from the footer and the hero secondary — do NOT add a
top-level nav destination.
Accept: every published figure maps to file:line listed in the PR body; zero
"coming soon"/"contact sales" rows.
Never: invent tiers, discounts, or an enterprise row.
Commit: d4(web): add pricing page built from the debit ledger constants
```

### D2-L5 — Status + changelog · agent · 2 h

```
/status: static, honest, "deployed prototype" until D6 proves otherwise. No uptime
percentage unless it is measured.
/changelog: generated from releases; v0.1.0 is the first entry.
Accept: both build; changelog shows v0.1.0 + release date; no fabricated metrics.
Commit: d4(web): add honest status and release-generated changelog
```

### D2-L6 — Measure it · **human** · 1 h

```
Clean Mac + Workers Paid. Three runs from npx to first approval card. Median + per-step
breakdown. Fix the step > 40% of total, or ticket it with the reason.
Evidence: docs/verification/install-2026-12-05.md
Rule: the number is publishable only if <= 20 minutes.
```

**24 h clock:** H0–H6 L1 (longest; start first) · H0–H3 L3 · H0–H4 L4 · H0–H2 L5 (all independent) · H6–H8 L2 · H8–H9 human timing · H9–H12 integration · H12–H24 buffer + funnel QA on production (landing → CTA → app → first approval, mobile and desktop).

---

## 5. Day 3 · Live stack

**Day goal:** a deployed worker with a live container binding and a live model call whose egress is narrowed and whose credentials are provably absent from the sandbox.
**Exit criteria:** CI deploy green · `wrangler tail` shows boot · trivial tool call returns a capsule · non-allowlisted host refused · zero credential hits inside sandbox · `SHIBA_SANDBOX_PROVIDER=cloudflare` recorded.

| Lane | Owner | Budget | Blocked by | Files |
|---|---|---|---|---|
| L1 | **human** + agent | 4 h | — | account, secrets, `wrangler.jsonc` |
| L2 | agent | 3 h | L1 | `docs/verification/live-stack-2026-12-07.md` |
| L3 | agent | 4 h | L1 | egress capture harness |
| L4 | agent | 2 h | L3 | `docs/verification/live-model-2026-12-07.md` |

### D3-L1 — Deploy the real stack · **human** + agent · 4 h

```
Workers Paid account, Access app, AI Gateway key, GitHub PAT scoped to ONE scratch repo
(contents + pull requests only), INTERNAL_SIGNING_KEY >= 32 chars.
Deploy via pnpm deploy:alchemy or .github/workflows/deploy-worker.yml — never by hand.
Bind: D1 (migrations applied), R2, KV, Vectorize, AI Gateway, Sandbox image from
build-sandbox-image.yml. Confirm the container binding at apps/backend/wrangler.jsonc:285.
Pin SHIBA_SANDBOX_PROVIDER=cloudflare. Keep SHIBA_SHARED_COMPUTER=0.
Accept: deploy green from CI; wrangler tail shows the worker booting; every flag value recorded
with its commit SHA.
Never: SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1 without writing the downgrade into the run doc.
```

### D3-L2 — Stack evidence · agent · 3 h · blocked by L1

```
Write docs/verification/live-stack-2026-12-07.md: one row per service (D1, R2, KV, Vectorize,
AI Gateway, Containers, Access, Workflows) with the exact command or dashboard check that
proved it, plus commit SHA, account id, provider, and flag values.
Accept: every row is green or explicitly red with a reason; a reader can re-run each check.
Commit: d5(ops): live stack evidence with per-service proofs
```

### D3-L3 — Egress harness · agent · 4 h · blocked by L1

```
Write a script that, for one run: captures the request id, gateway route, token counts, and the
per-run egress allowlist; then calls a host NOT on the allowlist and captures the refusal;
then dumps `env` inside the sandbox and greps for the provider key prefix.
Accept: one JSON artifact containing id, narrowed hosts, refusal status, and `credentialHits: 0`.
Never: widen the allowlist to make the call succeed; export provider env into the sandbox.
Commit: d5(proof): egress narrowing and credential-absence harness
```

### D3-L4 — Model evidence · agent · 2 h · blocked by L3

```
Run the harness against the live deployment. Write docs/verification/live-model-2026-12-07.md
with the artifact, the ledger debit row, and wall-clock per run.
Accept: request id + refusal + zero credential hits + ledger row in one doc.
Commit: d5(proof): live model call evidence
```

**24 h clock:** H0–H4 human provisioning + deploy (the day's real bottleneck) · H4–H8 L3 harness · H8–H10 L4 · H6–H9 L2 evidence · H10–H12 integration · H12–H24 buffer for cloud failures (account, quota, container image).

---

## 6. Day 4 · Real effects

**Day goal:** a container execution with a signed capsule that fails closed, and a GitHub PR bound to a specific approval hash that refuses a mutated retry.
**Exit criteria:** capsule + lease + exit code bundled · lease kill gives a recorded failure, no retry · PR opened with commit SHA · mutated input refused · millisecond ordering shows no dispatch before approval.

| Lane | Owner | Budget | Blocked by | Files |
|---|---|---|---|---|
| L1 | agent | 4 h | D3 | `docs/verification/container-exec-2026-12-08.md` |
| L2 | agent | 5 h | L1 | `docs/verification/github-effect-2026-12-08.md` |
| L3 | agent | 3 h | L2 | ordering instrumentation |

### D4-L1 — Container execution + kill · agent · 4 h

```
Dispatch a sandbox-requiring tool call. Capture the signed capsule (signature, actor, target,
action, hash), lease id + TTL, command, exit code, cold-start ms. Kill the lease mid-run once.
Accept: capsule + lease + output in one bundle; the kill produces a recorded failure reason and
no silent retry.
Trap: a retried dispatch double-executes. Confirm the per-(room,message,slot) claim in
apps/backend/src/collaboration-reply-claims.ts also covers a straight run.
Commit: d6(proof): signed capsule execution and fail-closed lease kill
```

### D4-L2 — PR bound to approval, mutation refused · agent · 5 h · blocked by L1

```
Approve the frozen input; capture approval id + input_hash; open a PR on the scratch repo;
capture number, URL, commit SHA. Replay with ONE mutated character and capture the hash-mismatch
refusal (comparison shape: apps/backend/src/parent-execution-recovery.ts:35-38).
Accept: PR URL + hash + refusal in one doc; the refused run produced no branch and no commit.
Never: approve after dispatch; reuse an approval id; edit the hash comparison.
Commit: d6(proof): approval-bound GitHub effect with mutation refusal
```

### D4-L3 — Ordering proof · agent · 3 h · blocked by L2

```
Export run logs with millisecond timestamps for the whole journey. Produce a table:
approval written -> clone -> container start -> provider call -> PR created.
Accept: no entry before the approval timestamp; the gap in ms is stated.
Commit: d6(proof): millisecond ordering evidence for pre-dispatch approval
```

**24 h clock:** H0–H4 L1 · H4–H9 L2 · H7–H10 L3 · H10–H12 integration · H12–H24 buffer. This is the day that overruns; do not pull D5 work into it.

---

## 7. Day 5 · One journey, twice

**Day goal:** one run id owns brief → plan → approval → container → PR → bundle, reproducible twice with no manual step.
**Exit criteria:** two runs, same artifact shape, different ids · one approval each · zero manual steps between approval and PR · state-leak fixes merged.

| Lane | Owner | Budget | Blocked by | Files |
|---|---|---|---|---|
| L1 | agent | 6 h | D4 | journey wiring |
| L2 | agent | 3 h | L1 | `docs/verification/chained-2026-12-09.md` |
| L3 | agent | 3 h | L1 | leak hunt (branch/token/cache) |

### D5-L1 — Wire the journey · agent · 6 h

```
Chain brief -> plan -> approve frozen input -> container exec -> PR -> evidence bundle under
one run id. Remove every manual copy between steps and every re-trigger path that skips a new
approval.
Accept: one command produces the whole journey and exits 0; the run id appears in every artifact.
Never: add a "continue without approval" path for retries.
Commit: d6(proof): single chained journey runner
```

### D5-L2 — Run twice, diff shapes · agent · 3 h

```
Run the journey twice from scratch. Diff the two bundles' shapes (keys, not ids). Write
docs/verification/chained-2026-12-09.md with both run ids, timings, cost, and the diff.
Accept: shapes identical; ids different; timings recorded.
Commit: d7(proof): two-run reproducibility with shape diff
```

### D5-L3 — Leak hunt · agent · 3 h

```
After run 1: check for a leftover branch, a cached token, a warm container, a stale approval,
a dirty worktree. After run 2: confirm none of it changed the outcome.
Accept: a written list of checked leaks with the command used and the result.
Commit: d7(proof): state-leak audit between runs
```

**24 h clock:** H0–H6 L1 · H6–H9 L2 and L3 in parallel · H9–H12 integration · H12–H24 buffer. If L1 slips past H12, cut L3 — never cut L2.

---

## 8. Day 6 · Publish the proof

**Day goal:** a video, a run doc, and three above-fold claims each linked to an artifact.
**Exit criteria:** 90–120 s recording with no cut across the approval boundary · `2026-12-09-live-run.md` complete · `verification.md` entry · README caveat replaced with a scoped claim · three claims, three links.

| Lane | Owner | Budget | Blocked by | Files |
|---|---|---|---|---|
| L1 | **human** + agent | 2 h | D5 | video file |
| L2 | agent | 3 h | L1 | `docs/verification/2026-12-09-live-run.md` |
| L3 | agent | 2 h | L2 | `verification.md`, `README.md` |
| L4 | agent | 3 h | L2 | `index.astro` claims |

### D6-L1 — Record · **human** + agent · 2 h

```
90-120s: pending card with the frozen input visible -> approve -> container running -> PR
appearing. Visible clock. No cuts across the approval boundary — that IS the claim.
Cut a 25s version for the hero.
Accept: PR URL visible in the video matches the committed artifact.
```

### D6-L2 — Run doc · agent · 3 h · blocked by L1

```
Write docs/verification/2026-12-09-live-run.md using the template in the 7-day plan's
Appendix A. Include environment, approval, execution, effect, cost, reproduction, and what
remains unverified. If the provider was not cloudflare, state the egress downgrade explicitly.
Commit: d7(docs): live run evidence with video, hashes, and limits
```

### D6-L3 — Verification entry + README · agent · 2 h · blocked by L2

```
Append the entry to docs/verification/verification.md in the existing style
(## YYYY-MM-DD — title) with the commands actually run. Replace the README line
"No live end-to-end cloud run is claimed." with a scoped claim + link to the run doc.
Accept: the new entry is dated, scoped, and links the artifact; README diff shown in the PR.
Never: delete the caveat before the scoped claim is in place.
Commit: d7(docs): verification entry and scoped README claim
```

### D6-L4 — Claims with artifacts · agent · 3 h · blocked by L2

```
Three above-fold claims, each linked: (1) pre-dispatch frozen approval -> run doc hash + video
timestamp; (2) self-hosted in your Cloudflare account -> install path + tarball sha256;
(3) multiplayer across Slack/Teams/web -> exact capability statements matching adapter
declarations. Delete every claim without a link.
Accept: three claims, three links, zero unsupported claims above the fold.
Commit: d7(web): tie above-fold claims to their evidence
```

**24 h clock:** H0–H2 record · H2–H5 L2 · H5–H7 L3 · H5–H8 L4 · H8–H12 integration and production check · H12–H24 independent reproduction attempt (hand the doc to a fresh sub-agent with no context and log every question).

---

## 9. Day 7 · Gate and handoff

**Day goal:** the week's verdict, measured, plus a clean handoff to the next week.
**Exit criteria:** four DoD checks each with a number · license decision + trigger written · channel matrix published (optional) · backlog of what the week proved is still missing.

| Lane | Owner | Budget | Blocked by | Files |
|---|---|---|---|---|
| L1 | **human** | 2 h | D6 | verdict |
| L2 | agent | 2 h | L1 | `docs/verification/2026-12-09-week-gate.md` |
| L3 | agent | 4 h | — | `/docs/channels` + parity test |
| L4 | agent | 2 h | L2 | `docs/plans/2027-01-review.md` |

### D7-L1 — Run the gate · **human** · 2 h

```
1 install: npx from an empty dir + documented path <= 20 min, <= 6 commands.
2 docs truth: grep -rn "22\.13" apps/web/src/content/docs/docs -> empty; check:ci fails on drift.
3 proof: run doc + video + mutation refusal + zero credential hits + independent reproduction.
4 front door: one primary CTA into the app; three claims each linked; pricing traced to file:line.
Record pass/fail with the proving number for each.
```

### D7-L2 — Verdict + license · agent · 2 h · blocked by L1

```
Write docs/verification/2026-12-09-week-gate.md: four rows, each pass/fail with its number,
plus what was cut and why. Record the license call with its revisit trigger as a number or an
event (e.g. "a corporate design partner blocked by §13" or "a competition requiring MIT/Apache").
Decide; do not migrate.
Commit: d7(docs): week gate verdict and license decision
```

### D7-L3 — Channel matrix · agent · 4 h

```
Generate /docs/channels from adapter declarations: Slack and Discord full (Slack adds
canvas/coworker/thread mirroring), Teams post/edit/download only (history and upload reject),
Telegram no history, Email post-only (approvals and history refused). Quote the refusal strings
verbatim. Add a test that the doc table matches the declarations.
Accept: doc == code, enforced by a test.
Commit: d7(docs): channel capability matrix generated from adapters
```

### D7-L4 — Handoff · agent · 2 h · blocked by L2

```
Write docs/plans/2027-01-review.md: what the four checks proved is still missing, in one
paragraph per item, and the first block of next month. Move every deferred idea from this week
into docs/plans/backlog.md with a one-line reason.
Commit: d7(docs): handoff and next-month first block
```

**24 h clock:** H0–H2 human gate · H2–H4 L2 · H0–H4 L3 · H4–H6 L4 · H6–H8 final integration (full CI parity once: `pnpm typecheck && pnpm lint && pnpm lint:imports && pnpm check:ci && pnpm build && pnpm test:built && pnpm check:deploy`) · H8–H24 free. Stop working; leave the tree clean.

---

## 10. Evidence ledger (Devin maintains this table)

| Asset | Path / URL | Produced by | Status |
|---|---|---|---|
| Published package | registry URL | D1-L1 | ☐ |
| Install proof | `docs/verification/install-2026-12-03.md` | D1-L2 | ☐ |
| Drift check | CI run URL | D1-L4 | ☐ |
| Timed install | `docs/verification/install-2026-12-05.md` | D2-L6 | ☐ |
| Stack | `docs/verification/live-stack-2026-12-07.md` | D3-L2 | ☐ |
| Egress + credentials | `docs/verification/live-model-2026-12-07.md` | D3-L4 | ☐ |
| Container + kill | `docs/verification/container-exec-2026-12-08.md` | D4-L1 | ☐ |
| PR + mutation refusal | `docs/verification/github-effect-2026-12-08.md` | D4-L2 | ☐ |
| Journey ×2 | `docs/verification/chained-2026-12-09.md` | D5-L2 | ☐ |
| Video | repo artifact path | D6-L1 | ☐ |
| Run doc | `docs/verification/2026-12-09-live-run.md` | D6-L2 | ☐ |
| Gate | `docs/verification/2026-12-09-week-gate.md` | D7-L2 | ☐ |

---

## 11. Failure playbook

| Blocked on | Do this | Never |
|---|---|---|
| npm publish fails | Publish once by hand from `packages/selfhost`, record the path, repair CI next | Hand-edit the release manifest |
| Workers Paid unavailable | `SHIBA_SANDBOX_PROVIDER=docker-local` **and** write "egress not edge-enforced" into the run doc | Quietly set `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1` and keep the egress claim |
| AI Gateway key/quota | Second provider key | Relabel a stub as live |
| Container binding won't resolve | Report the binding error + `wrangler tail` output; stop the lane | Fake the capsule |
| PAT insufficient | Personal PAT on a scratch repo, record the account | Request broader org scope |
| CI red twice on the same error | Post the error, the two attempts, and stop | Third blind attempt |
| A lane needs a shared file held by another lane | Wait, or open a draft PR and rebase once | Edit another lane's file |

---

## 12. Anti-patterns that will break this week

1. **Skipping the second bootstrap run.** Idempotency is the acceptance; the first run proves nothing.
2. **Widening an egress allowlist to make a call succeed.** The refusal is the evidence.
3. **Recording a video with a cut between approval and execution.** That cut deletes the claim.
4. **Approving after dispatch, then backfilling the doc.** Millisecond logs expose it.
5. **Starting Block 3 because D2 finished early.** Two navigations is worse than 28 destinations.
6. **Auto-merging a backend lane.** Human merge only.
7. **Publishing a number before it is measured.** Install minutes and cost per run come from measurement lanes, not estimates.
8. **Reporting "done" without the evidence path.** A lane's status line ends with a path or a URL.

---

## 13. Final submission checklist

- [ ] Registry returns 200; `git tag` lists `v0.1.0`
- [ ] Clean-machine install ≤ 6 commands, median ≤ 20 min, recorded
- [ ] `grep -rn "22\.13" apps/web/src/content/docs/docs` empty; check fails on injection
- [ ] Live run doc with approval hash, capsule, PR URL, ledger row, and explicit unverified list
- [ ] Zero credential hits inside the sandbox artifact
- [ ] Mutated-input refusal captured
- [ ] Two runs with identical artifact shapes
- [ ] Video with no cut across the approval boundary
- [ ] Three above-fold claims, each linked
- [ ] Week gate doc: four checks, four numbers
- [ ] License decision + trigger written
- [ ] Tree clean, every lane merged or explicitly abandoned with a reason

---

Deliberately absent, with reasons: 28 → 6 destinations (two-week job; half of it ships two navigations), agent presence rewrite (needs a dogfood day in a hibernating DO), Teams parity, plans/seats, preserved logins, auto-approve. See the 30-day plan's freeze list for the trigger on each.
