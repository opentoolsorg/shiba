# Dashboard design and structure audit — 2026-12-07

Point-in-time record. Scope: `apps/frontend/src` (252 non-test components), tokens generated from `design.md` into `packages/theme/tokens.css`, app styles in `apps/frontend/src/styles.css`. Base: `main` at `1764f98b`.

Method: counts come from grep over the source and from reading components. No screen was rendered and no browser walkthrough was run. This is evidence of code structure, not of how each screen looks.

Rule sources: the Baseline UI, Fixing Accessibility and Fixing Motion Performance rule sets published on ui-skills.com.

## Already passing

- No `transition-all`, `h-screen` or `backdrop-blur`. `h-dvh` is used 11 times.
- Balanced headings and no-orphan body text are set globally in `styles.css`.
- Press feedback is 150ms and sits inside `prefers-reduced-motion`.
- `tabular-nums` appears on 54 data elements.
- Colour, radius, shadow and motion are CSS variables with a light and a dark theme.

## Brand and visual findings

| # | Finding | Evidence | Severity | Addressed by |
| --- | --- | --- | --- | --- |
| 1 | Brand colour disappears in dark mode | Light primary `#3b32e8`, dark primary `#3b3b42` (grey) | High | #544 |
| 2 | Flat type hierarchy | `text-[12px]` 998 uses, 13px 112, 14px 38; `font-medium` 577 against `font-semibold` 554 | High | Not started |
| 3 | Two muted text tokens share one colour | `--muted-foreground-1` and `-2` both resolve to `--muted` | Medium | #544 |
| 4 | Nine corner radii in use | 4, 6, 7.2, 8, 10, 12, 16, 24px and full | Medium | #545 |
| 5 | Three shadow systems | `--sh-card` 47 uses, Tailwind defaults about 60, `--shadow-card` as a second name | Medium | #544, #545 |
| 6 | Status colours clash with the indigo palette | Success `#7CB342`, spot `#f0127f` | Medium | #544 (success only) |
| 7 | Hard-coded hex in components | About 96 literals | Medium | #545 (27 left on purpose) |
| 8 | Employee names use a system serif | Iowan Old Style, Palatino, Georgia: differs per OS | Low | Not started |
| 9 | Small rule breaks | 41 `tracking-*` overrides, `z-[9999]`, `z-[1]` | Low | #545 |

## Structure findings

| # | Finding | Evidence |
| --- | --- | --- |
| S1 | Eight page-header patterns for one job | `ViewHeader`; five hand-rolled 48px headers (`ApprovalsView`, `ActivityView`, `ActivityReportView`, `AnalyticsView`, `ExtensionSkillsView`); serif `PageHeader`; local headers in `MarketplaceView`, `SkillsView`, `TasksHomeView`, `TeamWorkspaceView` |
| S2 | Three empty-state components, two with the same name | `EmptyState` in `components/surface.tsx` and in `components/ui/ContextPanel.tsx`, plus `ViewEmpty` |
| S3 | No shared card, section, list row or table for page content | Card chrome is written four ways; `TeamWorkspaceView` defines its own button and panel constants |
| S4 | Nested scroll areas | `WorkView` 6, `WorkPeek` 4, `AgentExperience` 3, `SkillsView` 2; `app.tsx` also wraps views in a scroll area |
| S5 | Missing loading, empty or error states | `WorkListView`, `WorkBoardView`, `WorkTimelineView`, `SkillsView`, `EmployeeWorkspace`; `TeamWorkspaceView` has no skeleton |
| S6 | Legacy tokens | `--line` and `--ink-2` in about 48 files against `--border-1` in about 127 |
| S7 | Oversized files | `app.tsx` 7,658 lines, `CollaborationView.tsx` 2,522, 23 more over 600 |
| S8 | Clipping risks | `TasksHomeView` dropdown positioned inside a scroll area; `CollaborationView` `min-h-[400px]` with `overflow-hidden` |

## Multiplayer data that already exists

Workspace members, roles (owner, admin, member), invitations, groups, rooms and direct messages, presence in rooms, reactions, pins, follows, mention and handoff notifications, handoff lineage, task owner and reviewer, approvals with approver limits, an audit log route.

Not found: free-form comments on tasks, runs or approvals; a team activity feed; presence outside rooms; a who-is-viewing indicator; a role permission matrix.

## Reference patterns

Taken from a read of one open-source team workspace app (`nightly-labs/openbot`). Its licence is PolyForm Noncommercial, so only the ideas below are recorded and no code may be copied.

- A "Needs you" group pinned at the top of the sidebar, each row carrying a verb: Answer, Review, Take over.
- A requests inbox docked above the composer that groups questions and approvals and is keyboard-answerable.
- A role by agent access grid with four levels and a "set all" control.
- A waiting-for-replies tracker for delegated work.
- A stopped-task card with Reassign and Cancel.
- An invite panel: email or link, role chosen at invite, pending list with expiry and revoke.
- A connection notice with separate copy for loading, reconnecting and unreachable.
- One slotted list row used in about 80 files, with cards in 2.
- Hierarchy from text colour tiers and weight; page titles are 15px. No shadow on cards.

Not present in that app: approvals routed between people, avatar stacks in chats, a shared empty-state component.

## Skill review — 2026-12-08

Eight read-only reviews of the source, one per skill from `jakubkrehel/skills`: break, better-layout, better-accessibility, better-typography, better-colors, better-ui, better-motion and better-writing. Base: `feat/single-chat-box` at `10b27212`. Colour and polish reviews read the #544 and #545 branches. Items marked "checked" were re-read in the code after the review.

### Prototype blockers

| # | Finding | Evidence | Fix PR |
| --- | --- | --- | --- |
| R1 | The single chat box only appears for a custom employee in the personal workspace, on a non-default thread with no older messages | `app.tsx` `runtimeMainEmployee` (checked) | `fix/chat-journey` |
| R2 | A failed send deletes the typed text | `BotRuntimeChat.tsx` send handler clears the draft before streaming (checked) | `fix/chat-journey` |
| R3 | "Turn into task" is disabled whenever the draft is empty, with no visible reason | `BotRuntimeChat.tsx` | `fix/chat-journey` |
| R4 | The task composer says a repository is required for reports and research | `TaskComposer.tsx` (checked) | `fix/work-journey` |
| R5 | Work empty states say "Add a task below" with nothing below | `WorkListView.tsx`, `WorkView.tsx` (checked) | `fix/work-journey` |
| R6 | Loading, error and no search results all show "No tasks yet" | `WorkView.tsx` → `WorkListView` | `fix/work-journey` |
| R7 | Members shown as raw user ids; remove, leave and owner promotion run in one click; invite link never shown | `TeamWorkspaceView.tsx` (checked) | `fix/team-members` |
| R8 | Focus is lost after Approve or Reject | `ApprovalCard.tsx`, `WorkspacePanel.tsx` | `fix/approvals-and-shell` |
| R9 | Team, Approvals and Tasks hidden in a sidebar list that starts closed | `layouts/AppShell.tsx` | `fix/approvals-and-shell` |

### Quick fixes

| # | Finding | Evidence | Fix PR |
| --- | --- | --- | --- |
| Q1 | Two fused class names drop dividers and the filter shape | `ApprovalsView.tsx` (checked) | `fix/approvals-and-shell` |
| Q2 | Danger text 3.2–3.8:1 and success text 2.5:1 in light mode | `--destructive` is `var(--danger)` (checked) | #544 |
| Q3 | Selected sidebar item has the sidebar's own colour | `ui/ContextPanel.tsx`, `styles.css` | `fix/approvals-and-shell` |
| Q4 | Chat composer has no visible focus; whole transcript is one live region | `BotRuntimeChat.tsx` | `fix/chat-journey` |
| Q5 | Inputs under 16px zoom the page on iOS | `BotRuntimeChat.tsx`, `CustomAgentsView.tsx`, `ApprovalsView.tsx`, `WorkView.tsx` | Work files only in `fix/work-journey` |

### Not yet scheduled

- **Words:** one term each for employee, Hire employee, chat, task, Models and Reject; jargon errors rewritten with a next step.
- **Type scale:** five steps (24, 16, 14, 12, 12 mono); retire 13px; the wizard's step headings are larger than its title.
- **Shapes:** one segmented control instead of four; one primary button colour; nested radii in menus and board columns; border-only content cards.
- **Motion:** the side panel and dialogs fade only and skip their exit; tooltip animation classes are inert without the Tailwind plugin; theme change animates every colour.
- **Colour:** retire `--spot`; give `--info` its own hue; legacy aliases still in use (`--line` 266 lines, `--ink-2` 188).
- **Accessibility:** no focus move, title change or skip link on view change; selects that act on change; toast-only send errors.

## Not verified

- No rendered screens, screenshots or contrast measurement in a browser.
- Grep counts include every match, including a few in comments.
- The reference app was read as source, not run.

## Notes for AI

- This file is a dated record. Do not treat it as the current state; re-run the counts before quoting them.
- The plan that acts on it is `docs/plans/2026-12-07-dashboard-layout-and-team.md`.
- `packages/theme/tokens.css` is generated from `design.md`. Never edit it by hand.
- Do not copy code from the reference app: its licence forbids commercial use.
