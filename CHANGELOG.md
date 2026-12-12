# Changelog

All notable changes to Shiba are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/): releases are tagged `v<major>.<minor>.<patch>`.

How to use this file:

- While a PR is open, describe user-visible changes under `## [Unreleased]` in
  `Added`, `Changed`, `Fixed`, `Deprecated`, `Removed`, or `Security` groups.
- The release workflow moves `Unreleased` into a dated `## [x.y.z]` section and
  tags the commit. Do not hand-edit released sections.
- Internal-only changes (tests, refactors, CI) do not need an entry.

## [Unreleased]

### Added
- Employees can work with notes and the team workspace task board through reviewed tools. `notes_list` and `notes_read` return only notes the acting member can read, so another member's personal note stays hidden even in a shared room. `notes_write` replaces a note's markdown with the version it read at Ask level by default; a stale version returns the notes store's 409 `note_version_conflict` and writes nothing. `tasks_list`, `tasks_create`, `tasks_update` and `tasks_comment` act on a team workspace's board for an active member at Ask level, reusing the Work routes' membership, reviewer and version rules. Assigning a task to an employee records the owner only: it starts no run, sandbox, approval or notification, and task authority stays the acting human's. In a team workspace every notes and task call, personal notes included, requires a current membership, so a removed member is refused before anything is queued. The new `knowledge:write`, `tasks:read` and `tasks:write` scopes gate these tools, the shared orchestrator principal holds none of them, and the write handlers refuse any call that did not arrive through an approved employee dispatch.
- Settings has Workspace, Members, Connections, Billing, Usage and Integrations pages that read real state for the personal scope or the selected team: roles from the workspace record, app-connection state with grant counts, the credit ledger, reported run usage and connector readiness. They are read-only and add no permission, purchase or limit control. Usage has no team-workspace report, so a team shows an unavailable state, and a figure a run did not report reads "Not reported".
- People can edit or delete their own plain-text room messages. Edited messages show an "edited" marker, deleted ones stay as a visible tombstone, and messages mirrored in from Slack or Teams say they can only be changed in the source app. `PATCH` and `DELETE /api/collaboration/rooms/:roomId/messages/:messageId` answer 403 to anyone but the author and re-check room and workspace membership inside the write. Desktop shows inline Edit and Delete; mobile uses an overflow menu or a long press. Needs migration 0092.
- Employee profiles show reporting links and workspace ownership, and the roster can filter by department. A saved manager who is no longer visible is marked unavailable.
- Managers can revoke one of their own shared-account grants from the employee page after confirming. The new `POST /api/workspace-integrations/grants/:grantId/revoke` checks the grant's id and version, so a grant that changed answers 409 and nothing is revoked. The MCP section also says whether a granted tool is Off, on an unhealthy server or unreviewed, and a paused run's Connect card links to the employee's app grants.
- The employee page's Tools tab lists the reviewed MCP tools already granted to
  that employee with server, tool, resource field, exact resources, level and
  state (ready, not in profile, needs review, unavailable). "Assign MCP tools"
  opens Tool policy with that employee selected, and a
  `?tab=employee-tools&employee=<id>` link does the same. Tool policy now keeps the
  selected employee in the address, so a reload, Back or Forward shows and saves
  to the same employee. A link naming an employee you cannot see selects no one and
  keeps Save disabled. The list reads existing grants and adds no permission.
- The employee page's Tools tab lists the employee's app grants. Personal
  workspaces show tool-policy app grants beside each connection's state; team
  workspaces show the shared-account grants the viewing member holds for the
  employee, read from the new read-only
  `GET /api/workspace-integrations/employees/:id/grants`. It lists only the
  viewer's own grants, returns no credential, connection id or account label, and
  grants nothing.
- Completed runs can be saved as compiled skill drafts from the dashboard. The
  compile preview parameterizes user-specific values, removes credential-shaped
  values before storage, and saves only a draft that still needs review,
  activation, and a fresh run approval before replay.
- Meeting capture foundation: authenticated manual transcript intake accepts pasted
  text or uploaded WebVTT/plain text, a workflow-owned summarization step produces
  structured draft artifacts, and optional channel delivery is gated by an exact
  meeting-summary publication approval. Teams Graph transcript webhook setup is
  documented but not implemented because the current Teams adapter cannot fetch
  transcripts.
- Unified operational inbox at `/operations/`: a read-only triage view aggregating
  pending approvals, failed or stalled automation occurrences, stalled delegations,
  stale active runs, and leaked sandbox processes, with links back to the owning
  operational surfaces.
- Agent definition import for Claude Code, Codex, Cursor, and OpenClaw source
  files. The employees area can paste or upload static definitions, review the
  parsed employee bundle and untranslated-field notes, then create only an
  archived draft employee; imported tool grants are mapped as Ask/needs-approval
  capabilities and never as active connection, resource, sandbox, or autonomous
  execution authority.
- Personal artifact-workspace employee goals can request execution through
  the ordinary frozen human approval flow, retain exact approval/run lineage,
  and reflect deliverable review state back on the goal. Team workspace,
  repository, and supplied-events goal execution remain explicitly unavailable
  in this slice.
- MCP server-mode collaboration reads: scoped `list_rooms` and `read_messages`
  tools on the existing `/mcp` gateway, plus dashboard approval links in
  `queue_run` and run approval listings. Approval remains human-only; there is
  no MCP approve verb.
- Authenticated voice synthesis through `POST /api/voice/speak`, with explicit
  `TTS_PROVIDER` selection, Cloudflare Workers AI MP3 output, bounded input, and
  an opaque SHA-256 text/voice cache in R2.
- Employee runtime operation controls: bounded delegation, cancellation fencing,
  memory promotion, inspectable employee memory, workspace goal/plan ledgers,
  and honest employee readiness state.
- Slack and Teams channel synchronization, including advanced synchronization
  controls and channel-neutral publication approval behavior across Teams,
  Discord, Telegram, email, and Slack.
- Human-controlled browser and computer-use lanes: live browser inspection,
  browser profile and masked-secret lifecycle controls, cloud computer takeover
  handoff, configurable run desktops with recordings, an optional Docker
  executor for local runner nodes, and outbound agent host control seams.
- Mobile v1 API facade, mobile app-core device seams, and SDK architecture
  seams for the mobile application surface.
- `apps/mobile`: an Expo React Native development scaffold that redeems
  single-use pairing codes, stores and rotates revocable device credentials in
  native secure storage, and exposes an explicit mobile approval inbox. It is
  not a signed store artifact and does not claim native push delivery.
- Cross-platform desktop packaging and first-run onboarding evidence: Linux
  AppImage packaging, macOS DMG install smoke validation, Windows NSIS install
  smoke validation, clearer activation guidance, connecting state, and safer
  server-address normalization.
- Memory, file, archive, automation, and routine controls covering manual memory
  facts, archived note/file restore, file creation/editing, schedule editing,
  one-shot routine runs, and resumable account-needing runs.
- Scoped `@shiba/selfhost` npm installer and release source artifacts: exact
  version download, SHA-256 verification, safe extraction, resumable non-secret
  install state, pinned dependency install, bootstrap delegation, D1 migration
  completion, and `/internal/health` verification. The unscoped npm `shiba`
  package is unrelated and remains unsupported.
- `apps/installer`: a browser-driven installer Worker vertical slice with OAuth/PKCE,
  encrypted session token storage, digest-pinned artifact validation, lock-first
  upload/Access/publish/wake orchestration, resume, sanitized logs, and explicit
  fail-closed capability boundaries. It is documented as experimental because the
  full backend artifact/capability producer is not yet available.
- `SETUP_PROMPT.md` with copy-paste install prompts for agentic coding tools.
- Tagged releases: `scripts/release.mjs`, the `release.yml` one-button workflow,
  stable vs edge channels, source-release artifact publication, scoped npm
  dist-tags, and this changelog. See `docs/RELEASES.md`.

### Security
- SDK error redaction now covers compact device access JWTs and `shdr_`
  device refresh tokens in addition to existing API-key and bearer redaction.

### Fixed
- Personal-execution grants no longer always answer 409 "public repository unavailable". The public-repository check, Slack approval and command callbacks, Slack file upload, Slack coworker private status, video polling and optional telemetry delivery no longer fail on workerd's unsupported `redirect: "error"` fetch mode; they use the same never-follow-redirects wrapper as external MCP, and a redirect is still refused without a second request.
- External MCP servers connect again on the Worker runtime. Discovery and tool calls no longer fail on workerd's unsupported `redirect: "error"` fetch mode (the same fix covers the Gmail API and revoke calls, the GitHub connection test, the personal-execution public-repository check and MCP OAuth exchanges, which now reject redirects explicitly), the MCP client validates schemas without runtime code generation, and tool schemas that declare a standard `$schema` dialect (`http://` or `https://`) are accepted. A server-supplied `pattern` in an output schema is no longer executed, so a catastrophic regex cannot stall the Worker. Neither retrying discovery nor enabling a tool brings a disconnected server back, and the page explains discovery errors instead of showing raw codes.
- ChatGPT sign-in names the missing `MODEL_CREDENTIAL_KEY` instead of a generic "ChatGPT auth failed.", and a featured connector that cannot connect yet says the operator must finish setup.
- The dashboard no longer sends every stored-approval and Needs you read twice on
  load, refresh and workspace switch, halving the orchestrator reads behind each.
- Cloud sandbox containers now default to `standard-3` so the current multi-harness image can unpack within the instance disk with documented runtime headroom.

### Changed
- Self-hosted Alchemy bootstrap now applies the append-only D1 migration history
  with the same deployment credential; wrangler rollback installs use the new
  account-local migration helper rather than the checked-in upstream database id.

## [0.1.0] - 2026-11-29

Baseline source release. Shiba was developed in the open before adopting tagged
releases; `v0.1.0` marks the first tagged commit rather than a first feature.

### Added
- Approval-gated AI employees on Cloudflare Workers: queue a task, approve the
  delegation, run in a sandboxed container, and separately approve publication.
- Dashboard, Slack, Teams, Discord, Telegram, email, and MCP surfaces; harnesses
  for opencode, Claude Code, Codex, and ACP agents.
- Self-hosted deploy via `pnpm run bootstrap` (Alchemy) with Wrangler rollback.
