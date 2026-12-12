# Shiba Chrome side panel

Unpacked MV3 extension that puts the Shiba workspace beside the page you are
on, and carries authenticated browser requests from Shiba Chat into your own
Chrome when you ask for them.

The panel has two parts. The large surface is Shiba's own dashboard, loaded in
a frame on its `/threads/` route from the address you configured — the same
build, the same navigation rail and context panel, the same session as your
open Shiba tab, because the extension holds host permission for the address and
Chrome therefore sends that profile's cookies to the frame. Nothing is
reimplemented, forked or restyled; the sidebar, tasks, approvals and Chat you
see in the panel are the deployed app. The strip below it keeps the browser
control surface: connection state, **Stop now**, and exact-host approval
revocation.

## Install

1. Run `node scripts/build-extensions.ts` from the repository root, or
   `pnpm package:chrome-extension` to build and package.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load
   unpacked**, and pick `extensions/chrome-sidepanel-browser`.
3. Click the toolbar button (or the side-panel icon) to open the panel.

Setting the address, once:

- Easiest: open Shiba in a tab of this profile, then press **Connect active
  Shiba tab** in the panel.
- Or type the address into **Shiba address** and press **Use this address**.
  Only an origin is accepted — `https://shiba.example.com`, or plain `http` on
  a loopback host such as `http://localhost:8788`. A path, query, fragment, or
  embedded username/password is refused rather than trimmed.

Confirm the full address when the panel asks. Check that you recognize the host
before you continue. To replace a saved address, select **Change address**.
Select **Clear workspace** to remove the saved address, unload the workspace,
and return to setup. Clearing or replacing the address revokes its Chrome host
approvals. It does not sign you out of Shiba.

The panel then shows the workspace. Sign in once in a normal Shiba tab if this
profile has no session yet; the panel picks up the same session on its next
load, because both are the same cookie jar. **Reload workspace** re-fetches the
frame and **Open in a tab** opens the same address in a full-width tab when the
panel is too narrow for the surface you need.

## Sign-in and session boundary

The frame is a subresource of an extension page, so Chrome applies its
extension rule: an extension page with host permission for a site is not
treated as a third-party frame for that site's `SameSite` cookies. The frame
therefore loads signed in without a second login and without the extension
ever reading, copying, or storing the session cookie. The extension makes no
API calls of its own to the dashboard and does not proxy the app's traffic; the
frame talks to the origin directly.

What the extension can see is only what any extension page can: it knows the
address you configured, it renders the frame, and it controls the browser
commands described below. The dashboard's own sign-in, workspace membership
checks, and route authorization are unchanged and still decide what the frame
may show.

## Browser control

The panel is also the human control surface for direct, signed-in Shiba Chat
browser requests. A Chat request may use approved agent-owned Chrome tabs; the
dashboard mediates those commands same-origin and the extension never receives
backend cookies or API credentials. **Stop now** is always visible above the
workspace and closes the agent-owned tab group. Exact host approvals are listed
under **Exact host approvals** and can be revoked individually.

If the extension reconnects after Stop, the backend resumes only after the
person explicitly connects the active Shiba tab again and the open panel
supplies a one-time reconnect nonce; a passive service-worker restart or an
already-open panel is not enough.

Security contract: broad HTTP(S) scripting capability is required for Chrome
page access, but it is not model authority; enforcement is exact-host approval
plus agent-owned grouped tabs scoped to their Chat session, exact-host approval
on `approval.html`, automatic continuation of the original frozen command after
approval, no password/OTP/card automation, first-700ms approval-click
protection, `sender.url` validation, and model-visible page text explicitly
labelled untrusted. The workspace frame adds no permission and no new host
match: its address is validated against the same origin policy
(`policy.ts`, `normalizeDashboardOrigin`) that the bridge already used.

## Limitations

- **One side panel per window.** Chrome shows one panel at a time; the
  workspace and the control strip share it.
- **Narrow by default.** A side panel is a few hundred pixels wide, and the
  dashboard is laid out for a desktop window. Widen the panel by dragging its
  inner edge, or use **Open in a tab**.
- **The address must be reachable from this browser.** A frame that cannot
  load shows Chrome's own error inside the frame; the panel has no cross-origin
  way to read it.
- **Session changes need a reload.** Signing out or switching accounts in
  another tab takes effect in the frame on the next **Reload workspace**.
- **Unpacked only.** No store package is published from this repository; the
  folder is loaded by hand. Chrome Web Store submission, store credentials and
  the privacy disclosure are outside this repository.

## Packaging

Run `pnpm package:chrome-extension` from the repository root. It validates the
reviewed manifest permissions and writes zip hashes plus
`dist/chrome-sidepanel-browser/packaging-manifest.json`. The
unpacked-development archive keeps the pinned development key; the
store-candidate archive omits it. Chrome Web Store upload is manual and outside
this repository because store credentials and the first store-key decision are
operator-owned.

## Checks

```bash
node ../../scripts/build-extensions.ts   # emit the .js Chrome loads from the .ts sources
node --test test/*.test.ts               # policy, manifest and shipped-page invariants
```

Real Chrome verification is documented in
`.cursor/skills/verify-shiba/features/chrome-sidepanel-real-browser.md`. It
loads this folder in a real browser profile, signs a disposable operator in to
a loopback Worker, opens the panel, configures the address through the panel,
and asserts that the workspace frame carries that session and renders the
dashboard rather than a sign-in form. `pnpm verify:chrome-sidepanel` runs the
whole lane.
