# Dashboard loading

This page owns what the browser loads before a person can use the dashboard, and the server reads that the first screen waits for. Read it before you change `session-bootstrap.ts`, `early-reads.ts`, `last-answers.ts`, `same-answer.ts`, `row-limit.ts`, `dashboard-start.tsx`, `lazy-view.tsx`, the chunk groups in `apps/frontend/vite.config.ts`, the session check or `/api/setup/status`.

## Before the dashboard opens

1. The page loads `/assets/session-bootstrap.js`. It calls `GET /api/whoami` before the app code loads. For a browser that was signed in, it also sends the early reads (see below).
2. The router opens `src/dashboard-start.tsx`. This file shows "Checking your session…" and starts to load `src/app.tsx`, the dashboard.
3. The first answer decides. If `/api/whoami` answers 401 with `code: "better_auth"`, the sign-in form shows at once and does not wait for the dashboard code.
4. Any other answer is left to the dashboard. It owns retries and every other session problem.

`src/whoami-bootstrap.ts` holds that early answer. `peekWhoamiBootstrap` reads it. `takeWhoamiBootstrap` reads it once and removes it, so a later check asks the server again. After a sign-in, the early answer is dropped.

`dashboard-start.tsx` also keeps an invitation token from the address, because the sign-in form clears the address.

## Early reads

A request that waits for another one costs a full round trip. So `browser/session-bootstrap.ts` sends the first reads of the dashboard beside the session check:

| Last choice in this browser | Early reads |
| --- | --- |
| A team | `/api/workspaces`, and the employees and the work list of that team |
| The personal workspace | `/api/workspaces`, `/api/custom-agents` and `/api/sessions`. On `/`, `/app/` and `/threads/` also the summary of the runs |
| Neither, or a link that names a workspace, a project or an employee | `/api/workspaces` |

`src/early-reads.ts` hands the answers out. These rules keep them safe:

- **Same account.** The script sends the reads for the account in `shiba:signed-in-account`. The dashboard uses an answer only after the session check of the same page load names that account. A repeated check or a sign-in drops all answers.
- **Same workspace.** An answer for a team is used only for a request that names the same team. The server checks the membership for each read, and the dashboard still waits for the directory before it shows team data.
- **One use.** `fetchEarly` gives each answer once, and only within 15 seconds. A later read asks the server. A read that failed is sent again.
- **No reads for a signed-out browser.** The dashboard writes the account name after it verified the access. The sign-in form removes it. When a session ends without a sign-out, the next page load sends the early reads once, and the server refuses them.
- **No reads for a fragment.** An invitation link and a connect link carry one.

The first-run seed runs beside the reads. The dashboard waits for it only when the directory lists no workspace, because the seed creates a workspace only then. When the seed adds something, the early answers are dropped.

On 22 December 2026 the longest chain of requests in turn went from 4 to 2 for a personal workspace, and from 3 to 2 for a team. The number of requests stayed the same.

## Coming back to a page

`src/last-answers.ts` keeps what a page last showed. Apps, Chats, the Library, Files, Skills, Members and most Settings sections use it. On the next visit the page shows that answer at once and asks the server again. These rules keep it safe:

- **Memory only.** The answers live in the open tab. A reload starts empty.
- **Same account.** The session check names the account. Another account, or the sign-in screen, removes all answers. Each key also names the workspace.
- **The server decides.** The new answer always replaces the last one. A refused or failed read removes it, except a failed app list, which stays when the accounts still load. A read that gets no answer in 20 seconds is not a refusal: the kept answer stays, and the next read decides.
- **Typed text stays.** A form that opens on the last answer keeps what a person typed when a newer answer comes. A read that started before a save never replaces the saved values. Another workspace opens a new Settings page.
- **Chats count as read later.** A chat from the last visit has `fromLastVisit`. Unread marks and read marks wait until the server shows the chat again.

The app keeps at most 40 answers and drops the oldest first.

**Projects** and **Pages** use React Query (`src/query-client.ts`) for this, and not `last-answers.ts`. The same rules hold. `answersBelongTo` clears both. They also read again when the person returns to the browser tab. An answer that no page shows is dropped after five minutes.

## Read ahead

`src/read-ahead.ts` makes the first visit fast too. When the dashboard is open and the browser is idle, it asks for what Apps, Chats, Skills, the Library, Files and Settings show first, and keeps the answers in `last-answers.ts`. It sends one read at a time, with the slowest page first. It stops when the account or the workspace changes, and it does not run in a hidden tab. It only reads: it sends no read mark for a chat. A failed read is dropped, and the page asks again when it opens. When a page is refused meanwhile, the answer read ahead is dropped too.

This costs about 11 small requests for each full load of a team dashboard. Add a page only when people open it often from the menu.

## Rules for a fast page

1. **Show something at once.** Show the last answer, then ask the server again. Use `last-answers.ts`.
2. **Do not wait in line.** Start requests that do not need each other together.
3. **Load code when it is needed.** Put a page or a dialog behind `lazyView`.
4. **Draw only what a person can see.** A closed or hidden part draws nothing. A long list draws one screen first.
5. **Do not draw the same thing twice.** Keep the objects that did not change, and memoize rows.
6. **Measure first, and measure again after.** Use a workspace with a lot of data. A small one hides the problem.

The next section shows how the dashboard does rules 4 and 5.

## Drawing a page

React draws a part again when its props are new objects, also when they hold the same data. Four tools prevent that work:

- **`reuseSame` in `src/same-answer.ts`.** It takes a new answer and gives back the old objects for the parts that did not change. `keepAnswer`, Files, Skills, Apps, Chats, Work and the task history use it. Show the value that `keepAnswer` returns, not the one that you gave it.
- **`useRowLimit` in `src/row-limit.ts`.** The first draw of a long list holds 40 rows. The rest follows in the background, where a click or a key goes first. Work and Files use it.
- **`RowMenu` in `src/components/ui/Menu.tsx`.** A row holds a plain button, and the menu starts at the first press. Use it for a menu that repeats in a list.
- **`memo`.** The rows of personal Work, the messages, the icons and the faces of the employees draw again only when their props change.

A closed task history and a conversation behind an employee's chat draw nothing.

The dashboard was measured on 24 December 2026 with a large test workspace. The tool was React's development build, without a real browser. The numbers are the drawing time for a second visit to each page of the menu, added up. They went from 878 to 446 ms for a personal workspace, and from 629 to 458 ms for a team. Chats is the heaviest page that is left, because each message has its own toolbar.

## View code

`lazyView` in `src/lazy-view.tsx` puts a view in its own file. Three rules decide when that file loads:

- **The first view.** `VIEW_CODE` in `src/app-views.ts` maps a page to its view code. The code for the page in the address starts to load when the dashboard opens. It does not wait for the session check.
- **The common pieces.** `preloadAppViews` loads the chat, the task composer, Work, Employees, the side panels, the menus, the run cards and the pages of the menu when the browser is idle. It waits until the person's access is verified and the code of the first view has loaded. On a slow network it would otherwise delay the page that the person opened. The early load of Chats for a team also waits for the first view. The read ahead starts after the common pieces.
- **Everything else.** The file loads when the view first shows.

A view that is already loaded renders at once, without "Loading…". Pass `quiet` for a piece that often shows nothing, such as a dialog. Use `withViews` for a step that needs the view on screen, such as a move of the focus.

`src/components/thread-page.ts` puts the parts of a conversation page in one file, so they show together.

The router shows `SessionPending` until the dashboard code is there. `defaultPendingMinMs` is 0 in `src/router.tsx`, because the dashboard opens with the same screen. The router's own minimum of 500 ms would only add a wait.

## Nothing moves while a page loads

A part that comes late must not push down what a person already reads. The target is a layout shift (CLS) below 0.1. There are two ways to do this:

- **Wait for the part above.** On a team's Home, the setup card is above the message box. The message box, the ready-made jobs and the employees show only when the card is ready (`onReady` in `TeamStartCard.tsx`). The wait ends after two seconds, or when the read fails. An owner or admin of a team that finished the setup does not wait, and a person who chose **Hide** does not either. This browser remembers both.
- **Keep the space.** A loading block in Settings can take `loadingClass` in `ReadBoundary`, with about the height of the loaded part. **Settings → General** of a team does this. Update the class when the form gets much longer or shorter.

**Needs you** and **From routines** on Home do neither yet. When their answers come after the rest of Home, they move the blocks below them.

## Menus and dialogs

The first page shows without the menu, dialog and list library (`@ui-sdk`). Each piece that needs it loads later:

- **The two menus of the dashboard frame.** `lazyMenu` in `src/lazy-menu.tsx` shows a plain button with the same look. The menu's code loads in idle time, or when the pointer or the focus reaches the button. The button keeps an early press, and the menu opens when its code arrives.
- **The drawer for small screens.** It is a `lazyView` in `src/components/rail-parts.ts`. When its code does not load, `DrawerNotLoaded` shows in its place with a **Reload** button, and the page behind it stays.
- **The confirmation dialog.** `dashboard-start.tsx` mounts it in idle time. `confirmAction` waits for it, so an early question is not lost.

## Chunk groups

`codeSplitting.groups` in `apps/frontend/vite.config.ts` names the files that the browser needs together. The build writes them to `dist/client/assets/build/`:

| File | Holds |
| --- | --- |
| `index` | Our code for the sign-in screen and the start of the dashboard. It has the name of the entry file |
| `start-lib` | The libraries for the same part, such as React and the router |
| `app`, `app-lib` | What `src/app.tsx` imports without a lazy view, except what is already in the start files |
| `ui-lib`, `ui` | The menu, dialog and list library, and our styles for it. They hold what four or more views share |
| `editor-lib` | The libraries of the notes editor. A lazy view loads it |
| `xterm` | The terminal library. A lazy view loads it |

The plugin `apps/frontend/dashboard-preload.ts` adds low-priority preload tags for `app` and `app-lib` to the page. A signed-in browser gets them without a wait for the start code. The icons are in sets in `src/icon-sets/`, so a view loads only its own set.

To see what the first screen loads, build the frontend and read the `/assets/build/` addresses in `dist/client/app/index.html`.

Library files are separate, so a release that changes only Shiba keeps them in the browser cache. The bundler places `@shiba/shared` and `zod` by real use. `packages/shared` sets `sideEffects: false` for this, so a module there must not do work when it is imported.

On 22 December 2026 the sign-in screen needed 165 KB of code and styles (Brotli). The dashboard frame, which each page needs before its own view, needed 335 KB. Before this split, one 622 KB start held both.

## Polls

For a new poll, use `createCompletionDrivenPoll` with `documentVisibilityPause` from `src/polling.ts`. The next request starts only after the last one ends. A hidden tab stops asking, and asks once when the person returns. Give the request a timeout (`POLL_REQUEST_TIMEOUT_MS`), because the next one waits for it. `fetchSharedGet` sets it itself. Set `waitFirst` when the page has just read the data. Call `refresh()` to read now, for example when the window gets the focus. The panels that read data on a timer work this way. An open group chat without a live socket also reads in a hidden tab, because the server saves an employee's finished result when a member reads the room. A few places still use `setInterval`: a clock that makes no request, and a sign-in or a screen capture that must continue or stop by its own rules.

## Session check

This section covers the built-in sign-in (Better Auth). Each signed-in request reads the current session, its user and its account policy with one joined query (`readCurrentSession` in `packages/auth/src/better-auth-account-policy.ts`). Better Auth's own check runs at the same time. The request passes only when both agree.

- When the signed cookie cache is valid (five minutes), the check makes one D1 call.
- When it is not, Better Auth also reads D1. The two calls run side by side, so the wait is about one round trip.
- When the request has no signed session cookie that the Worker can read, the row is read after Better Auth's check.
- The row is read on every request. A removed session or account stops at the next request.

## Setup status

`GET /api/setup/status` runs its checks side by side in two steps. The model gateway check starts with the mailbox count and the model configuration. When the configuration is there, the GitHub, sandbox and role checks start together. The answer waits for the slowest check of each step, not for the sum.

`src/probe-cache.ts` in the backend keeps a passed gateway or GitHub check for 60 seconds in each Worker instance. A failed check is never kept, so a repair shows on the next read. A connection that breaks can show as healthy for up to 60 seconds. Only the setup status uses this cache. A run does not.

## App list

`listCatalog` in the Composio adapter reads the person's accounts, the app list and the auth configs at the same time. Each Worker instance keeps the first page of the app list for 10 minutes and the auth configs for 60 seconds. These lists are the same for every person. It never keeps a person's accounts, a search or a failed read. When Shiba creates an auth config, the kept configs are dropped. A connect always reads the configs again.

## Database indexes

Migration `0119_request_path_indexes.sql` adds five indexes for reads that people wait for: connected apps, unfinished app actions, saved run outputs, handoffs by id, and copies of provider direct messages. It changes no table and no row. The code works without it, but these reads then scan more rows.

## Team work list

`GET /api/workspaces/:id/work` reads the access and the lists of all rooms together. `src/d1-read-together.ts` in the backend puts reads that start at the same moment into one D1 batch. If the batch fails, each read runs again alone. With 40 rooms the request makes 9 round trips, down from 171.

## Notes for AI

- To make a page use `last-answers.ts`, put the account and the workspace in the key, and call `forgetAnswers` when a read is refused. For a form, remount it when the version changes, so old text is never saved over new text.
- Do not use `reuseSame` for the runs in `src/state/retained-runs.ts` and the approvals in `src/state/approvals.ts`. Work compares those objects to see that the server answered again.
- To add an early read, add its address to `browser/session-bootstrap.ts` and let its first reader call `fetchEarly`. Add only a read that every page of that workspace makes at start. Otherwise the request is wasted.
- The runs summary is early because it decides whether the setup guide opens by itself. When it comes after the setup progress, the guide opens and closes again, and the thread behind it loads twice.
- Do not import `src/app.tsx`, or a file that imports it, from `dashboard-start.tsx` or from the router. A static import puts the dashboard back in the sign-in screen.
- Do not import `zod` in a file that the sign-in screen needs. It is a large library, and that screen has no other use for it.
- Start new background work in `src/app.tsx` only after `firstViewLoaded`. `app.test.tsx` checks this for the view code.
- The unit tests have no page layout, so they cannot find a layout shift. Measure it in a browser with a slow network.
- A shared hook that lives in a lazy view pulls the view into the start files. Move the hook to its own file, as `src/custom-agent-options.ts` does.
- Do not import `components/ui/Menu`, `Dialog`, `Listbox` or `ConfirmDialog` in `src/app.tsx` or in a file that it imports without a lazy view. One such import puts about 70 KB back in the first page.
- The first page needs the names of the employee roles from `src/employee-roles.ts`. The long instructions are in `src/employee-templates.ts`. Do not import them in the frame.
- `src/icon-sets/dashboard.tsx` holds only the icons that the frame shows. Put an icon of a view in another set.
- Send D1 reads that do not depend on each other in one `batch`, or start them together. A read can start beside the access check. When the answer depends on who may see it, check once more after the read.
- Give a `lazyView` that shows beside a page a `failed` part. Without one, a file that does not load replaces the whole dashboard with the error page.
- `Server-Timing` on `/api/` answers shows the total time, the sign-in time, the database time and the number of statements.
