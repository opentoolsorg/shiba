# Employee tool policy

The dashboard's **Tool policy** page configures registered MCP tool calls for an existing bot profile. It reads the employee directory, active `/api/agents` MCP principals, versioned `/api/employee-tools/:id/policy` grants, and the pending approval queue from the authenticated Worker API.

Available actions are intentionally limited to:

- `gmail_read`: read only exact Gmail message IDs selected by an authenticated owner in the policy UI. The owner searches the connected account, sees message metadata, and selects IDs; each selection is bound to that Gmail connection and expires if not saved before discovery expires. A message grant does not grant a thread or mailbox search. Disconnection or a changed grant blocks future reads.
- `run_status`: read the status of a listed run ID.
- `queue_run`: request a coding run for a listed repository URL; each exact argument payload requires approval.
- `send_email`: request a send from a listed mailbox; each exact argument payload requires approval.
- `notes_list`, `notes_read`: list and read notes the acting member can already read (`knowledge:read`). Personal notes stay creator-only, so a personal note of another member is never returned or readable, including when the employee acts in a shared room.
- `notes_write`: replace one note's markdown with the `expectedVersion` the employee read (`knowledge:write`). Default level Ask; each exact payload requires approval.
- `tasks_list`: list the team workspace's shared task board (`tasks:read`). Team workspaces only, and the acting member must hold an active membership.
- `tasks_create`, `tasks_update`, `tasks_comment`: create, update and comment on a workspace task (`tasks:write`). Default level Ask; each exact payload requires approval. Assigning a task to `agent:<employeeId>` or a human member only records the owner string — it never starts a run, sandbox, approval-to-run or notification.

Notes and task actions are workspace-scoped: the policy grants the acting workspace as the exact resource, and each call then re-checks the specific note (`canAccessKnowledgeResource`) or task board membership. A task write reuses the Work route's membership rule, including its reviewer-only closure and its membership-version fence on the store write.

A stale `notes_write` version returns the notes store's own 409 (`note_version_conflict`) and writes nothing: no new error type, no partial write, and no silent retry with the current version. The employee must re-read the note and retry with the fresh `expectedVersion`, which becomes a new exact-payload approval.

Grants are replaced as one version-checked set and are scoped to the selected employee profile, actor, role, capability and exact resource values. The actor selector includes the authenticated dashboard identity for normal employee chats and active MCP principals for token-authenticated calls. Normal chat execution binds to the user encoded in the verified web-session name and refuses a grant configured for a different actor. Clear all actions and save to revoke the current grants; an explicitly managed empty policy stays deny-all and does not restore broad legacy Code Mode. Profiles that have never had a managed policy retain their legacy workflow. A changed payload, employee version, resource grant, or connection generation does not reuse an earlier approval. The approval page displays the stored payload so the operator can inspect it before deciding.

For a selected custom-agent employee in a normal orchestrator thread, the Worker exposes a lazy tool catalog in place of broad Code Mode: `tool_search` (up to 10 short matches; the best 3 carry their input schema), `tool_describe` (schemas for up to 5 named tools) and `tool_call` (run one). Its sources are the selected built-in Shiba actions, actions of connected apps from the configured connector provider the employee may both search and execute, and reviewed external MCP tools; each source lists only what the current policy already selected, and a match never grants access. `tool_call` routes a connected-app action through `integrations.execute` and everything else through the same checked path as `employee_tool_call`. `employee_tool_catalog` and `employee_tool_call` remain for direct callers but are no longer shown to the model. The catalog projects only currently selected actions and exact resources; every call reloads profile version, the thread owner's actor membership, role, grants and registry scopes. The external MCP `/api/employee-tools/:id/call` uses the same dispatch boundary and continues to require the caller's verified bearer token.

This policy governs only those Worker-side app tools (`gmail_read`, `run_status`, `queue_run`, `send_email`). The selected-resource UI currently supports Gmail only; Slack, GitHub, Linear, and other integrations do not receive new employee read grants from this work. Existing direct Gmail MCP grants remain separately owner-authorized account-level grants. This policy does **not** constrain shell or CLI tools inside a coding harness, add an MCP bearer token or provider credential to a sandbox, or narrow arbitrary code executed by the harness. Those harness capabilities remain governed by the existing sandbox and egress controls. Unsupported Shiba app actions remain unavailable through employee dispatch.

Write approvals are bound to employee ID/version, actor, exact payload, resource, connection generation and, for normal employee-thread calls, the orchestrator session name. An approved write that expires before dispatch can be requested again for fresh consent. Approval consumption and receipt creation are one D1 transaction; a durable consumed marker remains on the approval even after the invocation receipt is pruned after 90 days. While retained, the old call only returns its receipt (including in-progress or unknown outcomes); after pruning it returns a no-replay error and requires operator recovery. It never dispatches again or silently creates new consent for a consumed approval. A profile-policy version change invalidates a queued coding-run approval and requires requeueing.

## Approval levels

Each native action has an Ask / Auto / Off level per employee, stored in `employee_tool_levels` (migrations `0071` and `0082`) and set with `PUT /api/employee-tools/:id/levels` by an authenticated person with manage access (API keys and agent tokens are refused). Reads default to Auto and writes to Ask. Off refuses dispatch with `employee_tool_off` and removes the action from the run catalog. Ask on a read sends it through the same exact-payload approval and one-shot claim as a write. `queue_run`, `integrations.execute` and `send_email` allow only Ask and Off; a stored level that is no longer allowed is read as Ask. The mailbox send and sandbox start approvals remain separate.

Imported employee bundles can carry source-format tool grant requests (for
example from Claude Code, Codex, Cursor, or OpenClaw definitions). Those entries
are portable review metadata, not active authority. Import maps recognized
native capabilities into the employee's selected capability set only with an
explicit per-employee Ask level in `employee_tool_levels`; it creates no active
connection/resource grant and does not connect accounts, activate integrations,
start a sandbox, or approve a payload. Source-native tools without a Shiba
capability remain review notes with no executable capability. After a person
separately restores/configures the archived employee, the same exact-payload
approval and connection generation rules apply before dispatch.

Queueing a coding run and admitting an employee into a collaboration room both require the employee's current profile version and a live resource grant for every configured app-tool scope. An Off level removes the action from the run catalog and refuses its calls without blocking that admission.

`GET /policy` returns `levels` with each action's allowed levels, its default, and `suggestStanding` once two one-time approvals were decided in 14 days. A decision with `alwaysApprove: true` approves the call and sets the tool to Auto when Auto is allowed and the decider can manage the employee. `GET /api/employee-tools/approvals?view=history` lists decisions visible to the same audience as the original request, with `levelAtDecision` and `levelAtExecution`.

A direct `PUT /levels` change returns a receipt and a ten-minute single-use undo token (migration `0082`). The stored token is SHA-256 hashed; the raw token appears only in that response. The write captures the overwritten level with a compare-and-write guard, so undo restores the actual predecessor rather than a stale concurrent read. `POST /levels/undo` requires the same human manage authority, consumes the token atomically, and restores only the policy level. It does not recall work already dispatched or reverse an external effect. A newer level mutation invalidates the older undo credential.

## Employee page: MCP tool assignments

The employee page's Tools tab lists the reviewed external MCP tools already granted to that employee. It reads the same `GET /api/employee-tools/:id/policy` response the Tool policy editor uses (`grants`, `toolScopes`, `externalCapabilities`, `externalResourceArguments`); there is no new route, grant model or migration, and the page writes nothing.

Each row shows server and tool, the bounded resource field and exact resource values, the level, and a state:

- **Ready:** the tool is still offered (server enabled and healthy, tool enabled and reviewed, one flat required string field), its schema and server generation match the grant, and the employee profile lists its scope.
- **Not in profile:** the grant exists but the profile's saved tool scopes do not list it, so it cannot run.
- **Needs review:** the tool is offered but the server generation or schema changed since the grant; the grant cannot run until the tool is reviewed and assigned again.
- **Unavailable:** the tool is no longer offered (server disabled or unhealthy, tool unreviewed or without a bounded resource field). The response does not say which, so the page names all of them.

An external tool's level is read from its reviewed effect: `Ask` (each call waits for an exact-payload approval) or `Read`. The per-tool Off / Ask / Auto levels above cover native tools only, so an external tool has no Off level; remove the grant to stop it.

**Assign MCP tools** opens the existing editor with the employee selected, through `?tab=employee-tools&employee=<id>` (or the in-app navigation when the page supplies it). The editor treats the id only as a request: if the employee is not in the caller's directory, or the link names no single employee (an empty or repeated `employee`), it selects no one, leaves the address as it is, says so, and keeps Save disabled until a person chooses an employee. Once an employee is selected the address names that employee: the editor writes `employee=<id>` when it opens, adds a history entry when the selector changes, and follows Back and Forward, so a reload or history step shows, and saves to, the same employee. Saving there still replaces the grant set as one version-checked write, so revoking one tool stays in the editor. Team workspaces show no MCP section because tool grants are personal-only. A connected server is not a permission.

## Employee page: app assignments

The Tools tab also lists the employee's app grants, beside the MCP section. It adds no grant model and writes no grant. The personal section reads the owner's connections, and that read can refresh the connector registry as it already does; no permission changes.

- **Personal workspace:** the active `integrations.search_actions` (Discover) and `integrations.execute` (Execute with approval) grants from the same policy response, grouped by app, each beside the state of the owner's own connection read from `GET /api/integrations/provider/connections?includeUnavailable=1`: Connected, Not connected, Needs reconnecting (with the provider's reason), Several accounts (more than one account is available, so the page cannot tell which one the grant is bound to and does not say whether it can run; only available accounts are counted), or Unknown when the connection read fails. The policy response does not carry the connection generation a grant was made against, so a replaced personal connection is not reported as stale here.
- **Team workspace:** the shared-account grants the viewing member holds for this employee, from `GET /api/workspace-integrations/employees/:employeeId/grants` (see `docs/workspace-integrations.md`). Status shows Ready, Needs reconnecting, Connection replaced (grant stale), Employee changed or Authority changed. Other members' grants are not listed, and a list cut at 50 grants says so. A grant on a revoked connection is omitted, and an archived connector shows as needs reconnecting. A manager (owner or admin) sees **Revoke** on a grant, confirms, and the page revokes that one grant by its id and version through `POST /api/workspace-integrations/grants/:grantId/revoke`; a grant that changed since the list loaded answers 409, revokes nothing and the list refreshes. A member sees no Revoke because the grant editor does not let a member revoke either. "Open shared accounts" goes to the existing grant editor. "Connect apps" opens Integrations.

Connected is not permitted: a connected app runs only what a grant allows, and every execute still waits for exact-payload approval.

## Asking other employees

An employee's level for asking other employees is stored in the same `employee_tool_levels` table under capability id `mcp:shiba:delegate_agent` (no migration) and is changed only through the same `PUT /levels` and `POST /levels/undo` routes, so it has the same manage-access rule, receipt and undo. An employee with no stored row stays on Auto, which is the behaviour before this level existed; an unreadable stored value reads as Ask.

- **Off** removes `list_agents` and `delegate_agent` from the employee's turns. The level is read when a turn starts and again on every `list_agents` and `delegate_agent` call, so a tool captured by a turn that began before the change is refused at call time (no roster, no child conversation); a child already admitted is not interrupted. When the level cannot be read, or there is no approval storage, it reads as Off.
- **Ask** raises an exact-payload approval for each request before the child is admitted. The record binds the asking person, the asking employee and its version, the conversation, the target employee and version, the task, the explicit context, the permission ceiling and the resource and level ceilings it inherits, so a widened ceiling is a different request; a changed task, context, target or version is a different request. It shows in the same pending list as other approvals, to the asking person only; the external-MCP approvals routes (`/api/v1/mcp/servers/:id/approvals`) never list or decide it. A rejection admits no child and creates no child conversation, and the same request is not put to the person again for ten minutes (the model gets a declined result instead); a changed request, or the same request after the ten minutes, raises a new approval. An approval is used once: admission marks it consumed, and asking the same request again raises a new approval. It is never a credential: the child still runs inference only and inherits only the narrowed ceiling.
- **Auto** admits the child without a card.

Each employee's level governs that employee's own asks, so a child that asks onward follows its own setting. A delegation approval has no "Approve and always allow": the level is changed only from the policy row, by a person with manage access, and the route refuses `alwaysApprove` for this capability. Asking never starts a sandbox, queues a run or publishes anything.


The MCP section names why a granted tool cannot run: **Off** (the server or tool is turned off), **Server unhealthy**, **Tool unreviewed**, **Needs review** (the schema or server changed), **Not in profile** or **Unavailable** (disabled or removed server, removed tool or no bounded resource field). The policy response adds `externalGaps`, a map from a granted tool's capability id to `server_off`, `server_unhealthy`, `tool_off`, `tool_unreviewed` or `no_resource_field`; a tool offered now has no entry. A native tool whose level is Off shows "Off" in the Active tools list. Revoking an MCP or personal app grant stays in the Tool policy editor, which replaces the grant set as one version-checked write.

## Paused runs waiting on an app account

An app call refused because the account is missing, replaced or no longer ready pauses the run instead of ending the turn. The Worker stores one `run_connection_pauses` row (migration `0080`) keyed by run, action and argument hash, and adds one `connect_app` block so the dashboard chat shows a Connect card. The row freezes only the request: run, owner, workspace, employee version, capability, action, resource and exact arguments. It is never a permission.

The card links to the employee's app grants in Tool policy, in a new tab so the paused run stays visible. Resuming answers that card. The Worker re-resolves the employee context from current stores and re-enters the normal dispatch, so the current employee version, grants, connection generation and Ask level apply again. A write becomes a fresh exact-payload approval for the current connection; a completed write returns its recorded receipt and never dispatches twice. While the account is still missing the answer is refused with `app_connection_missing`, the card stays pending and nothing is executed. Chat-channel runs keep their existing refusal text and get no card; `connect_app` blocks are not actionable from Slack.

For Ask reads, pass a new `readRequestId` (1–96 letters, digits, underscores or hyphens) to `tool_call` or the employee `/call` endpoint when making a distinct read with identical arguments. Reuse that ID when retrying the same request. The ID separates approval requests; it never supplies consent, and writes reject it.

## Local verification

`apps/frontend/src/components/EmployeeToolPolicyView.test.tsx` covers dashboard request shapes and selected Gmail IDs using a deterministic local fetch adapter. Backend tests use local D1 and deterministic handlers to cover the normal `beforeTurn` selection after grant setup and revoke, unused-approval reconsent past TTL, and consumed/unknown receipt replay fences. Gmail tests use mocked Google responses for metadata-only discovery, owner/connection scoping, exact selected-message reads, denied grants, revocation checks before and after a provider read, and disconnected connections. These tests do not read a live inbox, send email, call a live MCP client, invoke a model/provider, start a sandbox or create a real coding run.
