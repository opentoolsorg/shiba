# Workspace-shared app accounts

Workspace app sharing uses a separate namespace and explicit consent. It does
not copy, relabel or transfer a personal app connection. A workspace
manager chooses to share an upstream account with that workspace, then grants
an exact employee version and verified member access. This establishes Shiba's
sharing scope, not proof of legal company ownership at the vendor.

The initial identity contract supports verified native Shiba accounts. The
native account ID, verified email, workspace role and membership version are
bound together. Access-only identities without a native account are unavailable
for this scope. Existing personal account paths retain their prior behavior.

A sign-in without a verified native account gets 403
`workspace_native_session_required`. The Apps page then shows the
[email check](bootstrap-email-verification.md) in place of the list. The server
gives the same code when its own check fails, so the page cannot tell the two
apart yet.

## Setup and consent

1. Add `COMPOSIO_API_KEY` to the Worker. See
   [the setup guide](../apps/web/src/content/docs/docs/integrations-setup.md).
   A catalog entry or configured OAuth client does not prove a working account.
2. Select the workspace and open Apps. A current native owner or admin starts
   consent with the explicit `workspace-members` audience. The server derives a
   `w_` alias from the workspace ID. Personal accounts continue using `u_` aliases.
3. Complete vendor sign-in in the isolated OAuth window. Shiba records a pending
   receipt before the upstream request, then confirms the exact workspace alias,
   service and server-issued OAuth consent fingerprint through a fresh account
   read. Closing a popup or sending a completion message does not grant access.
4. The original initiating native manager must still have the same account ID,
   role and membership version when reconciliation completes. Duplicate matching
   receipts do not create or activate another connection.
5. Grant a specific current employee version and native workspace member either
   discovery, execution, or both. There are no automatic grants. Execution-only
   permission does not implicitly grant discovery in the UI.

The consenting manager and the manager who grants access must retain their exact
native account identities and workspace membership versions. Removal, demotion,
account replacement under the same email, employee edits, consent replacement,
connection changes or grant revocation pause use. Recovery requires a current
manager's explicit cleanup and fresh consent or a new exact grant as appropriate.
Automatic personal account transfer and silent ownership replacement are absent.

## Manual execution

The manual page does not start a team model session or borrow deployment model
credentials. A granted native member can discover action metadata, enter exact
JSON arguments and request human review. A current native workspace owner or
admin reviews the frozen action and arguments. The first decision wins. Status
messages, model output, tool descriptions and occupational role names cannot
approve an action.

After approval, only the original native requester can explicitly execute that
request. The Worker validates the current workspace, native account identities,
employee and grant revisions, selected connection, consent generation, action
service, schema digest and exact argument digest. It revalidates after remote
preflight reads and claims the execution once in D1. The trusted cancellation
signal and frozen consent deadline are checked synchronously before the action
request. Cancellation known before sending prevents the POST; an in-flight
external request cannot be promised to retract its effects.

An uncertain external POST outcome is retained as `unknown` and is not repeated.
The whole connection blocks new actions while another request is executing or
has an unknown outcome, including requests from another actor. A missing receipt
after five minutes is displayed as unknown, without relaunching work. Operator
inspection is required before further use. Replayed request IDs return their
saved receipt; changed arguments under the same ID are rejected.

Members see only their currently granted accounts and their own currently
authorized requests. Revoked sources do not return cached arguments or results.
Managers can see blocked historical receipt metadata with its protected content
removed. Result strings are redacted structurally and remain untrusted data.

## Use by an AI employee in chat

In a team workspace, an employee that answers a person can use a shared account.
It uses only the grants that this person holds for this employee version.

- **App chat:** the person is the member who wrote the message.
- **Slack:** the person is the manager who set **Let it use my connected apps**. When the employee has its own Slack app, an owner or admin can also decide from the approval card there. See [Approval in Slack](employee-tool-policy.md#approval-in-slack).
  Everyone who can write to the employee there uses that manager's grants. When
  it is not set, the employee has no shared account.
- **Delegated turns and routines:** no shared account.

`tool_search` shows an action with the source `shared_app` only when the grant has
both `discover` and `execute`. With `execute` only, the employee can run an action
that it can name, but it cannot search. The search also needs the Auto level for
`integrations.search_actions`, because no approval exists for a shared search.

**One account per app.** When the employee also has a grant for the person's own
account of the same app, it uses the own account. The shared account stays hidden,
also when the own account is disconnected.

The employee's level for `integrations.execute` decides what happens:

| Level | Result |
| --- | --- |
| Auto (explicit owner/admin opt-in) | An eligible action runs at once. A kind that the employee holds, such as money or delete, follows the Ask row. See [employee tool policy](employee-tool-policy.md). |
| Ask (default) | Shiba creates a request on the Apps page. A manager decides. The member writes again in the same conversation, and the employee continues only that approved action if its current authority still holds. |
| Off | The employee does not see the account. An approved chat request stops too. |

Each request uses the same code as the manual page. The member, both managers, the
grant, the connection generation, the employee version and the level are checked
again right before the app is called.

**Record.** Each request is a row in `workspace_app_approvals`. `binding_json` holds
`chatLevel`: `auto` or `ask`. An Auto row has no `decision_id`, because no person
approved it. The approvals response marks it with `autoLevel: true`, and nobody can
decide it. The Apps page labels the policy as Auto; the separate receipt status says whether it ran.

**Writes run once per turn.** The request id is `employee-turn:<turn>:<hash of action
and arguments>`. A turn that repeats the same write gets the recorded receipt status without dispatching again. Cached result content is only returned while the current upstream account and local grant still verify; otherwise protected content is withheld. A failed or unknown outcome comes back as an error with guidance. On Auto, an action with a
clear read name, such as `list` or `get`, may repeat in one turn. A name that is not
clear counts as a write. The name never decides on an approval. An unknown outcome
blocks the account as described above, also after a read. Two actions on one account
cannot run at the same time. The second one is not sent, and the employee is told so.

## API and storage

Every request under `/api/workspace-integrations` requires the authoritative
`X-Shiba-Workspace` header and a verified native session. API bearer credentials,
body workspace overrides and guessed actor identities cannot select the scope.
Mutations also require same-origin intent. Account setup, grants and decisions
are manager-only; action requests and execution use the authenticated requester.

`GET /api/workspace-integrations/employees/:employeeId/grants` also returns `canRevoke` (true for an owner or admin). It lists the viewing
member's own active grants for one employee across shared accounts. It is
read-only, uses the same header and native-session checks, and answers 404 for a
non-member, another workspace's employee, a missing employee, or an employee the
member cannot view. Other members' grants are never returned, including to
managers (they use the per-account grant editor). Each grant carries its identity
(`id`, `version`, `actorMembershipVersion`, `employeeVersion`) so a later
single-grant write can present it, plus the app's `providerKey` and a status:
`ready`, `connection_unavailable`, `connection_replaced`, `employee_changed` or
`authority_changed`. A `ready` grant is not permission to act; a manual execute still
needs its exact-payload approval, and a chat execute follows the employee's level. An archived connector reports
`connection_unavailable`, as the runtime does. Grants on a revoked connection are
omitted, and `truncated` is true when more than 50 grants exist. Before returning,
the route re-checks the member, the employee view access and each grant's live
state, and drops any grant revoked during the read. The response carries no
connection id, account label, fingerprint, provider connection id or credential.

`POST /api/workspace-integrations/grants/:grantId/revoke` with `{ "expectedGrantVersion": n }` revokes one grant by identity. It needs the same current owner or admin membership as the per-account grant editor and the same-origin and native-session checks; a member gets 403, a grant of another workspace 404, and a stale version or an already revoked grant 409. It adds no permission, needs no live connection and starts nothing. The next discovery or action request for that grant is refused.

The backend owns policy, provider calls and the `0010_workspace_integrations.sql`
migration. D1 stores workspace connection receipts, explicit grant tuples and
one-shot action approvals. OAuth credentials remain with Composio. The shared
package contains browser-safe response contracts only. No credential, provider
client or Worker binding is imported into those shared contracts.

Connection readiness reports upstream-observed consent and configuration, not a
certified live vendor action. No new OAuth app, credential, account, terms
acceptance, integration send or cloud resource is created by a test run.

## App requests

A member who cannot connect an app can ask for it. A request is workspace text:
it never starts a sign-in, connects an account or grants an employee anything.
Rows live in `workspace_app_requests` and `workspace_app_request_votes`
(migration 0110). All routes are under `/api/workspace-integrations` and use the
same workspace header, native-session and same-origin checks.

| Route | Who | Result |
| --- | --- | --- |
| `GET /requests` | Any current member | Open requests, plus those closed in the last 30 days, 100 at most. Only owners and admins get the emails of the people who asked. |
| `POST /requests` | Any current member | 201 for a new request, 200 when it adds a vote to the open one. |
| `POST /requests/:id/withdraw` | Any current member | Removes the caller's vote. The last vote closes the request as `withdrawn`. |
| `POST /requests/:id/decision` | Owner or admin | `added` or `declined` with an optional note, once, for the version they saw. |

- One open request exists per app: the lower-case catalog key, or the normalised
  name for an app outside the catalog. A later vote never changes the first name
  or reason.
- A member can hold 20 votes on open requests and create 20 requests in 24
  hours, withdrawn ones included. Both limits are checked inside the write.
- An app that already has an active shared account answers 409
  `workspace_app_already_connected`.
- When a shared account becomes active, open requests for its catalog key close as
  `added`. This runs after the connection and cannot fail it. A request made by
  name only stays open until a manager answers it.
- Owners and admins get an `app_request` notification for a new request. People
  who asked get `app_request_update` when it is answered. Both show in the bell
  on the Chats page only; they are not sent by email, Slack or push.
  Home shows owners and admins one line with the number of open requests.
- Only current members' votes count. A request that only removed members made is
  not listed.

`GET /catalog` is open to every current member, so they can find an app to ask
for. A member sees `isConnected` only for an active shared account, and no
`connectionId`. Connecting stays with
owners and admins.

## Clearing an unclear disconnect

A connector service can delete an account without confirming that the vendor
revoked the credential (Composio always reports this). Shiba then keeps the row
as `unknown` and answers 503 `workspace_disconnect_revocation_pending`. It does
not claim that the credential was revoked.

A current owner or admin disconnects the `unknown` row again to clear it. A
`revoking` row older than two minutes can be cleared the same way:

1. Shiba reads every account of the workspace alias, unavailable ones included.
2. If none remains for that app, the row becomes `revoked`. This means that the
   connector service holds no account, not that the vendor confirmed revocation.
3. If one remains, Shiba asks for one more delete and reads again. The row becomes
   `revoked` only if the account is gone. Otherwise it stays `unknown`.
4. If the read fails, the answer is 503 `workspace_disconnect_check_failed`. A failed
   first read changes nothing.

A row that never became active had no confirmed credential. Its first disconnect
does the same read and can finish in one call. An account counts as remaining
when its catalog key, any known alias of that key (`meta` and `metaads`), its id or
its consent fingerprint matches. A row made in another connector service answers
409 `workspace_disconnect_requires_inspection` in every state, because the current
service cannot see that account. A row that never became active does not record
its service, so this check cannot cover it.

Shiba no longer supports OpenConnector, so no service can check its old rows
(`ocg_` ids). An owner or admin can still disconnect such a row. It becomes
`revoked` in one call, without a call to a connector service, and the app can then
be shared again through Composio. This does not end the access that OpenConnector
had at the vendor. A person must remove that access in the app itself.

## Evidence and remaining verification

`apps/backend/test/workspace-integrations.test.ts` exercises actual route,
registry, approval and provider adapter code with real SQLite and fixture HTTP.
It covers private alias isolation, two workspaces, unrelated users, explicit
consent, duplicate receipts, separate human approval, native account replacement,
concurrent requests, one-shot execution, revocation during awaited preflight,
cancel/expiry and unknown effects. Native session resolution and Composio HTTP
are fixtures; no installed OAuth account or vendor action is contacted.

Live acceptance still requires the deployed exact revision, an authorized native
workspace with two test users, the configured Composio key and OAuth clients, and an
explicitly approved harmless provider action. Verify consent, scoped grants,
approval, completion and revocation in that environment before claiming live
operation. Workspace Worker-model billing, unattended shared-account execution,
automatic ownership transfer and Access-only sharing remain unavailable.

## Connect from chat

With `SHIBA_CONNECT_FROM_CHAT=1`, an employee app call made from a Slack,
Teams, Discord or Telegram thread that stops because the person has not
connected the app pauses exactly as a dashboard run does (a `connect_app` UI
block holding the frozen call), and Shiba posts one short message in that
thread with a **Connect <App>** button. The default is off; with it off, chat
runs keep the plain refusal.

The link opens `/integrations#connect-link=<token>` on the dashboard:

- The token is 256 random bits. Only its SHA-256 is stored, in
  `chat_connect_links` (migration 0102), so a database read cannot rebuild a
  usable link. It sits in the URL fragment, which browsers do not send to
  servers or in a Referer header.
- It is bound to the person whose apps the employee used and to their
  workspace, works once, and expires 24 hours after it was posted. Another
  signed-in person, a second use or an expired link gets nothing and does not
  spend it. Signing out does not spend it either.
- Redeeming only tells the page which app to connect. The page runs the
  dashboard's existing connect flow for that person's own account.
- **Finish and tell the chat** reads the person's accounts again and refuses
  until the app is execution-ready. It then re-enters the paused call through
  normal dispatch, which only queues a fresh exact-payload approval; nothing
  runs on connect or on finish. The thread is told the app is connected, and
  the usual approval notice follows. Finishing must happen within an hour of
  redeeming.

Not covered: email threads (no chat-thread context to answer in), and the
planner's `required_resource_missing` readiness, which still shows only in the
dashboard.

## Account nicknames and the default account

The owner of a personal app account can give it a nickname (such as "work
GitHub") and mark it the default for its app with
`PATCH /api/v1/extensions/connectors/:id` and `{ nickname, isDefault: true }`.
Nicknames are unique per person, case-insensitively; the first account of an
app becomes its default. Only the owner can change either.

An employee call to `integrations.*` may pass `account: "<nickname>"`. This is
a check, not a selector: if the granted account for that app does not carry
that nickname, the call answers 409 `integration_account_not_granted` and
nothing is queued.

Limit: one personal account per app per person. Both connector providers
refuse a second sign-in to the same app for the same owner, and an employee
grant binds exactly one connection per app. Several accounts for one app need
provider support first; until then the nickname names the one account and the
default marks it.

## Private and shared accounts

This already existed and is unchanged: a personal account is private to its
owner, a workspace-shared account goes through the consent and grant flow
above, and employee routines with no person behind them get no app tools, so
they cannot use anyone's private account.

## Notes for AI

- The connect link is an unguessable capability, not an HMAC-signed URL; keep
  storing only the digest and never return the token in a tool response.
- Finishing never executes. Keep it going through `resumeRunConnectionPause`
  so the approval-first contract holds.
- `account` on `integrations.*` is a guard. Do not turn it into a selector
  until a grant can bind more than one connection per app.
- Chat use of a shared account lives in `workspace-shared-app-tools.ts`. It must keep
  calling `workspace-integration-actions.ts`. Do not add a second path to the app.
- Never write a decision on an Auto row. Founder evidence uses only decided rows.
- A change of a personal grant raises the employee version, so shared grants need a
  new save. This is why one turn cannot change from one account to the other.
- Pending: a dashboard control for nicknames (the API client has
  `extensionsApi.labelConnector`, no view uses it yet), email threads, and
  planner readiness in chat.
- `revoked` on a shared account can mean "no account remains", see "Clearing an
  unclear disconnect". Never set it from a delete that was not confirmed or read back.
