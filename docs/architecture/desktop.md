# Desktop shell actions

Shiba Desktop (`apps/desktop`) adds three actions a person starts from anywhere
on the computer: the quick panel, dictation, and screenshots. None of them adds
a credential, an approval path, or a new server route. The panel and the
dashboard use the same membership-checked room routes as the browser.

## Entry points

| Action | Global shortcut | Also from |
| --- | --- | --- |
| Quick panel | `CommandOrControl+Shift+Space` | Tray and app menu: **Quick Panel** |
| Dictate | `Alt+Shift+D` | Tray and app menu: **Dictate** |
| Take screenshot | `Alt+Shift+S` | Tray and app menu: **Take Screenshot…**, the **Screenshot** button in the quick panel and in a team room composer |

`src/user-actions.ts` owns the shortcut table. A shortcut that another app
already holds stays unregistered and is logged as `shortcut` /
`unavailable-<action>`. The tray and menu entries still work. On Wayland,
global shortcuts depend on the compositor portal.

## Only a person starts capture or dictation

- `runUserAction` in `main.ts` is reached only from `globalShortcut`, the tray
  and the app menu. Deep links, the daemon, the approvals poller and pages cannot
  reach it. `test/user-actions.test.ts` pins this.
- A page can only *request* a screenshot through `captureScreen()`. The preload
  refuses the request without transient user activation, which means a click or
  key press in that frame, and answers `needs_user_action`.
- Main does not trust the renderer's activation check. `page-capture-gate.ts`
  records trusted input on each window's contents (`input-event` for clicks,
  `before-input-event` for keys); a page cannot produce these events. Main
  refuses a page request with `needs_user_action` unless a click or key press
  reached the asking window in the last 1 s, and spends that input on one
  request. It allows one pending page request (`busy`) and one per 10 s across
  windows (`rate_limited`). Shortcut, tray and menu captures skip the gate.
- Main then opens the bundled capture overlay (`capture.html`). A page's
  overlay names who asked ("Shiba dashboard is requesting a screenshot." or
  the quick panel); the person's own shortcut, tray or menu capture shows no
  label. No image exists until the person drags a region, picks a window or
  chooses **Whole screen** there. Escape cancels.
- Chromium's own `display-capture` and video `media` permissions stay denied
  (`session-permissions.ts`), so a page cannot read the screen another way.
- Dictation is a panel intent. Main sends `{ kind: "dictate" }` only from the
  user actions above, and the panel toggles the dashboard's existing voice input
  (`/api/voice/transcribe`). Audio goes to the configured Shiba server as it
  does in the browser, and the server transcribes it with a Workers AI
  speech-to-text model. The desktop holds no provider key.

## Quick panel

The panel is a small always-on-top window that loads `<origin>/quick-panel/`, a
dashboard route rendered without the app chrome (`QuickPanel.tsx`). It sends a
message to a group chat in one of the person's team workspaces, then uploads any
attachment to that message. Both requests carry `X-Shiba-Workspace`, and the
Worker rechecks workspace membership and the room grant on each one
(`test/quick-panel-room-access.test.ts`). The panel never changes the main
window's selected workspace.

The preload exposes `window.shibaQuickPanel` only for a `quick-panel` handshake
on the configured origin at exactly `/quick-panel/`. Main accepts panel IPC only
from the panel window's main frame on that path (`createQuickPanelTrust`). The
dashboard bridge in the main window never carries panel channels. Intents sent
before the page subscribes wait in `panel-intents.ts` and are delivered when
`onIntent` subscribes.

## Screenshots

`capture-overlay.ts` reads the display under the pointer with
`desktopCapturer` at full pixel size. Screens and windows are separate reads,
each with a deadline, because window thumbnails can stall on some Linux
sessions. The overlay shows the frozen screen and a list of other windows. The
quick panel is hidden while the screen is read and is left out of that list.
The image is PNG, or JPEG when the PNG would exceed the 20 MiB room attachment
limit. Its file name is `screenshot-YYYYMMDD-HHMMSS.png`.

On macOS, Screen Recording is a system permission that Electron cannot request
directly, and a never-asked app reads as `denied`. Before capturing, the shell
explains when it captures and what leaves the computer. The first capture then
lets macOS ask. If access is still off afterwards, a second dialog offers
**Open System Settings** and says that Shiba must be reopened. The microphone
prompt uses `NSMicrophoneUsageDescription`, which the release bundle carries. The
shipped macOS build uses hardened runtime and carries the audio-input
entitlement on the app and its Electron helpers. It is ad-hoc signed, without
a Developer ID or notarization.

## Limits

- Dictation fills the quick panel. It does not type into other apps; that would
  need a native input dependency.
- The panel sends to team workspace group chats only. The personal employee
  chat has no attachment path.
- The window picker is empty when the OS reports no other windows, for example
  under a bare X server.
