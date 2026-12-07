# Day 2 / 7 — Install speed and the front door

| | |
|---|---|
| **Window** | Fri 4 Dec 2026 · 24 h budget |
| **Lanes** | 6 — 1 human measurement, 5 agent lanes |
| **Hard limit** | Bootstrap must be idempotent. No secrets written to disk. No new nav destination for pricing. |

## 0. Start state

```bash
git log --oneline -1                       # Day 1 merged
npx --yes @shiba/selfhost@latest --plan    # exit 0
grep -c "22.23.4" apps/web/src/content/docs/docs/self-hosting.md
```

Day 1's install doc must name every step that is still manual. Open it first:
`docs/verification/install-2026-12-03.md`.

## 1. End state

- A clean machine reaches a running worker in **≤ 6 typed commands**, and a second `pnpm bootstrap` run changes nothing.
- `--dry-run` prints every resource it would create and creates none.
- The hero has exactly one primary CTA and it lands in `app.tryshiba.dev`.
- `/pricing` exists, every figure traces to a `file:line`.
- `/status` and `/changelog` exist and are honest.

## 2. Lanes

| Lane | Owner | Budget | Blocked by | Branch | Produces |
|---|---|---|---|---|---|
| L1 | agent | 6 h | Day 1 | `d2/l1-bootstrap` | `scripts/setup.mjs`, `self-hosting.md` |
| L2 | agent | 2 h | L1 | `d2/l2-prereqs` | prerequisites table |
| L3 | agent | 3 h | — | `d2/l3-hero` | `index.astro`, `MarketingNav.astro` |
| L4 | agent | 4 h | — | `d2/l4-pricing` | `/pricing` |
| L5 | agent | 2 h | — | `d2/l5-status` | `/status`, `/changelog` |
| L6 | **human** | 1 h | L2 | — | timing table |

L3, L4 and L5 are independent of the bootstrap work and should start at H0. L1 is the long pole.

## 3. Tickets

### D2-L1 — Idempotent bootstrap with a dry run · agent · 6 h

Audit `scripts/setup.mjs` against the manual steps Day 1 documented, then automate each with an existence check:

| Resource | Check before create |
|---|---|
| D1 database | `wrangler d1 list` contains the name |
| D1 migrations | `wrangler d1 migrations list` shows none pending |
| KV namespace | id already recorded in the generated config |
| R2 bucket | bucket exists |
| Vectorize index | index exists with the expected dimensions |
| Access app | app exists for the hostname |
| AI Gateway | gateway exists, else prompt for BYOK key |

Then:

1. Add `--dry-run` that prints `would create <resource>` for each and performs zero writes.
2. Make Docker optional in the documented path; the docs must say what is lost (no code execution) and what still works (chat, approvals, planning).
3. Print a single summary at the end: commands run, resources touched, elapsed.

- **Accept (this is the one lanes fail):** run `pnpm bootstrap` twice — the second run reports all resources present and exits 0 without creating anything. `--dry-run` output diffed against a real run shows only the create/keep difference.
- **Never:** write secrets to disk; add `--force` that skips checks; touch `SHIBA_SHARED_COMPUTER`.
- **Commit:** `d2(chore): one-command idempotent bootstrap with a dry run`

### D2-L2 — Prerequisites table · agent · 2 h · depends L1

Rewrite the table in `self-hosting.md` into three groups:

- **Required:** Node 22.23.4+, pnpm 10, Cloudflare Workers Paid.
- **Created by bootstrap:** D1, KV, R2, Vectorize, Containers, AI Gateway, Access, Workflows.
- **Optional:** Docker (needed only for code execution), AI Gateway BYOK, GitHub PAT, Access app.

The command block must match L1's verified sequence byte for byte — copy it from the terminal transcript, do not retype it.

- **Accept:** `pnpm docs:check` green; every command in the block appears in L1's transcript.
- **Commit:** `d2(docs): split prerequisites into required, automated, optional`

### D2-L3 — Hero enters the product · agent · 3 h

`apps/web/src/pages/index.astro:93-94` today: "Self-host Shiba" → `/docs/self-hosting/`, and "Star on GitHub". Neither shows the product.

1. Primary CTA → `https://app.tryshiba.dev/tasks/`. Secondary → `/docs/self-hosting/`. Tertiary → GitHub.
2. Embed the 25-second tour above the fold: poster frame, muted, captions, click to play, no autoplay with sound.
3. **One label per destination:** `MarketingNav.astro:100,104` already says "Open app" — use that exact string in hero, nav and docs. Delete the competing label.

- **Accept:** exactly one primary CTA at 390 and 1440; it resolves to the app; the video plays inline; no layout shift (check CLS in devtools).
- **Never:** rename the app route; add a second product link that competes with the primary.
- **Commit:** `d2(web): make the primary CTA enter the app, embed the tour`

### D2-L4 — Pricing from the ledger · agent · 4 h

Read the real constants before writing a word of copy: Stripe top-up bounds, per-run debit, refund handling, and the absence of plans/seats/caps.

1. Build `/pricing` using only those numbers.
2. State what one credit buys: one run, debited by the run, refundable, no rollover.
3. Link it from the footer and the hero's secondary CTA. **Do not add a top-level nav destination** — the rail is under a freeze until the IA work.

- **Accept:** the PR body lists `number → file:line` for every figure; zero "coming soon", zero "contact sales", zero invented tiers.
- **Never:** invent an enterprise row to look bigger.
- **Commit:** `d2(web): add pricing page built from the debit ledger constants`

### D2-L5 — Status and changelog · agent · 2 h

1. `/status`: static, honest. Until Day 6 proves otherwise the headline is "deployed prototype". No uptime percentage unless it is measured.
2. `/changelog`: generated from releases; `v0.1.0` is the first entry, with the release date.

- **Accept:** both build; the changelog entry matches the tag; no fabricated metrics anywhere.
- **Commit:** `d2(web): add honest status and release-generated changelog`

### D2-L6 — Measure the install · **human** · 1 h

```
Clean Mac or fresh user account. Workers Paid.
Stopwatch from `npx --yes @shiba/selfhost@latest` to the first approval card. Three runs.
Break the time down: npm download / dependency install / Cloudflare provisioning / build /
deploy / first model call. Fix the step that is > 40% of the total, or ticket it with a reason.
```

- **Rule:** the number is publishable only if the median is ≤ 20 minutes. Otherwise it stays internal until the dominant step is fixed.
- **Evidence:** `docs/verification/install-2026-12-05.md` with three rows and a median.

## 4. 24-hour clock

| Hours | Work |
|---|---|
| H0–H6 | L1 (long pole). L3, L4, L5 run in parallel. |
| H6–H8 | L2 rewrites the table from L1's transcript. |
| H8–H9 | Human timing run (L6). |
| H9–H12 | Integration: merge order L1 → L2, then L5 → L4 → L3; `pnpm typecheck && pnpm test:built`. |
| H12–H24 | Buffer + production funnel QA (landing → CTA → app → first approval) at 390 and 1440, logged out and in. |

## 5. Verification

```bash
# idempotency
pnpm bootstrap && pnpm bootstrap      # second run: all present, exit 0
pnpm bootstrap --dry-run              # lists resources, creates nothing

# front door (after deploy)
curl -s https://tryshiba.dev | grep -o 'app.tryshiba.dev[^"]*' | head -3
# expect exactly one primary CTA target

# docs
pnpm docs:check
```

Production checks are manual: 390 px and 1440 px, click the primary CTA, confirm the app loads, confirm the video plays inline.

## 6. Failure playbook

| Symptom | Do |
|---|---|
| Second bootstrap duplicates a KV namespace | the existence check is reading the wrong name — compare against the generated config, not the desired name |
| `--dry-run` still writes | find the `fetch`/`wrangler` call that runs before the guard; move the guard above it |
| Hero CTA 404s | the app route is `/tasks/`; confirm the trailing slash before changing the label |
| Pricing numbers don't match the ledger | read the constant, not the marketing copy — the copy is what you are replacing |

## 7. Done checklist

- [ ] Second `pnpm bootstrap` is a no-op
- [ ] `--dry-run` creates nothing
- [ ] ≤ 6 typed commands from zero to running worker
- [ ] Hero: one primary CTA into the app, one label everywhere
- [ ] `/pricing` figures each trace to `file:line`
- [ ] `/status` and `/changelog` live and honest
- [ ] Median install time recorded

## 8. Handoff to Day 3

Day 3 needs: the bootstrap command that worked on a clean machine, the deploy command L1 actually used, and the measured install time (it feeds the Day 6 claims). Append them to `docs/verification/install-2026-12-05.md` — Day 3-L1 reads that file, not this one.
