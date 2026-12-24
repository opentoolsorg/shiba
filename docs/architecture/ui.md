# UI architecture: employee workspace target shape

This document describes the client architecture for Shiba as an AI employee
workspace. It replaces the older run-only dashboard framing. Repository runs are
one work surface. The UI must also make workspaces, employees, goals, approvals,
artifacts, integrations, local machines, browser sessions, and deliverables
legible.

## 1. Product objects the UI must make clear

The primary objects are:

```text
Workspace → people and employees → goals/plans/tasks → approvals → runs/attempts
  → deliverables/verification → publication/receipts
```

A user must be able to answer these questions without reading logs:

1. Who asked for this work?
2. Which employee and employee version is doing it?
3. What exactly was approved?
4. Which execution lane is running?
5. What resources, tools, machines, or integrations can it use?
6. What has it produced?
7. What is verified, unverified, blocked, failed, or unknown?
8. What external publication still needs approval?

## 2. Structural problems to avoid

- **Do not make the coding run the home of the product.** Runs belong under
  goals, tasks, employees, and workspace activity.
- **Do not hide approval inside a modal.** Approval is a first-class object with
  frozen scope, evidence, expiry, and consequences.
- **Do not let every component fetch the same fact.** Workspace, employee,
  approval, run, deliverable, and integration state each need one client owner.
- **Do not use navigation state as the only state.** Important work needs a
  shareable URL and must survive refresh.
- **Do not show connected as permitted.** A connected app, browser profile,
  computer, or machine is a resource. Permission comes from grants and approval.

## 3. Target client layers

```text
routes/             file-based routes, one file per workspace surface
features/           domain folders that own data loading and domain view state
ui/                 primitives only; no fetching, no domain knowledge
client-runtime/     auth, workspace selection, typed API/RPC, subscriptions,
                    cache invalidation, realtime event application
```

Dependency direction is `routes → features → ui` and `routes/features →
client-runtime`. Nothing in `ui/` imports a feature. Nothing in a primitive
accepts a domain object.

## 4. Route tree

```text
/                                    redirect to the active workspace
/workspaces                          workspace switcher and creation
/w/$workspaceId                      workspace home: people, employees, work
/w/$workspaceId/activity             cross-lane event and work activity
/w/$workspaceId/people               members, roles, invitations
/w/$workspaceId/employees            employee roster and readiness
/w/$workspaceId/employees/$employeeId
  ?tab=profile                       identity, instructions, responsibilities
  ?tab=versions                      configuration versions and rollout
  ?tab=tools                         exact grants, policy, readiness blockers
  ?tab=work                          assigned goals/tasks/runs
/w/$workspaceId/goals                goal list and ownership
/w/$workspaceId/goals/$goalId
  ?tab=overview                      outcome, owner, success criteria, status
  ?tab=plan                          plan and task tree
  ?tab=children                      child goals/tasks/delegation
  ?tab=outputs                       deliverables and provenance
/w/$workspaceId/tasks/$taskId        task detail and lane selection
/w/$workspaceId/approvals            approval inbox across the workspace
/w/$workspaceId/approvals/$approvalId
                                     exact frozen scope and evidence
/w/$workspaceId/runs/$runId
  ?tab=timeline                      events and progress
  ?tab=deliverables                  files, diffs, reports, links, versions
  ?tab=verification                  checks, proof, gaps, outcome-unknown state
  ?tab=receipts                      external effects and idempotency records
/w/$workspaceId/artifacts            artifact workspaces, files, notes, versions
/w/$workspaceId/integrations         connected apps and workspace grants
/w/$workspaceId/machines             paired local machines and dispatch state
/w/$workspaceId/computers            shared/dedicated computers and evidence
/w/$workspaceId/browser              browser profiles and sessions
/w/$workspaceId/memory               shared/private context, sources, revocation, read-only wiki
/w/$workspaceId/automations          schedules, budgets, triggers, kill switch
/w/$workspaceId/audit                governance, receipts, exports
/w/$workspaceId/settings             workspace settings and danger zone
/settings                            user settings and auth
```

The exact route names can change during implementation. The required property is
that approvals, employees, goals, runs, deliverables, and publication receipts
are independently addressable.

Settings opens on seven links: General, Members, AI and spending, Slack and Teams, Account,
Notifications and Appearance. Everything else is behind the Advanced switch, which Apps shares
(`advanced-switch.ts`). `settings-section-labels.ts` is the one owner of the section ids, the links, the
older ids (`overview` and `experimental`) and which section works in a team. A team's menu lists only
sections that work for a team. A direct link to an advanced section always opens it and marks its link. A
direct link to a personal section in a team shows the personal-workspace notice. An invited person has no
personal workspace, so the notice says that only the person who runs this Shiba can open the page, and has no
button. Account, Notifications and Appearance belong to the person and open in every team. Some sections have no link
of their own: Billing, Usage and Providers mark AI and spending, and `slack-import` marks Slack and Teams.

Settings pages are addressable today as `/settings/?section=<id>`. A bare `/settings/` opens General. Six sections read
real state in the scope the app is in (`components/settings/`): `workspace`, `members`,
`connections`, `billing`, `usage` and `integrations`. They hold no credential, grant or purchase
control. In a team, `workspace` (General) can also rename the workspace. `ai` (AI and spending) puts the AI key or the personal
providers, the credits and the usage breakdown on one page, from the existing cards. A first key shows
only the provider, the key and a link to the page where the provider makes one. **Models and daily limit**
holds the rest. **Save** also tests a new key. A key that works offers the way back to the setup on Home,
and a refused key stays saved with the reason. `workspace` and
`members` read `GET /api/workspaces/:id`; a record or member that names another
workspace is refused. `connections` reads `GET /api/workspace-integrations/connections`
for a team and `GET /api/integrations/provider/connections` for a personal scope; it
shows state and the count of current grants, never an inferred permission.
`billing` reads `GET /api/billing` (the ledger and top-up history; no checkout, portal
or limit edit). `usage` reads `GET /api/usage` for a personal scope only. That report
aggregates one account's run store, so a team workspace shows an unavailable state
instead of personal numbers. A figure the report omits is shown as not reported, never
zero. `integrations` reads connector readiness (`/api/workspace-integrations/catalog`
for a team, `/api/integrations/provider/meta` for a personal scope). A 401, 403 or 404
renders "not available to you", a 501 or 503 renders unavailable, and anything else
renders a retryable error.

The desktop has a bar and a list. The bar, `AppNavRail`, is 80px wide: an icon with its word for Agents,
Library, Apps, Automations (personal only) and Skills, then More with All tasks, Memory and Activity, then
Settings and the account. The Shiba mark opens Home for a team. The list is beside the bar, 288px wide, and
belongs to the open area. On every Agents page it is `AgentsPanel`: Needs you, the agents, then the other
pages of the area at its end. Library, Settings, Automations, Memory and Mailbox have a list of their own, and
a page without one has the full width. A team's group chats still list the rooms in the page itself.

Above both is one strip, `ShellStrip`: the switch that closes the list, Back, Forward, the workspace and
Search. So a page has no switch of its own. `styles.css` places the bar, the strip, the list and the page in
one grid. `areaSubpages` and `areasForScope` (`app-navigation.ts`) are the one source for the pages in the
list, in More and in the phone drawer. A second address of a page (`approvals`, `collaboration`) is in no menu,
and Alt+1 to Alt+7 keep the pages that they had before.

Below `lg` (1024px) `PhoneTabBar` takes the place of the bar: Agents with the count, Library, Apps,
Automations (personal only) and More. A phone has room for five words, so Skills is in More there. Agents
opens the list first, and a tap on a row opens the page. The bar
is the last row of the page column, so it never covers content, and it keeps the safe area of the phone. A
page that ends with a message box therefore uses `--shiba-page-bottom`, not `env(safe-area-inset-bottom)`.
The bar goes away while the on-screen keyboard is open. More opens every area as a drawer (`AppNavRail` with
`variant="sheet"`). On a person's chat, the top bar opens the list of chats (`SessionsSidebar`).

Apps is one page, `IntegrationsView`. It opens on one list (`MarketplaceApps`): connected apps, then
apps to add, with search and categories. A tile shows Connected, or one Connect button. A tile that
cannot connect has no button and says why: `canConnect` in `AppCardActions` is false while the person is
signed out or the connector service is not set up. A team member asks for an app from the tile, and an
owner or admin sees the open requests above the list. At the end is `AdvancedApps`: MCP servers and MCP
clients and tokens are in sight, and everything else for a developer or for setup is behind Advanced. The
switch is off at first and stays as the person left it in that browser (`advanced-switch.ts`). Each part
has its own address, `/settings/?tab=integrations&integration=<part>`,
and `apps-parts.ts` is the one owner of those names and of the older ones (`?marketplace=`, `mcps`, the
Slack and Discord install returns). An invited person does not see MCP servers, MCP clients and tokens,
Custom APIs or **Add it as a custom app**, also as a team owner: the server keeps these for the person who
runs the deployment. The old `marketplace` view opens the same page. MCP, Spaces and Mailbox
keep their own views and addresses, but only these two lists link to them.

When the apps cannot load, `useAppsData` returns one `problem`. `failed` is about one search or category and
shows **Try again**. `email` means that the server found no verified email for this sign-in
(`workspace_native_session_required`). The page then shows the email check in place of the list, and loads the apps
after the check. A sign-in that Shiba cannot check here sees who can help. The list of app requests stays hidden,
because the same check refuses it.

Library (`LibraryView`, `GET /api/library`) is the one place for what a person or a team saved: files, media,
notes, pages, finished jobs and the output of runs. Each source keeps the rule of its own page, so a private
note or a job shows only to its owner. A file downloads from there. A note, a page or a job has `open` in the
response, and `library-open-intent.ts` carries it to its own page. Files (folders and uploads), Notes, Pages
and Projects are under Library in the menu. A type tab shows only when it has something.

The Library marks what a tool or an employee made with `generated`: images and videos (`media_generations`),
documents and charts (`generated-documents/`), screenshots and recordings of a cloud computer, run
deliverables, and the page preview of a run. The card says "Made by" with the name when a run names the employee, or
"Generated", and shows the prompt of an image or a video. The Generated filter works together with the type tabs.
Generated items and other items each have their own limit of 500, so new uploads never hide generated work.
A video, and each preview in a team, loads when its card is on the screen.

Files that an employee keeps between tasks are `generated` too, and show as "Saved by" with its name. They follow the rule of
`employee-files-routes.ts`: only the signed-in person, only their own files, never a team or an API key. Their
names are only inside the stored object, so the Library reads at most 20 employees and 32 MB, and marks "saved files" as
incomplete after that or after a failed read. A person removes them in Computer > Saved files.
Not in the Library, because no row names an owner: pictures that an MCP client makes, screenshots of the
employee browser, and the single frames of a browser test.

One thing has one name on screen: Apps (not extensions, connectors or integrations), Needs you (not
inbox or approvals), All tasks (not work), and What it may do (not tool policy). The menu and the list say
Agents. The pages still say employee until the rename has its own change.
Harness, sandbox and slug are words for Advanced only. An employee without a role or title is an "AI
employee", never "Custom". An empty Chats, Library, Files, Skills or Apps page says in one line what it is for
and has one button. The Channels tab shows only when the workspace has a channel, because nothing in
the dashboard can make one. A room task takes its name from the first line of its text.

An employee row shows the face, the name, "Needs you" or "Working" when that is known, and the title
of the newest thread or task. It says nothing for a quiet or unknown state. The rows are left out
while the list of agents shows the same people. A team's rows read the shared task list, so a
team workspace polls it on every page.

Menus list only pages that open in the selected workspace. `isViewListedForScope`
(`apps/frontend/src/app-navigation.ts`) is the one rule, and the menu, the phone drawer, search and
the Alt+number shortcuts all read it. A team does not see
Tasks, Swarm, Activity, What it may do (`employee-tools`), Chief of staff, Automations, Outputs, Spaces,
Mailbox or Analytics until each one works for a team: add the view to
`TEAM_WORKSPACE_VIEWS` when it does. For a team, Memory is named Company brain. The menu shows it only
after `GET /api/brain/settings` answers, and hides it on a 404, which means that the deployment has
the brain off. In the same way, Files lists Pages only when `GET /api/pages` does not answer 404
(`hosted-pages-menu.ts`). An unlisted page keeps its address, and a direct link in a team shows the
personal-workspace notice.

Home (`components/DashboardView.tsx`) is one narrow column in a personal and a team workspace. Its only
title is a greeting from the clock of the device. The blocks have a fixed order, and an empty block does
not show:

1. Needs you: the newest three entries of the Needs you list, then "N more in Needs you". Home and the
   page share the list, the entry (`NeedsYouEntry.tsx`) and its actions, so they always agree. On Home a
   team approval starts closed: **Review** opens the exact content, and Approve is only there.
2. Setup (`TeamStartCard`) while a team is new. The blocks below wait for it, for two seconds at most, so the card
   does not push them down ([Dashboard loading](dashboard-loading.md)). Only the next step shows, with the count of done
   steps. **Show all steps** lists the others, and a press on one opens that step. The steps for an app and for the
   team have **Not for me**: this browser keeps that, the list says "Skipped", and the card goes away when the rest is done. **Hide** says that **Get started** in the
   account menu brings the card back. That entry shows also a finished card, with the list of its steps. A new team first says what kind of business it is (`BusinessSetup.tsx`). There are
   15 types in `business-setup.ts` in the shared package, and "Local business" stays only for teams that chose it before. A press on a
   type folds the others away, so the website and **Continue** are in view. The arrow keys do not fold the list. The second
   screen shows the text from the website, up to three facts to fill in, the employees, and the rules that Shiba adds
   (`business-kits.ts`). The server puts the rules at the end of the workspace instructions, and another type replaces
   them. The answers stay in `sessionStorage` until they are saved, so a reload or **Not now** keeps them. The first result then comes from a chat with one of these employees, which offers an example message
   (`starterMessages` in the employee's settings). Before that, the step for the AI key offers **See an example first**:
   the message of the type's first employee, and an answer written in advance (`example-answers.ts`). It loads only when
   a person opens it. **Change** on the step for the first result offers the ready-made jobs instead. A team has no other checklist: the ring
   at the bottom of the menu (`OnboardingChecklist`) is only for the personal workspace. Its hint opens beside the menu, never over it.
3. The message box (`AskEmployee.tsx`). In a team it sends: the text waits in `runtime-drafts.ts`, and the
   employee's chat sends it once, when the chat has loaded and the server has said that the AI answers.
   Without an AI key, or after 30 seconds, the text goes in the message box of the chat. A person's own
   workspace only opens the chat with the text in place, because the model and the computer are chosen there. It offers only employees that the person may chat with, and the browser remembers
   the last one for each workspace. Without an employee, one line says how to hire or who to ask. That line
   hides while the setup asks its questions, because the answer adds the first employees.
4. Four starters that open the ready-made jobs. A team with a known type of business sees the first jobs
   of its starter pack first. A type with a note about private data (`keepOut`) gets the call job only when its pack names it. They hide while the setup asks its questions. Each job page says when the
   team has no AI key (`team-ai-gate.ts`, shared with the chat). Every job but SEO can fill in an example
   (`jobs/examples.ts`), so a person without a file or a call still gets a first result.
5. AI employees: one row each, at most eight, with the same status word and newest work as the menu. A
   Slack problem replaces the work and puts the row first.

One button is blue: the open setup step, until the message box has text; then the send button. Without an
open setup step it is always the send button, or **Hire an employee** when there is nobody to write to.
An approval card keeps its own Approve button. Home shows no counts, no run history and no
connection chip; one line appears when the personal connection fails or no provider is connected.

Needs you is one page (`components/NeedsYouView.tsx`) in a personal and a team workspace. The first row of
the list of agents opens it as `operations`, also when nothing waits; `approvals` is its older address and shows the same page. It is one list,
newest first, built by `buildNeedsYouItems` (`state/needs-you.ts`), and the count on Agents, search and the page
read that same list. The sources are:

| Entry | Source | Where it is decided |
| --- | --- | --- |
| Personal approval | chat tool calls and `GET /api/approvals` | On the card |
| Team approval | shared tasks with `viewerCanApprove` | On the card (`RoomApprovalReview`), only by the requester |
| Request of an AI employee | `GET /api/employee-tools/approvals` | On the card; an MCP request opens What it may do |
| Question | `questions` of `GET /api/needs-you` | On the card (`UiBlockQuestions`) |
| Team task to approve, review or unblock | `teamWorkNeedsYouReason` | In All tasks |
| Problem | `GET /api/operational-inbox`, without its approvals | On the page that owns it |

A problem is listed only when its page opens in the selected workspace, so a team does not see failed
automations. A source that fails is named above the list with Try again, and then the page never says
"Nothing needs you". An answered card stays with its result until the page closes, but it is not
counted. Stopped runs (`blocked` of `GET /api/needs-you`), mentions and suggestions are not listed:
nothing marks a stopped run as seen, and the bell owns mentions. The sources are read every 15 seconds
on the page and on Home, and every minute elsewhere. An invited account owns no runs, so its Needs you does not read
questions. The server leaves out the question of a run that ended, because nothing reads the answer; an
app connection card stays, because it resumes its own paused call. Personal decisions and the audit log are under History.

All tasks is one page (`WorkView`, address `work`) with one title, a view switch (List, Board, Timeline, Organization, saved as
`?view=`) and three filters: All, Assigned to me (teams only) and Needs you. The filters belong to the
page, not to the address, and hold in List, Board and Timeline. It has no list beside it. **New task** in a
team, from any page, opens All tasks with the cursor in "Describe a task" (`handleNewTask`).

Skills is one page (`SkillsPage`): the title, one line, a switch for the two kinds, the saved skills, then the
templates. **For one task** is a versioned skill of `/api/skills`: a person adds it to a task after **Mark
reviewed** and **Activate reviewed version**, and its exact text is always open beside these two buttons.
**For all work** is an instruction skill of `/api/v1/extensions/skills`: an employee finds it by itself once it
is enabled. **New skill** is the only blue button, and the form is closed until a person opens it.

Chats has one title and one **New chat** button. In a team, `CollaborationView` lists the rooms itself, and
New chat (`RoomRail`) offers a group chat, the AI employees that the viewer may chat with (their own chat on
the employee page) and the other members (a direct message). In the personal workspace the list is
`AgentsPanel`: New chat starts a chat with Shiba, and each employee row has its own +.

In a team, **Assign a task** in a chat makes a normal saved task when a person gets it (`createTaskRequest`, the
same route as the box of All tasks). A chat message names the task, and `work-task-link.ts` shows the address in its last
line as **Open in All tasks**. The whole workspace sees the task, so messages and notes of the chat are not copied into it.
Only work for an AI employee is a handoff with an approval. A row in All tasks that comes from a handoff has a `roomId`
(`isRoomTask`). The Work routes refuse every change of it, so the list and the panel show it read-only, with its owner
and **Open chat**. Cancelled work, also a rejected request, has its own group in the list and a mark on the board.
A direct message shows the other person's name. The stored title names both people, so `directMessagePeer` derives it.

An AI employee that owns a saved team task does not start it: the owner is only a name on the row.
`teamWorkWaitsForAsk` (`team-work-items.ts`) is the one rule for "nobody asked yet". The task says so and
offers **Ask**, which opens the employee's chat with the task in the message box (`askEmployee`,
`taskRequest`); the person sends it. The server's `ownerConversation` says who may ask. A live event has no
such field, so until the next full read the viewer's access from `GET /api/custom-agents/surfaces` answers. Such a task never counts as "Working", whatever its planning status.
The server stores a change of a task with field names and ids; `TaskActivity` shows them as words and names.

Employees are addressable today as `/custom-agents/?employee=cag-<24 hex>`, plus
`&workspace=ws_<id>` for a team workspace and
`&section=chat|result|work|goals|profile|tools|slack|access` for one part of the page
(`employee-links.ts`; no `section` means the chat, and an unknown or repeated one is
read as no section). A link without a workspace opens from the list of the workspace that is
open and never switches it. `&workspace=personal` selects the personal workspace, for a person who may use it; an
employee sends such a link when its browser needs a person. The team list is read again every 30 seconds and on focus:
an open employee stays during that read, and closes when the answer says that access was removed. The selector is a request, not a grant: verified membership may select the workspace, and the employee opens only
if it is in the roster the reader already loads. Unknown, unauthorized and
other-workspace ids share one "Employee unavailable" state. An archived employee
the reader may list opens read-only (Chat and edit controls absent, Restore for a
manager; queue create, reassign and cancel are hidden); it is looked up only after
the active roster misses, with the same workspace headers. If that lookup fails the
link shows "Employees could not be loaded" with Try again, not "unavailable". Queue
controls in Tasks need chat or manage access and an active employee.
The selector is read only on the Employees route. Opening pushes history; moving between sections replaces the entry, so Back returns to the
roster; a workspace the reader picks always wins and drops the employee (replace),
and a link never switches into a workspace the reader may not use.

The Employees page has three columns. `AgentsPanel` at the left is the one list of
employees: departments in a fixed order (`employee-departments.ts`), each active employee
once, "Needs you" first, then "Working", then pinned people, then the latest work. A
department without people does not show. The browser remembers which departments are closed,
and a search (name, job, department) opens them. The menu opens the employee that the person
used last (`last-employee.ts`), or the first one, in a team. Below `lg` there is no room for both, so it
opens the page of all employees (`CustomAgentsView`). In a team that page is the same list in full, so
the page hides its own list while the panel is open. Archived employees are only in its
Archived tab, and Templates and Import are there too.

There is one employee page (`components/employees/EmployeePage.tsx`): the chat in the
middle and a panel with three tabs at the right. The address says which part is open:

| Tab | Sections | What it holds |
| --- | --- | --- |
| Result | `result` | The last finished work that has something in it (`employee-result.ts`). The tab does not exist without one. |
| Tasks | `work`, `goals` | Assigned tasks, routines, recent work, runs and goals. A list without rows does not show. In a team, `TeamRoutines.tsx` shows the scheduled work, and **From routines** on Home shows the newest result of at most five routines, for seven days. |
| Setup | `profile`, `tools`, `slack`, `access` | Rows that open in place: Instructions, Apps, Slack, Who can use it, Department, Advanced. |

Slug, version, harness, coding model, sandbox, repository and deliverables are only in
Advanced. The page measures its own width, because the menu and the list take a part of the
window. From 880px the panel is always open. From 660px a button opens it beside the chat.
Below that, the tabs are above the chat and the panel takes its place; a chat that was on
screen stays mounted, so its text is kept.

In a team the middle is the member's own chat, paid by the company's AI key. Its composer
waits only when the server says that no key or no reply is left. In the personal workspace
the middle lists the employee's chats, and **Chat** opens the newest one on the thread page,
where the conversation and its run tools are. The chat shows no
status while it is quiet. While it works it says "Working…" with **Stop**, and near a limit it says how many
characters are left or that the chat is long. The tools it used and its context are under "Steps and
context". An archived team employee has no chat. Edit
profile, Edit avatar, New chat (teams: a room with the employee), Archive and Delete are in the header menu,
and a department saves from its row with the same versioned PATCH.

Hiring starts with a list of ready employees for the team's type of business (`ReadyEmployees.tsx`). A person can pick
another type there. **Open** puts the template in the draft screen below, with no AI call and no key. Under it, the form
asks one question, "What takes your time every week?", then a name
(`HireForm.tsx`, `employee-hire.ts`). The answer picks a role by whole words, with no model, and
the person can change it. The answer goes to the top of the instructions, before the general rules.
**Suggest jobs for my business** asks the workspace's AI for four jobs, from the text about the company in Settings and
from what the person typed. Nothing else is saved: no tool, app, model or access, and no work starts. A name that is in
use gets a free slug, because this form never shows one. **Create employee** stays usable: when a word is
missing, it puts the cursor in that field and says so. **More options** opens the full form with
the same words, or the draft that the browser kept. The hire button and the
`+` of the list open the same question. In a team only an owner or admin can create an employee
(the server decides), so a member has no `+`, and **Hire employee** on the page says who to ask.

**Draft with Shiba** on the same form writes the employee with the workspace's own AI (`EmployeeBuilder.tsx`,
`employee-builder.ts` in the backend). The person checks each field before **Create employee**, which uses the
same create route. `POST /api/custom-agents/builder/{draft|change|try|ideas}` saves no employee and gives no access.
An owner or admin may use all four. A member may change and test only an employee that they manage, and an API
key may use none. Each call counts toward the 100 AI jobs a day of the workspace. A test sends one message to
the model with no apps, files or memory. The edit form has the same change and test, and it asks the draft and
the saved version the same message. The browser tab keeps an unsaved draft in `sessionStorage`. **Earlier
versions** in Setup reads `GET /api/custom-agents/:id/versions`, for managers only, because an old text can hold
words that a manager took out.

Status has one owner, `agent-status.ts` (`employeeStatus`), fed by `employee-status.ts` from data the dashboard already holds: the personal workspace reads the employee's threads (stored status plus the live state of the open one), a team workspace reads shared tasks assigned to it (`needs-approval` is needs-you; a run and an `in-progress` room task are working; a saved task that nobody asked for is not). The list rows and the page header only render the result. A row says "Needs you" or "Working" and nothing for a quiet or unknown state; the page header uses `EmployeeStatusChip` (text plus glyph), and a source that cannot be read gives "Status unavailable" there, never "No active work"; there is no presence dot and no idle, ready or online claim (`AgentAvatar` draws a dot only for work, a wait or a failure). Status grants and gates nothing. Setup shows the full instructions (`EmployeeInstructions`) with version and updated time; Edit instructions opens the existing editor and is offered only to a manager of an active employee.

A person who joined by invitation cannot start a run, whatever their workspace role
(`refuseRestrictedEmployeeRun`; the reason is in [security-model.md](security-model.md)).
`/api/whoami` answers `teamMember`, and `app.tsx` passes `canStartRuns`. Without it, a
room shows **Assign a task** for people only and offers funded text sessions or the shared computer only when
somebody set them up, Goals has no request button, and both say
who can request the run (`run-access.ts`). Chat, mentions and Jobs stay open.
An invited person also has no personal workspace. While they have a team, one is always selected
(`personalAllowed` in `useTeamWorkspaceDirectory`), no switcher lists Personal, and a page that is not
for teams says so without a button to leave.

Edit profile opens the form from the employee page without leaving its address: the
page pushes a marked history entry with the same URL, and Save or Cancel pops it so
the page, its section and its scroll come back with the saved version or the
untouched record. The marker is per actor and address, so a reload, a share, or a
scope switch never reopens an editor. Saving keeps the page's own write path (the
existing PATCH with `expectedVersion`); a refused save leaves the form and the
address in place with the message inline. Back while the editor is open closes it
before it leaves the page. The roster's Hire and Edit keep their own behaviour.

The page reads the viewer's level once
(`useEmployeeAccessLevel`) and a failed read is "none". `GET /api/governance/employees/:id/access` answers for an archived employee the caller may list with the same level as for an active one (writes to it still refuse archived employees); Restore appears only at manage, so
the page depends on that read alone. An opened employee belongs
to the scope it opened in: after a workspace switch the page shows a notice and
reads nothing under the new workspace.

Setup separates Reporting (in Department) from Ownership (in Who can use it). Manager links and direct reports
come only from the visible active roster in the selected scope. A saved
employee manager outside that roster reads “Manager unavailable”; “Not set”
means there is no saved edge. Human manager names come from the existing team
workspace member detail read, which attaches a display name only for an active
member with one verified native account. Unresolved names use a neutral label,
never an account ID. A department is the saved one, or the role template's
default when none is saved. It shows only as the group and in Setup. The row and the page show the job
(`employeeJob`): the title, else the role. When the role names another department than the saved one, the
first words of the hire answer replace it.

Ownership names the workspace and the invoking member, not an inferred owner.
Only a manager's authoritative employee access read can supply explicit manage
grants. Reporting edges change no access, credentials, sandbox, publication,
or approval behavior.

## 5. Feature ownership

| Feature folder | Owns |
|---|---|
| `features/workspaces` | Workspace list, active workspace, membership, invitations |
| `features/employees` | Employee profiles, versions, readiness, skills, tool policy |
| `features/goals` | Goals, plans, task trees, ownership, parent/child progress |
| `features/approvals` | Approval inbox, frozen scope comparison, approve/reject/act-after-review |
| `features/runs` | Runs, attempts, cancellation, retry, lane events |
| `features/deliverables` | Files, diffs, reports, artifact versions, provenance, verification |
| `features/integrations` | Connections, workspace/member/employee grants, action receipts |
| `features/machines` | Local pairing, machine health, dispatch claims |
| `features/computers` | Dedicated/shared computers, browser control, evidence, takeover |
| `features/memory` | Memory/context visibility, sharing scope, revocation, read-only wiki projection |
| `features/automations` | Automation definitions, schedules, budgets, manual trigger state |
| `features/audit` | Audit search, receipts, exports, governance evidence |

Cross-feature data goes through the client runtime or an explicit owner hook.
A component must not refetch a fact because it needs a badge.

## 6. Server state and UI state

Server state includes workspace records, employees, goals, tasks, approvals,
runs, deliverables, integrations, receipts, and audit events. Cache it in the
client runtime, invalidate it from realtime events, and keep one owner per
collection.

These rules hold for every read and change:

- **A failed refresh.** `isTemporaryFailure` (`team-workspaces-client.ts`) is true for a network or server
  error. Then keep the last answer on screen. Clear it on 401, 403 or 404, and when the answer has an unknown
  form. The workspace check, the employee list and the team task list do this. A failed first read has nothing
  to keep, so it shows the error.
- **A late answer.** An answer belongs to the workspace that its request started in. Check that before you
  store it (`put` in `work-mutations.ts`).
  The same holds for the open item: `InboxTab` drops an answer for an item that is no longer open. A settings card
  gets a `key` with the workspace. Two cards beside each other need different keys.
- **React Query.** `ProjectsView` and `PagesView` read through `src/query-client.ts`, which holds the two rules above
  for them. The key of a query starts with the workspace and ends with the item, so a late answer cannot reach another
  item. A change goes through `useChange`, which then reads the page again. Give `queryClient` to `useQuery` as the
  second argument: there is no provider, so the first page does not load the library.
- **Unsaved text.** A page that saves after a pause also saves when it closes (`saveOnLeave` in
  `NotesEditor.tsx`). A card with two forms updates only the form that the person saved.

The selected conversation can change before its socket identifies itself. Live
tool runs may open review only when the socket confirms that conversation;
changing socket identity discards buffered events from the previous one.

UI state includes composer drafts, selected rows, expanded panels, local filters,
and optimistic editing state. Keep it near the feature that uses it. Do not put
ephemeral UI state in a global store unless several routes truly share it.

The work composer owns its execution options in a local draft. A successful
orchestrator send clears environment entries and attachments without changing
the selected options. Chat and Work share separate per-thread text persistence.
The chat composer may collect files into that same draft, but ordinary chat
cannot send them: the person moves the draft into Work review or removes the
files first.

Optimistic updates are allowed only when the action has a stable client mutation
and rollback path. Approval, cancellation, publication, integration mutation,
and machine/computer control must show pending and uncertain states honestly.

## 7. Approval card

The approval card is the primary review object. It must show:

- requester, workspace, employee, and employee version;
- exact task/action and target;
- resources and tools being granted;
- execution lane and runtime/model route;
- expiry, budget, and limits;
- context/memory sources included;
- diff or input summary when available;
- consequences of approval;
- reject, edit/replan, approve, and approve-and-publish states where applicable.

Approval cards must not hide scope behind prose. When a run is already executing,
show the frozen envelope beside live progress so drift is visible.

## 8. Run and deliverable rendering

A run page is evidence-first:

1. status and lane;
2. parent goal/task and approval;
3. live timeline;
4. deliverables;
5. verification;
6. receipts and publication state;
7. cancellation/retry controls.

Render artifacts by type. A diff, a campaign draft, a research report, a budget
worksheet, an operations checklist, and a browser transcript need different
viewers. They share provenance, versions, verification, and publication controls.

## 9. Component budget

Keep primitives small. Split a feature component when it becomes more than one
of these at the same time:

- list and detail;
- composer and reviewer;
- data owner and renderer;
- lane-specific viewer and shared evidence viewer.

Large legacy surfaces should be split by ownership, not only by line count. A
600-line component with one job can be acceptable. A 250-line component that
fetches, mutates, routes, formats, and renders five objects is not.

## 10. Implementation order

1. Add the workspace/employee/goal/task route skeleton.
2. Move approval inbox and approval detail onto shareable routes.
3. Create one client-runtime owner for workspace, employee, approval, and run
   collections.
4. Add deliverable and verification tabs to run detail.
5. Add artifact workspace surfaces.
6. Add integration grants and receipts.
7. Add machine/computer/browser authority surfaces.
8. Migrate legacy coding-run navigation under goals/tasks without deleting the
   existing deep links.
9. Add audit/export surfaces after receipts are stable.

Do not redesign visual styling at the same time as this structural migration.
First make the product objects legible. Then polish the interface.

## 11. Accessibility and touch

These rules are for every page:

- `src/app.tsx` has the only `<main>` of the dashboard. A view uses `<div>`, or `<section>` with a label.
- A page has one `<h1>`, and each lower level follows the one above it. A page without a title on screen has an
  `sr-only` one. A section that shows on two pages takes its level as a prop (`headingLevel` in `settings-sections.tsx`).
- Each field has a label that is linked to it (`htmlFor` and `id`).
- On a small screen, controls are 44 px high. Set the phone size first, then the desktop size from `sm:` or `lg:`, and
  `touch:` for a large touch screen: `h-11 sm:h-7 touch:h-11`.

A few older parts do not follow these rules yet. For example, Automations and most tabs of Memory have no `<h1>`, the
employee form and its **Setup** tab skip a heading level, and the MCP servers list and the note chat have small buttons
on a phone.

The Employees list, the employee page and its sections are usable by keyboard
and by touch alone.

- Every pointer target is at least 24×24 CSS px, and controls reach 44 px under
  `(pointer: coarse)`; the `touch:` Tailwind variant carries the larger size.
- No control exists only to be focused: a visually hidden duplicate of a visible
  control is a defect, not a fallback.
- Section and tab lists use the `ui-sdk` tab pattern, so arrow keys, Home and End
  move the selection and `aria-selected` follows it.
- A focusable control always shows its 2 px outline; the page heading takes focus
  on open so the reader lands at the top of the page. A message box is the exception: the rounded
  box shows the focus (`messageBoxFocusClass`), so the text in it has no second outline.
- Status changes surface through `role="status"`/`role="alert"` notices rather
  than through live region on every row, so a refresh does not announce the
  whole grid.
- Motion stays under 150 ms and stops under `prefers-reduced-motion: reduce`.

## 12. Tailwind CSS 4 with Tailwind 3 behavior

The dashboard runs Tailwind CSS 4 but keeps the cascade and defaults it had on
Tailwind 3, so a class renders the way it did before the upgrade.

- `apps/frontend/src/styles.css` imports Tailwind piecewise. Theme and
  preflight go into their layers, and the utilities stay unlayered. Utilities
  and the component rules in `styles.css` then compete by specificity and source
  order. Do not wrap component rules in `@layer`: inside a layer they would lose
  to every unlayered utility.
- `space-*` and `divide-*` use the Tailwind 3 selectors
  (`> :not([hidden]) ~ :not([hidden])`). `styles.css` restores them per value.
  A new value or variant needs a matching rule there.
  `src/tailwind-v3-compat.test.ts` fails until the rule exists.
- `outline-hidden` sets `outline-style: none`. An element that hides its outline
  and then sets a focus outline width or color also needs
  `focus-visible:outline-solid`, or the ring never draws.
- Opacity modifiers on `var()` colors (`text-(--x)/50`) take effect on Tailwind 4.
  Tailwind 3 never generated them.
