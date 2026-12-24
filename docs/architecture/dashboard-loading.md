# Dashboard loading

This page owns what the browser loads before a person can use the dashboard, and the server reads that the first screen waits for. Read it before you change `session-bootstrap.ts`, `early-reads.ts`, `dashboard-start.tsx`, `lazy-view.tsx`, the chunk groups in `apps/frontend/vite.config.ts`, the session check or `/api/setup/status`.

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

## View code

`lazyView` in `src/lazy-view.tsx` puts a view in its own file. Three rules decide when that file loads:

- **The first view.** `VIEW_CODE` in `src/app-views.ts` maps a page to its view code. The code for the page in the address starts to load when the dashboard opens. It does not wait for the session check.
- **The common pieces.** `preloadAppViews` loads the chat, the task composer, Work, Employees, the side panels, the menus and the run cards when the browser is idle. It waits until the person's access is verified.
- **Everything else.** The file loads when the view first shows.

A view that is already loaded renders at once, without "Loading…". Pass `quiet` for a piece that often shows nothing, such as a dialog. Use `withViews` for a step that needs the view on screen, such as a move of the focus.

`src/components/thread-page.ts` puts the parts of a conversation page in one file, so they show together.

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

For a new poll, use `createCompletionDrivenPoll` with `documentVisibilityPause` from `src/polling.ts`. The next request starts only after the last one ends. A hidden tab stops asking, and asks once when the person returns. Give the request a timeout (`POLL_REQUEST_TIMEOUT_MS`), because the next one waits for it. Set `waitFirst` when the page has just read the data. Call `refresh()` to read now, for example when the window gets the focus. The panels that read data on a timer work this way. An open group chat without a live socket also reads in a hidden tab, because the server saves an employee's finished result when a member reads the room. A few places still use `setInterval`: a clock that makes no request, and a sign-in or a screen capture that must continue or stop by its own rules.

## Session check

This section covers the built-in sign-in (Better Auth). Each signed-in request reads the current session, its user and its account policy with one joined query (`readCurrentSession` in `packages/auth/src/better-auth-account-policy.ts`). Better Auth's own check runs at the same time. The request passes only when both agree.

- When the signed cookie cache is valid (five minutes), the check makes one D1 call.
- When it is not, Better Auth also reads D1. The two calls run side by side, so the wait is about one round trip.
- When the request has no signed session cookie that the Worker can read, the row is read after Better Auth's check.
- The row is read on every request. A removed session or account stops at the next request.

## Setup status

`GET /api/setup/status` runs its checks side by side in two steps. The model gateway check starts with the mailbox count and the model configuration. When the configuration is there, the GitHub, sandbox and role checks start together. The answer waits for the slowest check of each step, not for the sum.

`src/probe-cache.ts` in the backend keeps a passed gateway or GitHub check for 60 seconds in each Worker instance. A failed check is never kept, so a repair shows on the next read. A connection that breaks can show as healthy for up to 60 seconds. Only the setup status uses this cache. A run does not.

## Database indexes

Migration `0119_request_path_indexes.sql` adds five indexes for reads that people wait for: connected apps, unfinished app actions, saved run outputs, handoffs by id, and copies of provider direct messages. It changes no table and no row. The code works without it, but these reads then scan more rows.

## Team work list

`GET /api/workspaces/:id/work` reads the access and the lists of all rooms together. `src/d1-read-together.ts` in the backend puts reads that start at the same moment into one D1 batch. If the batch fails, each read runs again alone. With 40 rooms the request makes 9 round trips, down from 171.

## Notes for AI

- To add an early read, add its address to `browser/session-bootstrap.ts` and let its first reader call `fetchEarly`. Add only a read that every page of that workspace makes at start. Otherwise the request is wasted.
- The runs summary is early because it decides whether the setup guide opens by itself. When it comes after the setup progress, the guide opens and closes again, and the thread behind it loads twice.
- Do not import `src/app.tsx`, or a file that imports it, from `dashboard-start.tsx` or from the router. A static import puts the dashboard back in the sign-in screen.
- Do not import `zod` in a file that the sign-in screen needs. It is a large library, and that screen has no other use for it.
- A shared hook that lives in a lazy view pulls the view into the start files. Move the hook to its own file, as `src/custom-agent-options.ts` does.
- Do not import `components/ui/Menu`, `Dialog`, `Listbox` or `ConfirmDialog` in `src/app.tsx` or in a file that it imports without a lazy view. One such import puts about 70 KB back in the first page.
- The first page needs the names of the employee roles from `src/employee-roles.ts`. The long instructions are in `src/employee-templates.ts`. Do not import them in the frame.
- `src/icon-sets/dashboard.tsx` holds only the icons that the frame shows. Put an icon of a view in another set.
- Send D1 reads that do not depend on each other in one `batch`, or start them together. A read can start beside the access check. When the answer depends on who may see it, check once more after the read.
- Give a `lazyView` that shows beside a page a `failed` part. Without one, a file that does not load replaces the whole dashboard with the error page.
- `Server-Timing` on `/api/` answers shows the total time, the sign-in time, the database time and the number of statements.
