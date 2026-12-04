# Day 7 / 7 — Gate, license call, handoff

| | |
|---|---|
| **Window** | Wed 9 Dec 2026 · 24 h budget |
| **Lanes** | 4 — 1 human verdict, 3 agent lanes |
| **Hard limit** | The verdict is measured, not summarised. Activity is not evidence. |
| **Parallel track** | S6 (retire 22 routes), S7 (agent presence), S8 (multiplayer invariants) — see `surface-track.md` |

## 0. Start state

All six prior days merged, or explicitly abandoned with a written reason. Run this first:

```bash
git log --oneline origin/main..HEAD      # expect: empty
git status --short                        # expect: clean
```

If either is non-empty, spend the first two hours closing it — not on new work.

## 1. End state

- `docs/verification/2026-12-09-week-gate.md`: four checks, each pass/fail with the proving number.
- License decision recorded with a revisit trigger that is a number or an event.
- `/docs/channels` generated from adapter declarations, with a test that keeps it true.
- `docs/plans/2027-01-review.md`: what the week proved is still missing, and next month's first block.

## 2. Lanes

| Lane | Owner | Budget | Blocked by | Branch | Produces |
|---|---|---|---|---|---|
| L1 | **human** | 2 h | Day 6 | — | four pass/fail numbers |
| L2 | agent | 2 h | L1 | `d7/l2-verdict` | week gate doc + license call |
| L3 | agent | 4 h | — | `d7/l3-channels` | `/docs/channels` + parity test |
| L4 | agent | 2 h | L2 | `d7/l4-handoff` | `2027-01-review.md`, `backlog.md` |

L3 starts at H0 — it does not depend on the verdict.

## 3. The four checks (L1, human, 2 h)

Run them in this order and write the number beside each.

### Check 1 — Install
```bash
mkdir -p /tmp/gate && cd /tmp/gate
npx --yes @shiba/selfhost@latest --plan          # exit 0
```
Then the documented path on a clean machine. **Number:** typed commands (≤ 6) and median minutes (≤ 20), from `install-2026-12-05.md`.

### Check 2 — Docs truth
```bash
grep -rn "22\.13" apps/web/src/content/docs/docs   # empty
sed -i '' 's/22\.23\.4/22.13.0/' apps/web/src/content/docs/docs/deployment.md
pnpm check:ci                                       # must fail, naming file:line
git checkout -- apps/web/src/content/docs/docs/deployment.md
```

### Check 3 — Proof
- Run doc exists, dated, with approval hash, capsule, PR URL, ledger row.
- Video exists, no cut across the approval boundary.
- Mutated replay refused, with the refusal string captured.
- `credentialHits: 0` inside the sandbox.
- Independent reproduction attempted, duration recorded.

### Check 4 — Front door
```bash
curl -s https://tryshiba.dev | grep -c "app.tryshiba.dev"   # one primary CTA target
```
- Three above-fold claims, three links, each resolves.
- Every `/pricing` figure traced to `file:line`.

### Check 5 — Surface (only if Track B ran)
```bash
pnpm vitest run app-navigation      # includes the "rail length is 6" assertion
pnpm routes:check                   # route table matches the tree
```
- Rail renders 6 at 390/1440; `/` approves a pending run in one click; zero dead routes in the built-site crawl.

### Check 6 — Multiplayer (only if Track B ran)
- Conflicting-instruction card fires; per-invoker authority test green; memory-scope refusal test green; agent presence comes from the room DO behind `SHIBA_AGENT_PRESENCE_V2`.

## 4. Tickets

### D7-L2 — Verdict and license · agent · 2 h · depends L1

```md
# Week gate — 2026-12-09

| Check | Result | Proving number | Artifact |
|---|---|---|---|
| Install | PASS/FAIL | 6 commands, 14 min median | install-2026-12-05.md |
| Docs truth | PASS/FAIL | 0 drifted files; check fails on injection | CI run |
| Proof | PASS/FAIL | 1 run, 1 reproduction, 0 credential hits | 2026-12-09-live-run.md |
| Front door | PASS/FAIL | 1 primary CTA, 3 linked claims | production screenshot |

## Cut this week
- <what was dropped and why>

## License decision
Decision: <stay AGPL-3.0-only | change to X>
Revisit trigger: <a number or an event, not a feeling>

## Still unverified
- <Teams publish, preserved logins, multi-tenant load, egress caveat if any>
```

- **Accept:** four rows, each with a number; the license line has a trigger someone could act on.
- **Never:** replace a failing check with a paragraph about effort.
- **Commit:** `d7(docs): week gate verdict and license decision`

### D7-L3 — Channel matrix · agent · 4 h

Generate `/docs/channels` from the adapters' declared capabilities, not from memory:

| Channel | post | edit | react | upload | download | history | Notes |
|---|---|---|---|---|---|---|---|
| Slack | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | + canvas, coworker, thread mirroring |
| Discord | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Teams | ✓ | ✓ | ✗ | ✗ (rejects) | ✓ | ✗ (rejects) | post/edit/download only |
| Telegram | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | no history |
| Email | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | post-only; approvals and history refused |

1. Quote the refusal strings verbatim where a capability rejects.
2. Add a test that the doc table matches the adapter declarations, so it cannot drift.
3. Link the page from the hero's third claim and from `/pricing`.

- **Accept:** doc == code, enforced by a test; no "coming soon" rows.
- **Commit:** `d7(docs): channel capability matrix generated from adapters`

### D7-L4 — Handoff · agent · 2 h · depends L2

1. `docs/plans/2027-01-review.md`: one paragraph per thing the four checks proved is still missing, then next month's first block in one paragraph.
2. `docs/plans/backlog.md`: every deferred idea from the week, one line each, with the reason it was deferred.

- **Accept:** the review names work, not feelings; the backlog has no item without a reason.
- **Commit:** `d7(docs): handoff and next-month first block`

## 5. 24-hour clock

| Hours | Work |
|---|---|
| H0–H2 | Human runs the four checks (L1); L3 starts the channel matrix. |
| H2–H4 | L2 verdict + license. |
| H0–H4 | L3 completes and lands the parity test. |
| H4–H6 | L4 handoff. |
| H6–H8 | Final integration — once, full parity: `pnpm typecheck && pnpm lint && pnpm lint:imports && pnpm check:ci && pnpm build && pnpm test:built && pnpm check:deploy`. |
| H8–H24 | Free. Leave the tree clean. Do not start the IA work because there is time. |

## 6. Failure playbook

| Symptom | Do |
|---|---|
| A check fails | record FAIL with the number; do not soften it — the gate exists to catch this |
| Full CI has pre-existing failures | record them as pre-existing with the file names; do not fix unrelated code today |
| Channel declarations disagree with the doc | the code wins; regenerate the doc |
| Someone proposes starting the 28 → 6 work | no. It is a two-week block with 308s and palette pruning; half of it ships two navigations |

## 7. Done checklist

- [ ] Week gate doc: four rows, four numbers (six if Track B ran)
- [ ] Surface: rail 6, one-click approval from `/`, zero dead routes
- [ ] Multiplayer: three invariant tests green, presence behind the flag
- [ ] License decision + trigger
- [ ] `/docs/channels` live with a parity test
- [ ] `2027-01-review.md` and `backlog.md` committed
- [ ] Full CI parity run recorded
- [ ] Tree clean, every lane merged or abandoned with a reason

## 8. What the next week inherits

The only permitted first block next week is the one the gate points at. If Check 3 passed, that is the 28 → 6 IA collapse (two weeks, with 308s, palette pruning and presence). If Check 3 failed, it is the proof — again, alone, until it passes. A failed proof is not something surface work can paper over.
