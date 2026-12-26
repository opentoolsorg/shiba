# Browser use

Shiba's browser tool is a Cloudflare Browser Rendering session driven through
one Durable Object per session. The agent never touches the page directly —
it sends named commands; the DO is the only owner of the `Page`.

## Pieces

- `src/tools/browser-session-do.ts` — `BrowserSession`, the DO. Holds one
  puppeteer `Browser`/`Page` pair, serializes every command through a single
  promise chain (`this.pending`), and enforces two deadlines: sessions idle
  out after 3 minutes (`IDLE_MS`), a human sign-in approval after 2
  (`APPROVAL_MS`). An employee's browser waits 15 minutes (`PERSON_WAIT_MS`)
  when its page needs a person or a person takes over. `deadline()` owns this
  rule, and a command never makes the wait shorter. The viewport is 800×600, the
  default that `@cloudflare/puppeteer` sets on each connection.
  Stop is the one command that does not wait in the chain: it closes the browser
  under a stuck command, and `save()` stops that command from bringing the
  session back. A page dialog blocks its page, so the session dismisses each
  dialog while it is connected (it accepts "leave this page?"). A dialog that
  opens between two connections cannot be dismissed. Commands then fail after
  10 seconds (`PAGE_ANSWER_MS`) until the person selects Stop.
- `src/tools/browser.ts`, `browser-sessions.ts` — the tool surface: command
  schemas (`BrowserCommand`) and the registry from name → DO stub.
- `src/tools/browser-page.ts` — server-owned page extraction and the bounded
  declarative step schema. Snapshot extraction is a fixed function; callers
  cannot supply page JavaScript.
- `src/tools/browser-profiles.ts` — encrypted per-employee cookie profiles.
  Profile ciphertext is vault-bound by purpose, organization, employee, and
  exact origin; plaintext cookies never appear in tool output or audit args.
  Operators can bootstrap an exact-origin profile, list metadata, and revoke
  one site or all sites from Employee tool policy; employee deletion also
  removes profile state.
- `src/tools/browser-routes.ts` — HTTP routes for dashboard panel operations,
  saved-login management, and sealed masked-secret submission/cancellation.
  `handleEmployeeBrowser` serves `/api/custom-agents/:id/browser`: the Computer
  tab, in the chat details and on the employee's page (`section=browser`),
  watches and controls the browser that the employee opened.
  `custom-agents-routes.ts` checks the access first.
- `src/tools/browser-url.ts` — `assertPublicBrowserUrl`, the SSRF guard: only
  public http(s) origins; private/link-local IPs are refused before any
  navigation *and* re-checked on every read of `page.url()` (`pageUrl`), so a
  redirect cannot smuggle the agent onto an internal host. `browserGuardrails`
  gives Browser Rendering the hosts of one session: the opened site
  (`browserSite`, from the public suffix list), common CDNs, and the Google and
  Microsoft sign-in pages. Hosts under a shared suffix, such as
  `alice.github.io`, are each their own site.
- `src/tools/browser-logins.ts`, `browser-sign-in.ts` — the human sign-in
  flow. An agent can ask a person to log in on a site: the request mints an
  approval (`browserLoginIntent`); only after a human acts does the DO mark
  the session `signedIn` with the code consumed exactly once. The form can ask
  for the username, password and code on one page or one by one. Every step
  must stay on the approved origin, and the code is sent once. When the site asks
  for a code that Shiba does not have, the result is `needsCode` and not
  `signedIn`. The browser stays open, so the person can take over and finish.

## Take-over (human in the loop)

`controller` on the session records who drives. When a person takes over,
agent commands return `PAUSED` ("a person is controlling the browser") —
including screenshots, so the model cannot see what the human types.
Hand-back clears the controller and the agent resumes. There is no merging
of control: one driver at a time.

An employee has one browser for each person that it acts for, so the dashboard
can find it. The conversation that opened the browser owns it (`Session.owner`).
Another conversation gets an "in use" error until the browser closes. The owner
comes from the trusted dispatch context. It is the conversation and not the run,
because an EmployeeRuntime turn has a new run id each time. Delegated work uses
the root conversation, the root employee and the person, so a child employee can
continue in a later task after a person helps. A call to
`/api/employee-tools/:id/call` has no conversation, so its owner is `direct-call`.

An employee gets `needsPerson` with a dashboard link (`section=browser`) when its
page shows a human check or a sign-in. It sends the link to the person and stops.
The link always names a workspace: the team id, or `workspace=personal`. The
dashboard selects it only if the person may use it.

Two rules look at the fields of a page, and they are separate on purpose:

- `sensitive` masks a field. It is loose, because a mask too many is safe.
- `personSignals` decides who must act. It is exact, because a false alarm stops
  the work and holds the browser for 15 minutes. It reads only visible text,
  whole words and visible CAPTCHA widgets, also in visible frames. It ignores
  the text of an article, a page with much text, a search box, and a small
  sign-in form in a header next to other content. Each secret field that it
  finds is also masked.

The text patterns are English. When they miss a page, a person can still open the
employee's browser and take over.

The live view also works on a page that did not load. Its address is then empty,
so the person can still hand back or stop. A page on a private address gives no
address and no picture. Hand-back
saves the cookies again, because a site often answers a sign-in after the last
input. Only cookies of the opened site are saved, so a person's Google or
Microsoft session never becomes the employee's sign-in.

## What the model sees

`displayUrl` deliberately hides information: before sign-in the model gets
`origin + pathname` (query strings may carry secrets); after a signed-in
session it gets `origin` only. `redactBrowserLoginOutput` strips credential
material from any tool result. Screenshots are delivered as bounded image
bytes through the same serial queue.

For employees, `browser_open` defaults to Ask, because a page address can carry
data out. A person approves the exact address, or sets the tool to Auto. The Slack,
Discord and Telegram cards say when a long address is cut, and they turn off
link previews. Teams gets a notice without the address. Reads of the open page
stay on Auto. This level covers employee tool dispatch only.
The browser tools in dashboard Chat and on `/mcp` do not use it.

Employee dispatch sets `approved` only after the policy allowed the exact call: a
used approval, or a tool on Auto. Without it, a submit button is refused. `/mcp`
never sets it. `browser_snapshot`, `browser_run_steps` and `browser_close` exist
only for employees, not on `/mcp`. `browser_run_steps` always needs `approved`.
`browser_close` frees the browser and keeps the saved sign-ins. Like each other
tool, it is refused while a person has control, and for another owner.

A click or text never reaches a password, code or card field, also with
`approved`. The session finds the element, checks that element, and then acts on
the same one (`act()`), so a selector such as `#pw` gives no way around the rule.
Before it types, it moves the focus and checks again, because some fields turn
into a password field on focus. Use a saved sign-in, a masked card or Take over.

`browser_open` returns a redacted semantic snapshot after a bounded network
settle. The snapshot contains text plus interactive elements keyed by
ephemeral refs (`r<revision>.e<n>`). `browser_snapshot` refreshes those refs;
`browser_click` and `browser_type` accept either a selector (with the existing
approval gate) or one fresh ref. For a selector, the DO inspects the element on
the page: without an approval it refuses a click that submits a form and text in
a credential field. An employee session skips this check, because the tool level
of the employee already asks. Ref use is approval-gated in chat; the DO also
rejects sensitive credential fields and unapproved submit-like targets using
server-owned snapshot metadata. Ref targets expose and persist only the
redacted display label copy shown in the snapshot. Exact canonical labels are
held only in non-persisted Durable Object memory for freshness comparison, so
ordinary browsing does not depend on vault configuration and a Durable Object
restart fails closed until a fresh snapshot. Canonical labels use one shared
Unicode-code-point-safe capture/verification helper, which also uses the same
full canonical label for sensitivity classification; exact labels over 1,024
code points are not truncatingly compared and fail closed instead. Two distinct echoed labels that
redact to the same display text therefore cannot pass as the same control. Refs are
generation-scoped: after an action returns a new snapshot, old refs fail
closed. Before using a ref the DO re-inspects the structural selector in the page and requires the visible role,
tag, exact canonical label, sensitivity, and submit-like classification to match the captured
snapshot metadata; changed or ambiguous elements fail closed. Cookie-consent rejection is a
fixed server-owned helper that only clicks explicit reject/decline/necessary
labels; ambiguous or accept-only banners are left alone. Bot-check markers are
reported as takeover guidance and are never bypassed.

`browser_run_steps` is the secure equivalent of a page script: a bounded,
validated sequence of snapshot-ref clicks/types, allowlisted keys, and short
waits. It is not JavaScript evaluation, cannot read cookies or storage, and is
disabled after saved sign-in. Employee browser invocations made through the
employee action dispatcher carry server-vouched employee identity outside tool
arguments. Those sessions use the `browser_profile_states` table: same-origin
cookies are captured after state-changing actions, encrypted at rest and stored
for one exact organization/employee/origin. Before navigation,
`loadBrowserProfileStates` restores every stored origin of the opened site,
because a sign-in can end on another address than the one that was opened. Each
cookie keeps its own address, and a revoked site restores nothing. They are not shared with other employees or unprofiled browser sessions. Operator
bootstrap is idempotent and additive: the first use creates an exact-origin
binding with empty encrypted state, while repeat bootstrap preserves cookies
already captured for that origin. Profiles are HTTPS-only: plain HTTP cookies
are not restored or newly persisted. Legacy HTTP rows may still exist from the
earlier implementation, so single-origin revocation accepts exact public HTTP
or HTTPS origins while bootstrap remains HTTPS-only.

A revoke counts for the whole site, because the addresses of a site share
cookies. It empties each row of the site and sets `revoked_at`. A row is live only
when its `updated_at` is later than the last `revoked_at` of its site. Bootstrap
of one address allows the site again: it writes a new `updated_at` and keeps
`revoked_at`. Before that, nothing is loaded or saved for the site.

`revoked_at` stays so that a browser that opened before the revoke
(`Session.openedAt`) can never save again, also after a bootstrap. A revoke of
everything also writes the row `*`, which stops such a browser on a site that has
no row yet. Active browser sessions are short-lived and may
already hold cookies in memory, so revocation is a stored-profile cleanup boundary rather than
remote logout; operators should use site sign-out or session close when a
live session exists.

## Masked secret fill

`browser_request_secret` is the generalized secret path beyond saved-login
sign-in. It is available only in signed-in private dashboard Chat. Before an
approval is minted the backend verifies that the current page is on the exact
HTTPS origin and that the requested fresh snapshot ref is still a sensitive
password, code, card, or secret field. It also stages a separate short-lived
secret-request Durable Object keyed by the tool call.

The approval card is the only collection surface. A person types into its
password input; chat text, model context, approvals, telemetry, and tool
arguments never receive the value. The card posts it once to
`/api/browser-secret-requests`, where it is encrypted with vault purpose
`browser-secret` and additional authenticated data containing the actor, tool
call, and exact origin. Rejecting awaits an idempotent cancellation and deletes
the request when present. After human
approval the browser session takes the ciphertext exactly once, fills the
staged sensitive ref only while the page remains on the same exact origin,
deletes the request, and reports only metadata plus a redacted snapshot. The
session validates origin, target sensitivity, and exact ref freshness before
consuming the one-shot request, then records sealed credential use before the
fill. The fill itself is navigation-race safe: a secretless validation runs in
one isolated browser execution context, and the secret is sent only to that
same context after validation. Cross-document navigation destroys the context
before the second call, while the fill call revalidates origin and target
atomically before writing the value. The write is input-compatible rather than
a bare value assignment: it focuses the control, replaces pre-existing field
content, tolerates constrained inputs that reject selection writes, and emits
keyboard events with legacy `keyCode`/`charCode`/`which` values plus the
beforeinput, input, and change lifecycle while inserting the value. Completing
that write/event sequence is success; verification logic may legitimately
clear an accepted one-time code afterwards. Fill or navigation failure cannot leave
an unfenced browser or reusable request. Subsequent snapshots and reads decrypt only server-owned
ciphertext retained for the life of the browser session for redaction
matching; raw, URL-encoded, and base64/base64url forms are stripped. After
credential use the displayed URL is reduced to origin so reflected paths
cannot echo the value; before credential use path output is redacted and query
strings remain hidden. Batch browser steps and agent screenshots are disabled
after credential use, and the one-shot request cannot be replayed.

## Teach by demonstration

While a person controls the browser, the dashboard can explicitly start and
stop demonstration recording. Only structured human input on the human control
channel is recorded. Click and key steps keep semantic target metadata where
available; text typed into a sensitive field, or any text after saved sign-in,
is stored as masked rather than reconstructible characters. Stopping the
recording creates a disabled personal extension-skill draft whose instructions
are `SKILL.md`-style markdown. It is review material, not a tool grant, and is
not enabled or executed automatically.

## Local desktop browser (operator-only)

The Electron app also has an isolated Local Browser window for visible,
operator-triggered actions. Its bundled local UI is a separate trusted
surface; it does not add local-control authority to `window.shibaDesktop` or
the remote dashboard. The operator approves one exact `http(s)` origin. Each
approval gets a fresh non-persistent Electron session; stop, window close,
target change, and app quit revoke control and clear that session's cookies,
cache, and storage. Browser permissions, pop-ups, downloads, cross-origin
requests, and cross-origin navigation are denied.

The only app-issued page action is clicking one visible, enabled `<button>` by
its exact visible or accessible label. The app does not read page text or
screenshots, inspect form values, type into the page, or import saved logins.
Take-over refuses new app-issued actions immediately and waits for any
dispatched action to finish before confirming. Actions resume only after
the operator hands control back.
This local window currently has no task-agent/MCP bridge; its action field is
operated directly from the trusted local UI. Native-window capture/input is
unavailable unless a verified OS-scoped provider is added; global input tools
are not a fallback.

## Chrome side-panel browser (human Chrome)

`chrome_browser` is a separate authority boundary for a direct, signed-in
human dashboard Chat request. It uses the person's own Chrome through the
unpacked MV3 extension in `extensions/chrome-sidepanel-browser`; the extension
never receives cookies, bearer tokens, or API credentials. The authenticated
dashboard tab mediates `/api/chrome-browser/*` same-origin routes, validates
`sender.url` before forwarding commands to the extension, and posts results
back. The backend Durable Object relay binds commands to the private session
actor and thread and deliberately refuses API-key, automation, Slack, team,
and agent-to-agent surfaces. A read of `/api/chrome-browser/pending` claims
the waiting commands, so a dashboard tab reads it only while the extension in
its own browser answers. A chat stop cancels the one action that the chat waits
for (`chrome-cancel`) and leaves the Chrome session open. While an action runs,
the dashboard tab reads its status from `/api/chrome-browser/command` about once
a second. After a stop it sends `shiba.cancel` with the command id to the
extension, which closes the approval tab and does not do the action, also when
the person approves later. An action that the extension starts before that
message arrives can still finish. If the dashboard tab closes or reloads while
Chrome waits for approval, nobody sends that message: the approval tab then
stays until the person answers or the action expires after two minutes.

The extension declares broad HTTP(S) scripting capability because Chrome host
permissions cannot express the port-sensitive exact-host boundary and native
optional-permission prompts cannot replace Shiba's frozen-action approval.
That capability is not itself model authority: the exact-host approval,
owned-tab, sender-origin, sensitive-field, Stop, and result-labeling checks
remain the enforcement boundary. The extension opens only tabs it created, records their owning Chat session,
keeps them in the `Shiba agent` tab group, and never lets another session act
in them. Owned-tab identity is persisted so a service-worker restart does not
make Stop forget the group. Stop is always visible in the side panel, cancels
queued work and pending host-approval waits, and closes the owned group. Stop
is persisted in extension storage. Reconnecting after Stop is a fresh human
action: the panel mints a one-time nonce only when the person explicitly
connects the active Shiba tab, closing the panel invalidates it, and both
backend resume and extension resume must use that same nonce. Opening a host
requires exact-host approval on an extension-owned approval page; approval
clicks are ignored for the first 700ms and can be revoked in the panel. The
original command remains pending while that approval page is open, so
approving continues the same frozen action without asking the model to retry.
Denial or closing the approval tab completes the command without execution.
The two-minute extension command expiry is the authority fence; the backend
waits slightly longer so a command cannot act after the caller has already
timed out. Approval and execution are re-checked after navigation, and the
injected action itself refuses to run if the document host changed. Password,
OTP, and payment-card fields are refused both before transport and in the
page. Results are schema-normalized, bound to the queued action, capped, and
read output is explicitly labelled `UNTRUSTED PAGE TEXT` before it reaches the
model. Native form submission and password-like typing still use Shiba
approval: the extension refuses a click that submits a form unless the selector
says `submit`, because Shiba asks the person for each such selector. The extension does not use imported cookies itself; ordinary Chrome
session state remains under the human browser profile and never enters the
Worker. MV3 termination during a long approval can still lose the in-flight
continuation promise; the command expiry remains the safe failure boundary and
browser-restart durability is not claimed.

## Workspace surface in the panel

The same extension also puts the workspace beside the page. The panel loads the
dashboard itself in a frame on its `/threads/` route from one configured
origin, so the agent rail, context panel, threads, tasks and approvals in the
panel are the deployed app and not a second implementation. The origin is
either the active Shiba tab the person connects or an address they type; both
go through `normalizeDashboardOrigin` in `extensions/chrome-sidepanel-browser/policy.ts`,
which accepts an origin only (https, or http on loopback) and refuses a path,
query, fragment or embedded credentials. The background worker validates the
same message again before persisting it.

The panel displays the full new origin and asks for confirmation before loading
it or changing the browser bridge's origin. **Clear workspace** removes the
saved origin, unloads the frame and returns to setup. Clearing or switching
origins disconnects the previous origin, cancels its pending browser approval
prompts, and revokes its saved host approvals.

Framing works without a cookie change because Chrome exempts an extension page
that holds host permission for a site from third-party `SameSite` treatment, so
the frame receives this profile's ordinary Shiba session. The extension never
reads or copies that cookie; the frame talks to the origin directly and the
dashboard's own auth and workspace-membership checks decide what it may show.
No permission, host match, or API route was added for this surface. A browser
profile with no Shiba session shows the app's sign-in form inside the frame,
which is a third-party context and cannot set the session cookie; the panel
therefore points at a normal tab for the first sign-in and reloads the frame
afterwards.

Product decision: this Chrome side-panel lane is the supported browser-control
surface for signed-in human Chat requests. The desktop click-a-button-only
local browser is retained only as a local operator/trusted-window surface. It
is not the preferred agent browser UI, is not a credential or automation
authority source for agents, and should not gain a remote/agent bridge unless
that boundary is redesigned and documented.

Durable verification uses `.cursor/skills/verify-shiba/scripts/drive-chrome-sidepanel.ts`
against the isolated loopback verification Worker. It loads the unpacked
extension in real Chrome, signs in a disposable operator, clicks the real
approval page, and captures HAR/trace/screenshots/evidence for continuation,
read/click/type, and password-field refusal. The verification-only command
endpoint is fail-closed unless the loopback mock-GitHub stand-in mode is active.
Packaging groundwork is `pnpm package:chrome-extension`; store upload remains a
manual operator decision because Chrome Web Store credentials and the first
store-key decision are outside this repository.

## Frontend

`apps/frontend/src/components/BrowserPanel.tsx` renders the live frame and
the take-over / release controls. After a failed read it keeps Stop and Hand back
while the browser is open. On an employee's page it also says when the browser is
closed, because a person can come from a help link too late. In a chat it hides.
`ApprovalCard.tsx` renders the masked secret
card, and `EmployeeBrowserProfiles.tsx` renders exact-origin bootstrap and
revocation metadata inside Employee tool policy using the shared dashboard
tokens. It talks to `browser-routes.ts`, never to
the agent's tool path — the human channel and the agent channel are separate.

## Rules for changes

- Every new command goes through `BrowserCommand` and the serial queue; never
  hand a `Page` to two callers.
- Keep `assertPublicBrowserUrl` on every path that produces a navigation or
  a URL read.
- Any output the model can read must pass through the display/redact
  helpers — the sign-in wall is meaningless if a URL leaks the token.
- Never add caller-controlled page evaluation. Multi-step browser automation
  must remain declarative and stop after saved sign-in or credential use.
- Profile identity must come from trusted dispatch context, never tool args;
  profile ciphertext stays scoped to organization, employee, and exact origin.
