# Dashboard layout and team surfaces — 2026-12-07

Evidence: `docs/audits/2026-12-07-dashboard-design-audit.md`. Navigation target: `docs/plans/2026-12-04-ia-map.md`.

## Problem

Dashboard views look and behave differently from each other. The same job is done by eight header patterns, three empty-state components and four card styles. Several views nest scroll areas or have no loading and error state. Team features exist in the backend (members, roles, invitations, presence, handoffs, owner and reviewer) but the team screens do not present them as one multiplayer workspace.

## Non-goals

- No backend or API change in phases 1 to 4.
- No navigation restructure beyond what `2026-12-04-ia-map.md` already decides.
- No change to approval rules, approver limits or run behaviour.
- No marketing-site redesign. Token changes reach it only through the shared theme.
- No code taken from the reference app named in the audit.

## Current fit

- Tokens are generated from `design.md` into `packages/theme/tokens.css`.
- Existing primitives stay and are extended: `ViewHeader` and `ViewGroup` in `components/ui/ViewChrome.tsx`, `MainCard` and `ContextPanel` in `components/ui/ContextPanel.tsx`, `LoadErrorState`, `ConfirmDialog`, `Tabs`.
- View ids and aliases follow the non-orphan rule in the IA map.
- Team data comes from existing routes: `/api/workspaces`, `/api/collaboration/*`, `/api/notifications`, team work tasks, `/api/activity`.

## Decisions

| # | Question | Answer |
| --- | --- | --- |
| D1 | Update the theme test literal on #544 from the old success green to the new one? | Decided: yes (merged in #544) |
| D2 | What happens to the uncommitted edits in `app.tsx`, `AgentThreadList.tsx`, `AgentsPanel.tsx`, `BotRuntimeChat.tsx`, `CustomAgentsView.tsx`, `SkillsView.tsx`, `team-workspaces-client.ts`? | Open: owner decides |
| D3 | Team as a primary destination | Open: the IA map still needs human review |
| D4 | Cards without shadows, with shadows only on menus and dialogs | Proposed: border-only content cards (the skill review found 127 of about 177 cards already have no shadow) |
| D5 | Comments, team activity feed, who-is-viewing | Later; separate plan with backend work |

## Phases

Each phase is one PR unless split by area as noted. Every PR runs eslint, `tsc`, the frontend tests and the fixture browser harness with before and after screenshots. Tests are changed only with owner approval.

| Phase | Scope | Acceptance check |
| --- | --- | --- |
| 0 | Land #543, #544 and #545: fix their failing checks, browser check of #544 and #545 together | Required checks green; screenshots of light and dark attached |
| 1a | Shared primitives: page shell with one scroll owner, `ViewHeader` with actions and tabs, section, card, list row, one `EmptyState`, table, page skeleton | Primitives covered by tests; no view changed yet |
| 1b | Move Work, Tasks and Approvals onto the primitives | One header pattern and one scroll area per view in this area |
| 1c | Move Employees, Skills and Marketplace | Same check |
| 1d | Move Settings, Team and Activity; replace `--line` and `--ink-2` | Same check; zero legacy token uses in moved files |
| 2 | Loading, empty, error and permission states on Work list, board and timeline, Skills, employee workspace and Team; four-step type scale with one weight per role | Each listed view renders all four states in fixtures |
| 3a | Team home: members with presence, pending invitations, owner and reviewer per task, approvals waiting on a person | Renders from existing routes in a team workspace fixture |
| 3b | Role access grid; invite panel with role at invite, expiry and revoke | Role change and revoke work against existing routes |
| 3c | "Needs you" group in the sidebar; requests inbox above the composer; waiting-for-replies and stopped-task cards in rooms | Keyboard-answerable; approval decisions still pass approver limits |
| 4 | Split `CollaborationView.tsx` and the `app.tsx` view switch | No visual diff in screenshots |

## Status

| Item | State on 2026-12-09 |
| --- | --- |
| Audit | Written; skill-review findings added 2026-12-08 |
| Phase 0 (#543, #544, #545) | Merged |
| Phase 1a primitives (#552) | Merged; almost no view uses them yet |
| Phases 1b to 1d (move views onto the primitives) | Not started as such. Employees (#589), Providers (#588), Team conversations (#591), Work states (#558) and Files states (#586) were reworked page by page instead |
| Phase 2 states | Partly done: Work list (#558), Files (#586), chat history load (#561). Skills, board and timeline remain. Type scale not started |
| Phase 3 team surfaces | Partly done: member confirmations, invite link and explicit role save (#559), workspace switcher (#555). Team home, role grid and "Needs you" not started |
| Phase 4 split files | Not started |
| Onboarding | Moved to its own plan, `2026-12-09-onboarding.md` |

## Living doc

`docs/product/ai-employees.md` owns team and approval behaviour. `design.md` owns tokens. Layout primitive usage belongs in the nearest `AGENTS.md` under `apps/frontend` once phase 1a merges.

## Notes for AI

- Delete or archive this plan when phase 4 merges; do not use it as architecture.
- The edits named in D2 are still uncommitted in one local checkout; check before touching those files.
- 19 fixture browser checks already failed on unrelated surfaces when this was written. Record a baseline on `main` before judging a PR.
- `wrangler dev` stops with "More than one account available" on a machine with several Cloudflare accounts. A Vite build driven by Playwright with fixture `/api` answers works for screenshots.
- A CI `check` that hits the 30-minute limit after "Egress is over the account limit" is an infrastructure failure; re-run the failed job.
- `FilesView.test.tsx` and `app.test.tsx` time out at 5 seconds under load and pass alone.
- Reference patterns in the audit are ideas only. The source app's licence forbids commercial reuse of its code.
