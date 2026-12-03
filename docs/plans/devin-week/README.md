# Devin week — index

> **Status note (added 3 Dec 2026, factual framing only):** Track B (surface lanes S1–S8, the 28 → 6 IA redesign) is **superseded** — the surface goal was met differently by the merged overlay-parity passes (#473, #479, #480) and the operational inbox (#485). Do not execute the S-lanes as written; they are retained as design history. Track A (proof: install, publish, live verification) remains unexecuted — its start-state checks still hold as of this note (no tags, `@shiba/selfhost` absent from npm).
Seven days × 24 hours × 4 parallel lanes. The three blocks of the monthly scope fit because the calendar block is gone (you are working the full 24), and the two halves of the repo — proof and surface — no longer compete for the same hours.

## Capacity, stated honestly

| | Value |
|---|---|
| Planned work (install + proof + surface, all three blocks) | ≈ 240 engineer-hours |
| Wall clock available | 7 days × 24 h = **168 h** |
| Concurrent lanes | **4** (3 + 1 human gate) |
| Lane-hour ceiling | 168 × 4 = **672 h** |
| Realistic yield (contention, review, waiting on live gates) | 45–55% → **300–370 h** |
| Verdict | Fits with ~25–40% margin, **only if** the two tracks stay on disjoint files |

That last clause is the whole plan. If a lane edits a file another lane owns, the margin disappears into rebases. The contention table is not bureaucracy; it is the schedule.

## Two tracks

| Track | Files | Days | Outcome |
|---|---|---|---|
| **A — proof** | `apps/backend`, `apps/web`, release pipeline, live account | 1–7 | Installable, provable, published |
| **B — surface** | `apps/frontend` navigation, Home, employee page, approval card parity | 4–7 | 28 → 6 destinations, approvals in the inbox, presence from the room DO |

Track B starts on day 4 because its first lane (S1, the IA map) is docs-only and needs the human's delete-list review, which competes with nothing. From day 5 the two tracks run side by side.

## Day files

| Day | File | Track A | Track B | Lanes |
|---|---|---|---|---|
| 1 | [`day-01-publish.md`](day-01-publish.md) | Publish, docs truth | — | 5 (1 human) |
| 2 | [`day-02-install-and-front-door.md`](day-02-install-and-front-door.md) | ≤ 6 commands, hero CTA, pricing, status | — | 6 (1 human) |
| 3 | [`day-03-live-stack.md`](day-03-live-stack.md) | Deploy, container binding, egress refusal | — | 4 (1 human) |
| 4 | [`day-04-real-effects.md`](day-04-real-effects.md) | Capsule, approval-bound PR, mutation refusal | S1 IA map | 4 |
| 5 | [`day-05-chained-journey.md`](day-05-chained-journey.md) | One command, two identical runs | S2 rail → S3 inbox | 5 |
| 6 | [`day-06-publish-proof.md`](day-06-publish-proof.md) | Video, run doc, linked claims | S3 finish, S4 employee page, S5 parity | 7 (1 human) |
| 7 | [`day-07-gate-and-handoff.md`](day-07-gate-and-handoff.md) | Verdict, license, channel matrix | S6 routes, S7 presence, S8 invariants | 7 (1 human) |

Track B detail: [`surface-track.md`](surface-track.md) — eight lanes with acceptance commands, merge order, and the one rule that keeps it honest: **S2 (rail), S3 (Home), S6 (retirement) merge in the same window.** A 6-item rail with 22 live routes is not a finished nav, it is two navigations.

## Merged 24-hour schedule

Every day uses the same clock shape, which is why 24 hours is usable rather than aspirational:

| Block | Hours | What happens |
|---|---|---|
| Gate | H0–H1 | Human-only work first: token, account, recording, verdict. Lanes that need it are blocked, not stalled. |
| Lanes | H1–H12 | Parallel, disjoint files. Track A and Track B never touch the same file in the same block. |
| Integrate | H12–H15 | Merge in order docs → `apps/web` → `apps/frontend` → `apps/backend`, `pnpm typecheck` after each. |
| Verify | H15–H19 | The day's live tests, one run, artifacts saved to `docs/verification/`. |
| Buffer | H19–H24 | Overrun lives here. This is what stops a bad day eating the next one. |

## How to use this folder

1. Read [`00-architecture-decisions.md`](00-architecture-decisions.md) once — 8 ADRs, the live-test matrix, the credential-check rule, the egress-fallback contract, and the manifest-inspection recipe. That file is the scope: the day cards below are the schedule.
2. Give Devin **one day file at a time**, plus `surface-track.md` from day 4. A session that reads all eight plans work it is not cleared to do.
3. Each day file starts with a `Start state` block. If a check differs, stop and report before writing code.
4. Each day ends with a `Handoff` section naming the exact values the next day consumes — that is the contract between sessions.
5. Track B lanes are additive to the day files, not a replacement. If both must land and only one can, **Track A wins**: an unproven product with a perfect nav is still unproven.

## What is still genuinely out

Not "out because it does not fit" — out because doing it in a week produces something worse than not doing it:

- **Persistent computer with preserved logins** — a deliberate refusal and the differentiator. *Trigger to revisit:* a named design partner makes it a deal-breaker, and the security story is rewritten first. Until then it stays off.
- **Teams history/upload parity** — the channel matrix tells the truth instead (day 7). *Trigger:* a Teams customer asks, and the adapter's rejections can be lifted without pretending parity.
- **Plans, seats, allowances** — the prepaid ledger works; a pricing page is enough. *Trigger:* a buyer asks for committed spend.
- **License migration** — decided day 7, migrated never this week. *Trigger:* whichever §13 blocker the decision records.
- **Auto-approve / "always allow"** — never. A trigger does not exist.

## The invariant every day repeats

Approval is pre-dispatch and hash-bound. No lane may add an auto-approve path, an approve-over-MCP verb, approval reuse, or a credential inside a container. A lane that believes it needs one has misread its ticket — it stops and says which.

## Appendix — the seven site changes, with the reason

Folded here from the retired draft so there is one place for it.

| # | Change | Why | Where |
|---|---|---|---|
| 1 | Primary CTA enters the product; self-host secondary | Neither hero button currently shows the product | `index.astro:93-94` |
| 2 | The gate gets a hash and a timestamp above the fold | "Approved before it runs — here is the hash" is the claim no competitor can copy | hero + run doc |
| 3 | Install line on the landing page | A technical buyer decides in 15 seconds whether this is real | second screen |
| 4 | Real prepaid prices, no tiers | Seat-based competitors cannot match per-run debit; invented tiers erase the difference | `/pricing` |
| 5 | Capability matrix over "works with Slack/Teams/web" | Naming the gap buys more trust than implying parity | `/docs/channels` |
| 6 | "What this does not do" | No preserved logins, no unattended approvals, no SSO | below pricing |
| 7 | One label per destination | "Open app" in nav + "Self-host" in hero reads as two products | nav + hero + docs |
