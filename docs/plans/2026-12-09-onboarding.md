# One onboarding for the dashboard — 2026-12-09

Status: proposal. No code changed. Decisions below are proposed answers that
need the owner's sign-off before Phase 1 starts.

## Problem

A new person should get from sign-in to a first useful result quickly:
create an AI employee, connect a model, chat with it, turn the chat into a
task, approve it, see the result, and later invite the team.

Today the dashboard has several overlapping setup surfaces, each counting a
different set of steps. Nothing agrees on what "set up" means:

- A thin bar on top of every page, Settings included: "Finish setup — 7 steps
  left · Next: Describe your goal · Steps · Continue · Dismiss". Dismissing it
  opens a one-time popup ("Your first task is waiting") with the same list.
- A full-page guide ("From first launch to your first result") with six
  stages. It opens by itself on the chat view for new accounts.
- Inside that guide, a 12-question form-like conversation (how you heard,
  name, team, goal, audience, acceptance, role, help, employee, context,
  connections, review). Only goal, audience and acceptance are required. It
  ends with a saved brief that starts no work.
- A link from that conversation to an "Advanced setup guide", a four-step
  modal about channels, ACP adapters and model routing. That modal links to a
  third checklist about GitHub, sandbox runners, model keys, Cloudflare and
  Slack, which is meant for operators.
- An account-menu item "Setup n/6". It counts the operator checklist but
  opens the first-run guide.
- A sidebar "Get started" checklist with 7 items, stored only in the browser.
- For team workspaces, a separate team task draft form.

Chat cannot answer until a model is connected. The guide only links out to
Settings ▸ Providers to fix that, which takes the person out of the flow. The
first-task brief uses words like "audience" and "acceptance", and saving it
starts no work, so the person never reaches a result inside onboarding.

## Non-goals

- No change to the approval gate. Nothing runs before a human approves it
  (`docs/product/ai-employees.md`, "No sandbox starts before the required
  human approval").
- No new provider or model-routing behaviour. Model connection reuses the
  Providers page work (PR #588).
- No billing, plan picker or marketing survey questions in setup.
- No change to operator or deployment setup (Cloudflare, sandbox runner,
  GitHub app). It moves out of the end-user path and is not redesigned here.
- No change to the navigation targets in `docs/plans/2026-12-04-ia-map.md`.

## Current fit

What the new flow must keep:

- **Server-held progress.** `GET/PUT /api/onboarding/progress`
  (`apps/backend/src/onboarding-progress.ts`) stores a draft with
  `currentStep`, `completedSteps`, `skippedSteps`, `employeeId`,
  `employeeVersion`, `employeeTemplateId`, `goal`, `preparedAt`, plus
  `dismissedAt`, `connectionVerifiedAt`, `firstSuccessfulRunAt` and
  `activatedAt`. Activation means a human accepted a deliverable; dismissing
  never activates. The steps the new flow needs (`employee`, `goal`,
  `review`) are already allowed values, so the early phases need no backend
  change.
- **Team task draft.** `/api/onboarding/progress/team-task`
  (`apps/backend/src/team-onboarding-task.ts`) stages a team first task.
- **Derived journey.** `apps/frontend/src/onboarding-journey.ts`
  (`deriveJourney`, `shouldOpenJourney`) works out each stage from server
  state, so a reload resumes in place. This becomes the single source of
  truth for "what is left".
- **Shared status.** `packages/shared/src/onboarding-status.ts`
  (`deriveOnboardingStatus`) feeds the top bar and the backend's progress
  response. It counts brief fields as steps.
- **Provider readiness.** `providerReadiness` in `app.tsx` (ready, pending,
  label, findings) already answers "is a model connected". It covers a plan
  connection, an API key or the deployment gateway.
- **One chat box with "Turn into task".** This is already on main. Work that
  needs approval becomes a task card in the chat. That is the natural place
  for the first task, the approval and the result.
- **Checklist.** `apps/frontend/src/onboarding-checklist.ts` and
  `components/OnboardingChecklist.tsx` render in the rail. They are enabled
  once setup is finished or skipped, and their state lives in `localStorage`.

### Current surfaces (origin/main) and when each appears

| Surface | Shown when | Finding |
|---|---|---|
| `OnboardingJourney` (+ `onboarding-journey.ts`) | Opens by itself on the chat view for a signed-in account with no `activatedAt`, no `dismissedAt` and no earlier completed work; also opened from the "Setup" menu item | Keep the logic and replace the page. It has six stages, but the model stage only links out |
| `ConversationalOnboarding` | The "task" stage inside the journey | It asks 12 questions, three of them required and jargon-heavy, and ends in a brief that starts no work. Replace it |
| `OnboardingNudgeBanner` | Every view, Settings included, when progress is not activated, nothing else is open and the account is personal | This is the "7 steps left" bar. It counts brief fields as steps. Delete it |
| `OnboardingNudgePopup` | Once, after the banner is dismissed | A dismissal that triggers another prompt. Delete it |
| `FirstRunWizard` ("Advanced setup guide") | From the conversation's "Advanced setup guide" button, or for non-email sign-in | Channels, ACP adapters and model routing are operator and engineering ideas. Delete it from the end-user path |
| `OnboardingModal` (operator checklist) | From the wizard's checklist link. `detectSetupSteps` also feeds the "Setup n/6" menu item | Deployment setup. Move it to an operator-only Settings section |
| "Setup n/6" account-menu item | Always, once the count loads | Counts operator steps but opens the user guide. Delete it |
| `OnboardingChecklist` (rail) | After setup is finished or skipped, until done or dismissed | Keep it as the one place where unfinished setup comes back |
| `TeamOnboardingDraft` | "Set up a team task" on the team Work page, or the journey in a team workspace | A separate form whose copy says "Saved drafts start no work". Fold it into the same flow |
| `SetupCards`, `IntegrationsSetupCard`, `ReasonNetworkSetup`, `PersonalExecutionSetup` | Inside Settings, Integrations, Slack and room panels | Feature settings cards, not onboarding. Out of scope. Never render setup prompts on top of them |

Overlaps today:

- The top bar and the sidebar checklist both show on every page after a skip.
- Two step counts are visible at once: "7 steps left" (the bar) and "Setup
  n/6" (the menu). Neither matches the six journey stages or the seven
  checklist items.
- Inside the guide, the user can open the Advanced guide, and from there the
  operator checklist. That makes three stacked setup layers.

### Patterns borrowed from the reference app (ideas only, described in our own words)

1. **One takeover, then it gets out of the way.** The first visit hides the
   rest of the app and shows one focused setup screen. A visible "Skip" is
   always there. If saving the skip fails, the person still gets into the app.
2. **Setup that needs no model.** The setup questions and replies are
   prepared, not generated, so setup works before any model is connected.
3. **Few questions, each with tap-to-answer choices and a free-text
   fallback.** About four questions, and invited members get fewer.
4. **Answers become suggestions.** The chosen kind of work picks a suggested
   employee and two or three starter tasks, shown as one-tap choices.
5. **Server-held session with a revision number.** Every answer is saved, so
   a reload or a second device resumes at the same step. Half-typed text is
   kept locally per step.
6. **It ends inside real work.** Finishing starts the first task and lands
   the person in that task's chat thread, not on a dashboard. The setup
   screen stays until the destination has painted, so nothing flashes.
7. **Model connection is optional and inline.** A "connect your own
   subscription" card sits in the flow. The checklist ticks the item by
   itself once a connection exists.
8. **One quiet place for the rest.** After setup, a small progress ring with
   "Get started n/7" sits in the sidebar footer. It opens a popover
   checklist, shows a one-time tooltip pointing at it, and can be hidden.
   Team invites, tools and imports live there, not in the setup flow.

## Decisions

Decisions 3, 9 and 11 were decided on 2026-12-09 by the owner. The rest are
proposed answers that still need the owner's sign-off.

1. **One flow, three screens to the first result.** The flow is choose an
   employee, connect a model (shown only if needed), then a first task in
   chat. Approval and result happen in the chat thread, not in setup screens.
   *Proposed: yes.*
2. **The model step is inline and conditional.** It is hidden when
   `providerReadiness.ready` is already true, for example with a deployment
   gateway. It embeds the same "Connect a model" component as Providers (PR
   #588) instead of linking away. *Proposed: yes. Phase 2 depends on #588
   being merged.*
3. **The model step can be skipped, but the composer says why it is
   blocked.** Skipping takes the person to the chat with the first task
   pre-filled. The send button reads "Connect a model to send" and opens the
   same inline connect dialog. The blocked state stays until a model
   works. **Decided 2026-12-09 by owner: skippable.**
4. **The brief questions go.** Goal, audience and acceptance stop being
   separate required steps. The first chat message is the goal. "Turn into
   task" builds the task. *Proposed: yes.* The server fields stay for now
   and are written as empty strings or marked skipped.
5. **The "7 steps left" bar, its popup and the "Setup n/6" item are
   deleted.** What remains of setup comes back only through the rail
   checklist, which is never drawn over Settings. *Proposed: yes.*
6. **The checklist has five items, in this order:** Connect a model ·
   Create your first employee · Approve your first task · Invite your team
   · Connect Slack or an app. The first three tick from server state. The
   rest tick when the person visits them, as today. *Proposed: yes.*
7. **Team invite comes last and can be skipped.** It is never a setup
   screen. After the first accepted result, a one-time "Invite your team"
   card appears at the end of that chat thread, and the checklist item
   stays. *Proposed: yes.*
8. **Invited members of a team workspace skip the employee screen.** They
   land in chat with the team's employees and a starter prompt.
   `TeamOnboardingDraft` folds into this path. *Proposed: yes.*
9. **Operator setup moves to Settings ▸ Deployment, for owners only.**
   This covers Cloudflare, the sandbox runner and ACP adapters. It leaves
   the user onboarding entirely. **Decided 2026-12-09 by owner.**
10. **Checklist state moves server-side later.** For now it stays in
    `localStorage`, scoped as today. A backend phase can add it to
    `/api/onboarding/progress` so it follows the account. *Proposed: defer
    to Phase 5.*
11. **Starter tasks are fixed per role template.** Each role template has
    two or three hand-written starter tasks. The model does not generate
    them, so screen 3 works before a model is connected. **Decided
    2026-12-09 by owner.**

## Target flow

Every screen has one primary action and a "Skip setup" link in the top
corner. Skip writes `dismissedAt`, enables the checklist and opens chat.
Progress shows as "Step n of 3" text; there is no step rail with seven
labels. A reload resumes at the saved `currentStep`.

1. **Pick your first AI employee.**
   - The person sees: "What should your first AI employee help with?"
     There are five to six role chips from the existing role templates
     (`CUSTOM_AGENT_ROLE_TEMPLATE_IDS`), each with a one-line description,
     and an "Or describe it" text field. If the account already has saved
     employees, they appear first under "Use one you have".
   - Primary action: **Create employee**. It saves the profile through the
     existing employee save path, with the template's default name, which
     can be edited later.
   - Saved: `employeeId`, `employeeVersion`, `employeeTemplateId`,
     `currentStep: "goal"` (or `"employee"` while still on this screen).
   - Skipped automatically: when the person was invited to a team workspace
     (Decision 8).
2. **Connect a model** (only when no model is ready).
   - The person sees: "<Employee> needs a model to think with." There is
     one embedded connect panel (PR #588) and a live status line ("Checking…",
     "Connected: <model>").
   - Primary action: **Connect**. Once readiness turns true, the screen moves
     on by itself.
   - Secondary action: "Do this later" (Decision 3). Chat then shows
     "Connect a model to send" until a model works.
   - Saved: nothing new. Readiness is read live, and `connectionVerifiedAt`
     is already written by the server.
3. **Give <employee> a first task.**
   - The person sees: the real chat composer, opened on a new thread with
     the employee. Above it are two to three hand-written starter-task
     chips, fixed for the chosen role template (Decision 11). Tapping one fills the composer.
   - Primary action: **Send**. The setup screen hands off to the chat thread
     and waits until the thread has painted before it goes away. If the
     reply proposes work that needs approval, the existing "Turn into task"
     card appears inline.
   - Saved: `goal` (the first message), `currentStep: "review"`. When the
     task card is created, `preparedAt` is set.
4. **Approve and see the result** (in the chat thread, not a setup screen).
   - The task card's own Approve button starts the run. Progress and
     deliverables appear in the thread. The person accepts the result there.
   - Saved: the server's existing `firstSuccessfulRunAt` and `activatedAt`.
   - After acceptance, a one-time "Invite your team" card appears at the end
     of the thread, with **Invite** and **Not now**.

After the flow ends, or is skipped or closed, the person lands in Chat. Empty
states point at the next real action, not at setup. An empty Work page says
"Tasks you approve in chat show up here". An empty employee list offers
**Create employee**.

## Components: keep, merge, delete

| Component | Fate |
|---|---|
| `onboarding-journey.ts` | **Keep.** Reduce to `employee`, `model`, `task`, `result`. This becomes the single source for the flow and the checklist's server-backed items |
| `OnboardingJourney.tsx` | **Replace** with a slim `FirstRunFlow` host that renders screens 1–3 and owns skip and hand-off |
| `ConversationalOnboarding.tsx` | **Delete.** Screen 1 reuses its role choices, and screen 3 is the real composer |
| `OnboardingChecklist.tsx` + `onboarding-checklist.ts` | **Keep.** Use the five items from Decision 6, add a one-time tooltip and hide it on Settings |
| `OnboardingNudgeBanner.tsx`, `OnboardingNudgePopup.tsx` | **Delete**, along with the nudge state in `app.tsx` |
| `FirstRunWizard.tsx` | **Delete** from the user path. It is still the only guide for non-email (Access) sign-in (`openFirstRun` falls back to it). Point that path at `FirstRunFlow` without server saves in Phase 3, then remove the wizard |
| `OnboardingModal.tsx` | **Move** into an owner-only Settings section. Remove `detectSetupSteps` from the rail |
| `TeamOnboardingDraft.tsx` | **Merge** into the invited-member path (Decision 8), then delete it |
| `packages/shared` `deriveOnboardingStatus` | **Simplify** to the same four stages so the backend response and the frontend agree. This is a shared-package change in Phase 4 |
| `SetupCards`, `IntegrationsSetupCard`, `ReasonNetworkSetup`, `PersonalExecutionSetup` | **Untouched** (feature settings) |

## Phases

Each phase is one PR and changes the frontend only, unless stated
otherwise. Every phase's acceptance includes a browser walkthrough on a fresh
account and on a returning account, recorded in the PR's QA handoff.

1. **Remove the noise.** Delete the top bar, the popup and the "Setup n/6"
   item. Remove the "Advanced setup guide" link from the user path. Never
   render setup prompts on Settings.
   *Acceptance:* new account, skip setup, then open Chat, Work, Settings ▸
   Providers and Settings ▸ General. No setup bar appears anywhere, and the
   rail checklist is the only setup prompt. Unit tests for removed
   components are deleted, and the `app.test.tsx` cases for the banner are
   updated.
2. **Inline model connection** (after #588 merges). Add the model screen,
   embed the connect component and move on by itself once readiness turns
   true. Make the step skippable (Decision 3) and add the "Connect a model
   to send" composer state, which stays until a model works.
   *Acceptance:* fresh account with no gateway: connect a key inside setup
   and the screen moves on without visiting Settings. Fresh account with a
   gateway: the screen never shows. Skip: the composer shows the blocked
   state, the dialog connects, and the person can send.
3. **The three-screen flow.** Add `FirstRunFlow` with the employee picker
   and the hand-off into a real chat thread with starter chips. Add 2–3
   hand-written starter tasks to each role template (Decision 11). Delete
   `ConversationalOnboarding` and the stage page.
   *Acceptance:* fresh account: pick a role, connect a model, send a starter
   task, see "Turn into task", approve inline, see the result and accept it.
   Then `activatedAt` is set and the "Invite your team" card shows once.
   Reload at each screen and the flow resumes at the same screen. Skip at
   each screen and the person lands in Chat with the checklist.
4. **One status source.** Simplify `deriveOnboardingStatus` and
   `deriveJourney` to the same four stages. Move `OnboardingModal` to Settings
   ▸ Deployment for owners, with Cloudflare, the sandbox runner and ACP
   adapters (Decision 9). This touches the shared and backend packages, so
   it needs backend tests.
   *Acceptance:* the `/api/onboarding/progress` response's `status` and the
   rail checklist agree for fresh, mid-flow, skipped and activated accounts.
   A non-owner cannot see the deployment section.
5. **Team members and the server-side checklist.** Invited members skip the
   employee screen, and `TeamOnboardingDraft` is removed. Optionally,
   checklist state is stored in `/api/onboarding/progress` (backend).
   *Acceptance:* invite a second account, sign in as that account and land
   in team chat with a starter prompt. Then: no team draft form; the
   checklist hides on device A and stays hidden on device B (if the backend
   part ships).

## Open decisions for the owner

Already decided on 2026-12-09: the model step is skippable (Decision 3),
operator setup lives in Settings ▸ Deployment (Decision 9), and starter
tasks are fixed per role template (Decision 11). Still open:

- Should screen 1 offer "Describe it yourself" (a free-text employee), or
  only templates at first?
- Should the checklist move to the server in Phase 5, or stay per browser?
- Should "How did you hear about us" stay anywhere? It is proposed to be
  dropped from setup.

## Status

| Phase | State |
|---|---|
| 1 Remove the noise | not started |
| 2 Inline model connection | not started (waits on PR #588) |
| 3 Three-screen flow | not started |
| 4 One status source | not started |
| 5 Team members + server checklist | not started |

## Living doc

After Phase 3 merges, the behaviour belongs in a new "First run" section of
`docs/product/ai-employees.md`, which covers the flow, skip rules and what is
saved. This plan is then archived.

## Notes for AI

- Never write the reference app's name in the repo, in commits, in branches
  or in PRs. Call it "the reference app". Take ideas only, and copy no code,
  copy text or assets. Its licence is source-available, not open source.
- `app.tsx` holds most of the wiring, in the region where `showFirstRun`,
  `showLegacyFirstRun`, `showOnboardingModal`, `nudgeSession` and
  `checklistScope` are defined. The auto-open logic sits in the progress-read
  effect, which sets `journeyAutoOpened` and `returningWorkRef`. Returning
  accounts with earlier completed work must never see setup open by itself.
- Activation (`activatedAt`) comes only from a human accepting a
  deliverable. Do not set it on finish or skip. `dismissedAt` is the skip
  signal and enables the checklist.
- The progress API's `OUTCOME_STEPS` enum is strict (`.strict()` zod).
  Writing a new step id needs a backend change, so reuse `employee`, `goal`
  and `review` in the frontend-only phases.
- `deriveOnboardingStatus` is used by both the backend response and the
  frontend. Change both sides in one PR (Phase 4).
- Model readiness includes the deployment gateway. Do not show "Connect a
  model" when `providerReadiness.ready` is true.
- Approval stays the authority boundary. The flow may pre-fill and create a
  task card but must never approve on the person's behalf.
- Pending work: PR #588 (Providers page) is the dependency for Phase 2. The
  IA map moves Providers to Settings ▸ Providers, so link there.
