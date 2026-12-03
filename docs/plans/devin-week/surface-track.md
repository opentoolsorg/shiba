# Surface track — Block 3 compressed into days 4–7

The surface work (28 → 6 destinations, Home inbox, employee page, approval parity, route retirement, agent presence, multiplayer invariants) runs **in parallel** with the proof track on days 4–7. It touches a different half of the repo, so it does not contend with the live-stack work: the proof track owns `apps/backend` runtime, secrets and the scratch repo; this track owns `apps/frontend` navigation, the room approval card, and docs routes.

**Why this fits in the same week:** the constraint was never the 24 hours, it was the *dependency chain* — today a 24-hour day removes the calendar block, and four concurrent lanes give you 672 lane-hours of ceiling against roughly 240 hours of planned work. See the capacity table in `README.md`.

**The one thing this track may not do:** ship a partial navigation. If the rail lands without route retirement, you have 6 rail items and 28 live routes, which is worse than 28. Lanes S2, S3 and S6 are one unit in three PRs — merge them within the same integration window.

---

## Lane map

| Lane | Day | Budget | Blocked by | Files | PR |
|---|---|---|---|---|---|
| S1 | 4 | 2 h | — | `docs/plans/2026-12-04-ia-map.md` | `d4(frontend): IA mapping and delete list` |
| S2 | 5 | 5 h | S1 | `app-navigation.ts`, `app-navigation.test.ts`, `AppNavRail.tsx` | `d5(frontend): 6-item rail` |
| S3 | 5–6 | 8 h | S2 | `app.tsx`, Home view, approval card reuse | `d6(frontend): Home needs-you inbox` |
| S4 | 6 | 5 h | S2 | employee page, `employee-tools` view removal | `d6(frontend): employee page as a person` |
| S5 | 6 | 4 h | S3 | `RoomApprovalReview.tsx`, `slack-approval.ts`, `slack-approvers.ts` | `d6(frontend): approval card parity` |
| S6 | 7 | 5 h | S2, S3, S4 | route deletion, 308 map, `routes/table.ts` | `d7(frontend): retire 22 routes` |
| S7 | 7 | 5 h | — | `conversation-room-do.ts`, `ConversationRoomPresence.tsx` | `d7(frontend): agent presence from the room DO` |
| S8 | 7 | 5 h | — | router tests, memory scopes, invoker authority | `d7(fix): multiplayer invariants` |

S7 and S8 do not depend on S2 — they can start on day 6 if a lane frees up, but they must merge after the rail so the UI they test exists.

---

## S1 · Day 4 · 2 h — IA mapping and the delete list

**Accept:** a committed table with all 28 `APP_NAV_ITEMS` ids, each classified keep / merge / tab / delete, each with a destination; zero orphans; delete list reviewed by the human before any code.

Re-verify the table below against the live `app-navigation.ts` (line 37) — views drift — and produce the diff if the list changed. Every id gets exactly one destination; there are no orphans.

| # | Current id | Label | Current area | New home | Action |
|---|---|---|---|---|---|
| 1 | `work` | Work | Work | **Work** | keep (default) |
| 2 | `tasks` | Tasks | Work | Work ▸ Tasks | tab |
| 3 | `threads` | Threads | Chat | **Chat** | keep (default) |
| 4 | `diff` | Pull requests | Work | Work ▸ Pull requests | tab |
| 5 | `automations` | Automations | Settings | Work ▸ Automations | move + tab |
| 6 | `dashboard` | Dashboard | Work | — | **delete** (Home replaces it) |
| 7 | `activity` | Activity | Settings | Settings ▸ Audit log | move + tab |
| 8 | `analytics` | Analytics | Settings | Settings ▸ Usage | move + tab |
| 9 | `approvals` | Approvals | Work | — | **delete as destination**; Home inbox + inline card |
| 10 | `swarm` | Swarm | Work | Work ▸ Runs | rename + tab |
| 11 | `collaboration` | Collaboration | Chat | Chat ▸ Rooms | merge |
| 12 | `team` | Team | Team | **Team** | keep (default) |
| 13 | `providers` | Providers | Team | Settings ▸ Providers | move |
| 14 | `skills` | Skills | Team | Knowledge ▸ Skills | move + tab |
| 15 | `spaces` | Spaces | Knowledge | — | **freeze** (hidden, off by default) |
| 16 | `custom-agents` | Agents | Team | **Team** ▸ Roster | keep as default |
| 17 | `chief-of-staff` | Chief of Staff | Team | — | **delete** (becomes a Home card) |
| 18 | `employee-tools` | Tool policy | Team | Team ▸ Employee ▸ Tools | tab on the person |
| 19 | `agents` | MCP | Team | Settings ▸ Integrations ▸ MCP | move |
| 20 | `inbox` | Mailbox | Settings | Settings ▸ Email | move |
| 21 | `memory` | Memory | Knowledge | **Knowledge** | keep (default) |
| 22 | `files` | Files | Knowledge | Knowledge ▸ Files | tab |
| 23 | `notes` | Notes | Knowledge | Knowledge ▸ Notes | tab |
| 24 | `projects` | Projects | Knowledge | Knowledge ▸ Projects | tab |
| 25 | `outputs` | Outputs | Knowledge | Work ▸ Outputs | move + tab |
| 26 | `integrations` | Integrations | Settings | Settings ▸ Integrations | tab |
| 27 | `remote` | Remote Access | Settings | Settings ▸ Remote access | tab |
| 28 | `settings` | Settings | Settings | **Settings** | keep (default) |

**Resulting rail:** Home · Chat · Work · Team · Knowledge · Settings. `home` is a new view id replacing `dashboard` as the landing page; `/` resolves to it.

- **Never:** delete a view from the union before its destination exists in the rail.
- **Never:** mark anything "later". Later is how a rail of 6 ships with 28 routes.

---

## S2 · Day 5 · 5 h — The 6-item rail

1. `APP_NAV_ITEMS` → Home, Chat, Work, Team, Knowledge, Settings.
2. `APP_AREAS` → 6 areas; every surviving view in exactly one. `areaForView()` throws on unmapped views, so an omission is a type error, not a runtime surprise.
3. Add `VIEW_ALIASES` entries for every retired id so old bookmarks resolve.
4. Extend `app-navigation.test.ts`: rail length is 6; no view in two areas; every id reachable; every alias resolves.
5. Prune the command palette in `app.tsx` (~line 5111 maps `APP_NAV_ITEMS`) or the 28 destinations survive invisibly.

**Accept:**
```bash
pnpm typecheck                       # green
pnpm vitest run app-navigation       # green
grep -c "id:" apps/frontend/src/app-navigation.ts | head -1   # 6 in APP_NAV_ITEMS
```
Rendered rail shows 6 at 390 and 1440.

- **Trap:** `home` is a new view id. `/` must resolve to it, and `dashboard` must alias to it — otherwise the landing page is unreachable and every existing link to `/dashboard/` 404s.
- **Never:** keep a "hidden" nav item for a retired destination.

---

## S3 · Day 5–6 · 8 h — Home is the needs-you inbox

1. `/` renders: **Needs you** (pending approvals, newest first) → **Working now** (agents/runs with `runStatus: running`) → **Done today**.
2. The approval card shows actor, target, action, the frozen input diff, the `input_hash` prefix, expiry, and approve/deny — inline, no navigation.
3. Reuse `approvals-routes.ts`, `pending-approvals.ts` and `RoomApprovalReview.tsx`. Do not fork a second approval UI; two approval components is how a product gets two truth sources.
4. Denied or approved cards disappear without a manual refresh.
5. Empty state names what the employee is doing and when it last finished something.

**Accept:** approving a real pending run from `/` takes one click; the hash is visible on the card; the card's action targets the run it displays (assert the id match in a test — a card that approves a different run is the worst bug in this product).

- **Never:** fetch "the latest pending approval" instead of binding the card to its own id.

---

## S4 · Day 6 · 5 h — The employee page is a person

1. Page: avatar, name, role, current goals, recent work, then tabs — **Memory**, **Tools**, **Access**, **Runs**.
2. Move tool policy (`employee-tools`) and access grants into tabs; delete both as destinations.
3. Show authority plainly: "acts as: <invoker>", "tools: N granted, M require approval".
4. Every run links to its evidence bundle.

**Accept:** a grep of the app finds no destination that configures an agent outside this page.

---

## S5 · Day 6 · 4 h — One approval card, two surfaces

1. Extract one card used by Home, the room thread, and the Slack renderer (`slack-approval.ts`, `slack-approvers.ts`).
2. Identical fields and labels: actor, target, action, hash prefix, expiry, approve/deny, stale-hash refusal text.
3. Golden test: one payload renders identical semantic content in both surfaces, compared field by field.
4. A Slack decision appears in the web inbox within one refresh, and vice versa.

**Accept:** parity test green; cross-surface decision visible without a manual reload; identical refusal string.

- **Never:** dump a truncated diff into Slack. Show hash + summary, link to the web card for the full text.

---

## S6 · Day 7 · 5 h — Retire the 22 routes

1. 308 map: every retired id → `/<dest>/` or `/<dest>/?tab=<x>`.
2. Delete the route modules; `pnpm routes:generate` then `pnpm routes:check`.
3. Crawl the built site for `/approvals/`, `/dashboard/`, `/agents/`, `/chief-of-staff/`, `/employee-tools/`, `/collaboration/`, `/swarm/`, `/analytics/`.
4. Grep `apps/desktop` for hardcoded paths before deleting — the Electron shell may link them.

**Accept:** zero 404s in the crawl; zero references in docs; `routes:check` green; every retired id resolves to a real page.

- **Trap:** `routes/table.ts` (142 entries) is generated. Hand-editing it makes the next generate revert your work and the test pass on stale output.

---

## S7 · Day 7 · 5 h — Agent presence from the room DO

1. Extend presence in `conversation-room-do.ts` to `actor_kind: agent` with `working` / `waiting-on-approval` / `idle`, derived server-side from reply claims and run status.
2. Keep the 60 s TTL and socket cap.
3. Delete the UI inference that reads active handoffs (`ConversationRoomPresence.tsx`); read the server field.
4. Ship behind `SHIBA_AGENT_PRESENCE_V2`, default off; flip after a dogfood day.

**Accept:** killing a run flips the chip to `idle` within TTL; no handoff-derived presence remains; a test covers agent death mid-run.

- **Never:** write presence on every keystroke — the DO hibernates and each write wakes it.

---

## S8 · Day 7 · 5 h — Multiplayer invariants

Three tests, each red on `main` before the fix:

1. **Conflicting instructions:** two humans ask one employee for contradictory work; the router (`collaboration-router.ts`, `collaboration-router-rank.ts`) surfaces the "Who should take this?" card rather than silently picking.
2. **Per-invoker authority:** an employee acting for user B never inherits A's approval, credentials or memory scope. Two users, one employee, one run each; assert the approval actor and credential scope.
3. **Memory scopes:** every write carries personal / employee / team; a narrower-scope reader is refused. Test the refusal, not just the allow.

**Accept:** three red→green test names in the PR body.

- **Never:** fix any of these by widening access.

---

## Merge order on days 4–7

| Day | Track A (proof) | Track B (surface) | Shared files |
|---|---|---|---|
| 4 | container exec, PR, ordering | S1 mapping (docs only) | none |
| 5 | journey runner, two runs | S2 rail → S3 inbox | none |
| 6 | video, run doc, claims | S3 finish → S4, S5 | `index.astro` (A) vs `app.tsx` (B) — disjoint |
| 7 | gate, channels, handoff | S6, S7, S8 | `verification.md` (A) — B does not touch it |

Rules:
- Merge order within a day: docs → `apps/web` → `apps/frontend` (B) → `apps/backend` (A), one at a time, `pnpm typecheck` after each.
- S2, S3, S6 merge in one window. A rail without retirement is a broken nav, not a finished one.
- S7 merges flagged-off. Nobody sees the new presence until it has been dogfooded.
- If the day slips, cut S5 (parity) first, then S4 (employee page). Never cut S2/S3/S6 as a unit, and never cut S7's flag.

## Gate additions for day 7

The week gate gains two rows when this track is in play:

| Check | Pass condition |
|---|---|
| Surface | rail renders 6, `/` approves in one click, zero dead routes in the crawl |
| Multiplayer | three invariant tests green, presence server-authoritative behind the flag |
