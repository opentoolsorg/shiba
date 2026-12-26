# Computer use

Shiba has two kinds of "computer" an agent or a person can drive. They share
one input pipeline.

## Cloud computer (run-scoped sandbox desktop)

A coding run may provision a desktop inside its Sandbox container: Xvfb on
`DISPLAY=:0`, an openbox window manager, Chromium, ffmpeg, and the
`shiba-run-computer` agent binary baked into the image. The composer offers
"Cloud computer" and a bounded display size (`1024x768`, `1280x800`,
`1440x900`, or `1920x1080`); the approval card freezes both choices with the
run's inputs, so the sandbox image, egress allowlist, desktop flag and display
size are approved together.

`src/screen-control.ts` is the input pipeline — the only way input reaches
the display:

- Twelve canonical action kinds: `click` (a window element token or integer
  coords inside the approved display, with bounded click count), `drag`,
  `type` (≤ 4000 chars), `scroll` (bounded deltas and tick count), `key`,
  `hotkey`, `shot`, `zoom`, `list_windows`, `accessibility_tree`,
  `launch_app`, and `focus_window`.
- A `steps` action batches 1–12 validated primitive click/type/scroll/key/shot
  actions in order under one desktop lock. Batches validate every step before
  any input executes; they are serialized, not rollback-atomic.
  `screen_run_steps` exposes the same batch to Chat/MCP, and the in-container
  driver accepts `tool run_steps`.
- A click whose consequence is `submit`, `buy`, or `delete` must declare that
  `risk` plus `confirm: true`; missing or false confirmation is refused by
  both the Worker and the in-container driver. Chat batches and primitive
  click/type/key tools remain human-approval tools.
- Each action validates to argv before it can run; argv goes through
  `scopedExec` with a hardcoded allowlist — `shiba-run-computer action`,
  `steps`, and `control` for screen input, plus the separate `start`,
  `evidence`, and `recording` operations. Pseudo-argv such as
  `computer windows` is interpreted by the in-sandbox driver and is never
  executed as a binary. No path from a model's text to a shell.
- Frames come back through `SCREEN_INTAKE_PREFIX`-tagged output
  (`screen:<base64 png>`), emitted to the run event stream that the
  frontend's computer panel renders.
- Human take-over is an explicit one-actor state machine in
  `src/screen-takeover.ts`: either the agent owns the screen or one human
  lease owns it. A takeover records whether the manual step is sign-in,
  CAPTCHA, payment or another step. Agent actions are refused with a
  structured 409 while the lease is active; they are not queued for later.
  Accepted human input renews the roughly sixty-second idle deadline, while
  view-only screenshot polling does not. Expiry automatically returns the
  screen to the agent. `Done` is the explicit handoff after the manual step
  and writes a receipt/progress event; `release` remains the compatibility
  handoff. Because the approved coding agent can execute code in the same
  sandbox and share the display, this lease is a cooperative control protocol,
  not an isolation boundary against sandbox code.
- ffmpeg records the X display for the run with `-draw_mouse 1`; successful
  agent clicks also stamp a high-contrast cursor marker into PNG evidence.
  At settlement the worker finalizes a best-effort MP4 (≤ 8 MB) with chapter
  marks for each recorded agent/human action and saves it through
  `run-computer-output.ts` as private output evidence. Recording failure never
  fails an otherwise verified run.

The dashboard live view uses the authenticated, read-only SSE lane
`GET /api/runs/:id/screen/stream`. The Worker applies the same dashboard
session ownership checks as the input POST and forwards only server-vouched
`screen:<user>` authority. The orchestrator starts one bounded
`shiba-run-computer stream` exec per run generation; the in-container driver
uses ffmpeg `x11grab` to emit at most 125 JPEG frames over 25 seconds as
newline-delimited JSON, which `src/screen-stream.ts` validates against
`SCREEN_STREAM_LIMITS` before forwarding SSE `ready`, `frame`, `control`, and
`end` events. The lane is view-only: it honors no input payload, never renews
the takeover lease, and closes on generation/status change. `ScreenBroadcast`
gives that one exec to every viewer of the run generation (20 at most), and
stops it when the last viewer leaves. A slow viewer misses frames. Browser `EventSource` reconnects after each bounded
segment; if streaming is unavailable, the panel falls back to the original
bounded screenshot polling. Input remains on the serialized POST lane so lease,
receipt, confirmation, and human precedence semantics are unchanged.

The sandbox image must actually contain `shiba-run-computer` — deployments
pin an image tag in `wrangler.jsonc` / `wrangler.dogfood.jsonc`, and an image
that predates the binary fails the desktop at start. When the image changes,
pin the new tag in both.

### The computer of a room task

An employee task from a shared room can also ask for the cloud computer. The
requester approves it as usual, and the approval says who can watch and control
it. The desktop, its limits and the take-over lease are the same as above.

- `src/collaboration-screen-routes.ts` owns
  `/api/collaboration/rooms/:room/handoffs/:handoff/screen` and `/screen/stream`.
  It uses `openRoomRun`, the same access check as the room's live output, and
  then sends `room-screen:<user>` authority to the exact saved executor.
- Each person who can read the room can watch. A person needs `handoff.create`
  in the room to control: the same permission as to give work to an employee.
- Control has the same reach as the run: its approved repository, its allowed
  hosts and its model account. That is why the approval states it.
- The route reads access again before it returns a picture, and every three
  seconds during a stream. A person who leaves the room stops seeing the screen.
- `screenRun` in the orchestrator keeps the two routes apart. A room task answers
  only `room-screen:`, and a private run answers only `screen:`. Chat and MCP
  screen tools never reach a room task.
- A team task without a room never gets a computer. Invited people still cannot
  start any cloud run.

## Files that an employee keeps

The desktop and its container end with each run. An employee can still keep
files for one person's next task, in the folder `employee-files/`.

- `src/employee-files.ts` owns the store. One row in `employee_workspaces` for
  each account, employee and person points at one object in `ARTIFACTS`. The
  object holds the whole set (64 files, 1 MB each, 8 MB in total), and its
  SHA-256 is checked on each read.
- `keepsEmployeeFiles` decides in the orchestrator which run gets the sealed
  `employeeFiles` input: a private cloud run of an employee without a
  repository. Shared rooms, team runs, Slack threads and routines never get it,
  because they do not belong to one person.
- `runtime.ts` writes the files before the baseline checkpoint. After the run it
  compares the baseline and settled Git trees, so only real changes are saved.
  The folder is not part of the run result, its diff or its archive. The settled
  checkpoint starts from the baseline, so a saved file that a new `.gitignore`
  or a nested repository hides is still saved and never counts as removed. A new
  file that a `.gitignore` hides is not saved.
- A saved file is removed only when the folder is still there and everything in
  it could be kept. One file that cannot be kept, or a missing folder, holds every
  removal of that run: the gone file can be the same file with a new name. The
  summary names the files that were not kept and the saved files that stay.
- A task that makes a new `.git` in its workspace still finishes, but it saves
  nothing, because the baseline is gone. The summary says so.
- A required output cannot be in `employee-files/`. The workspace target refuses
  it at intake.
- `opencode-agent.ts` saves last, after the archive and the deliverables. A run
  that fails or is cancelled changes nothing. A failed save does not fail the
  run: the summary says it.
- `src/employee-files-routes.ts` lists, downloads and removes the signed-in
  person's own files. Files are always downloads, never rendered.

### Notes for AI

- Each save writes a new R2 key and swaps the row only when it still has the old
  key. Keep this order: it is what protects two runs that end together. A save
  that loses the swap waits a short random time and tries again, at most ten times.
- Git leaves out ignored files without a word. `EMPLOYEE_FILES_LEFTOVER_READER`
  finds them with the index of the settled checkpoint. Do not replace it with the
  index of the repository: the task can change that one.
- When the row write throws, its result is not known. Do not delete an object
  then, unless the row says that it is not in use.
- When an employee is deleted, its files go first. A failure stops the delete, so
  the person can try again.
- `EMPLOYEE_FILES_NOTE` must stay the same for every run. Recovery hashes the
  prompt, so do not put file names or counts in it.
- A missing table turns the feature off and tasks still run. A failed load stops
  the run before any work starts.
- The files are data from earlier runs, maybe copied from a web page. The note in
  the prompt says that they cannot change the task or its rules.
- Shared files for a team employee need a new explicit design. Do not reuse one
  person's set in a room (see the product contract).

## Computer interface and MCP contract

`src/computer.ts` is the placement-aware interface. `SandboxComputer` is the
first real adapter and wraps the approved run sandbox desktop; the orchestrator
calls that interface instead of treating the sandbox exec as the product
contract. `COMPUTER_PLACEMENTS` in `packages/shared/src/computer.ts` names the
other placements — persistent `ComputerSession`, paired desktop, local
container/VM, and BYO VPS — so adapters can be added without changing the wire
vocabulary.

Every computer tool input carries optional `target: "cloud" | "local"`. An
absent or `cloud` target resolves to `cloud-sandbox`. `local` fails closed with
`computer_target_unsupported` until a paired-machine adapter ships; it never
falls back to the cloud desktop silently. Unknown targets fail with
`computer_target_invalid`.

`src/mcp-computer-tools.ts` registers the canonical `computer_*` MCP tools:
`computer_screenshot`, `computer_click`, `computer_drag`, `computer_type`,
`computer_key`, `computer_hotkey`, `computer_scroll`, `computer_zoom`,
`computer_list_windows`, `computer_accessibility_tree`, `computer_launch_app`,
and `computer_focus_window`. Agents use those typed tools rather than shell
commands. The internal Chat harness activates the same canonical `computer_*`
vocabulary plus `screen_run_steps` for validated batches. The older `screen_*`
MCP tools remain compatibility aliases over the same orchestrator
serialization point; new callers should use `computer_*`.

`computer_accessibility_tree` is deliberately honest about adapter capability:
the X11 adapter currently exposes visible top-level windows as `window:<id>`
element tokens, with frames and focus/click actions. It does not claim to expose
AT-SPI controls inside applications yet. `computer_click` accepts either one of
those element tokens (preferred) or an x/y pixel pair, so a future AT-SPI adapter
can return richer tokens without changing the tool shape.

`zoom` captures the focused window rather than the whole display. `launch_app`
currently supports only the closed `browser` app. Window title lookup, process
id, geometry, launch, and focus results return structured JSON through the same
`ScreenActionResult` path as frames.

## Shared computer (persistent desktop)

`src/computer-session.ts` — `ComputerSession`, a DO that owns exactly one
offline desktop container and is *never* attached to a coding run. The
container is verified on every operation: `inspect()` must show the contract
image and the `purpose=offline-desktop` + `session=<id>` labels, else the DO
refuses with `shared_computer_container_identity_changed`. Commands execute
with a deadline (`#deadline`), capped process output (4 KB), and
`HOME=/home/desktop`, `PATH=/usr/bin:/bin` — a deliberately tiny env.
Operations are minted once (`computer_once` SQL table) and verified by
`verifyComputerOperation` in `shared-computer-auth.ts`; limits live in
`SHARED_COMPUTER_LIMITS` in `@shiba/shared`.

## Preview links

`sandbox/preview-proxy.ts` serves sandbox-exposed ports on tokenized
hostnames (`{port}-{sandboxId}-{token}.{workerHost}`); the token is a 16-byte
random value minted per run (`mintPreviewToken`), so a preview URL is itself
a capability. `preview-bridge.ts` rewrites asset URLs in served HTML so SPA
previews keep working behind the proxy.

## Rules for changes

- New input kinds go through `ScreenAction` validation → `scopedExec`; never
  widen the allowlist to a generic shell.
- A frame is output, not authority: it is rendered to the user and fed to the
  model as an image; it never becomes a command argument unvalidated.
- Retire/retake paths run through `shared-computer-store.ts`
  (`assertComputerCurrent`, generation checks) so a stale D1 row cannot
  reattach someone else's container.


## `@cloudflare/computer` Workspace evaluation

`@cloudflare/computer` (MIT) is a Durable Object SQLite-backed workspace with
file tools and optional JavaScript/container execution backends. It is a
possible fit for non-GUI employee draft/artifact working files where a
model-facing filesystem is the desired primitive. It is not a fit for Shiba's
repository execution lane: that lane needs Linux CLIs, git, harness-specific
processes, repository egress policy, cancellation, sandbox lifecycle, and the
existing approval fence. Cloudflare's container backend is documented as
experimental and unsuitable for production, while the codemode backend runs
JavaScript rather than shell/native harnesses.

The current decision is therefore **do not adopt it for run execution or GUI
computer use**. Reconsider it only for a bounded non-GUI artifact/draft slice
after comparing migration cost with the existing employee draft/artifact
stores; adopting it would require a Worker Loader binding, deployment alignment,
explicit approval/effect metadata, and proof that model-readable file results
cannot become instructions or leak private workspace context.
