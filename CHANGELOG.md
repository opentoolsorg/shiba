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
- AI employees answer in a team's group chats. Mention one, and it answers in the thread for everyone. A follow-up in that thread needs no mention. At most three employees answer one message. The company's AI key pays, and each answer counts toward the daily limit. In a group chat, an employee has no connected apps and no private notes. Coding work still needs **Request employee work** and an approval.
- A link can name only a team workspace, such as `/home/?workspace=<id>`. It opens the page in its path in that workspace. A link that cannot open says why: the address is wrong, or you are not a member.
- **Home** lists the AI employees and says where each one works in Slack. People who manage an employee also see a problem with its connection, and **Check Slack**. Employee cards have a Slack badge. **Employees → Slack** lists recent conversations in public channels and opens each one. Only people who manage the employee see them. Direct messages and private channels are never shown. Migration `0117_slack_employee_channels.sql`.
- **Employees → Slack** gives an AI employee its own Slack app, with its own name, picture and @mention. People mention it in a channel or send it a direct message, and it answers in Slack without an approval card for each question. Shiba prepares the app, and a Slack admin creates it and pastes two keys. The keys are stored encrypted. The company's own AI key pays, and each answer counts toward its daily limit. The employee can use a person's connected apps from Slack only after that person allows it. It does not answer guests, or channels shared with another company. Migration `0113_slack_employee_connections.sql`.
- The shared Slack app can answer one channel as one AI employee, under that employee's name and picture. This is for the workspace that runs Shiba.
- A person without an invitation can ask for access. **Ask for access** on the sign-in page takes a work email, a company name, an optional name and an optional note, and `/app/?access=request` opens it directly. The first account of the deployment sees the requests on its personal **Home**. **Invite** makes a workspace for the company and emails its first owner a link that works for 24 hours. When no email can go out, Home gives the link to copy. Sign-up stays by invitation only. Needs migration 0112.
- A team workspace opens on **Home**, the first item of the menu. While the workspace is new, Home lists five first steps for an owner, from the AI key to inviting the team, and only the next one is open. Members see where to begin. A step is done only when its record exists.
- `COMMERCIAL_LICENSE.md` describes a paid license as a second option beside AGPL-3.0-only. Shiba stays open source, and use under the AGPL stays free at any company size. `NOTICE.md` lists the notices for code from other projects, and `CONTRIBUTING.md` has new terms for contributions.
- The website has a Connectors page at `/connectors/` with search, filters and a page for each app. Each app shows its real state: built in, short setup, or ask for it. A form opens an app request on GitHub.
- The website has a page for each of 13 jobs at `/use-cases/`. Each page shows what you give, what you get, what Shiba asks before, and what it cannot do yet. All of them are early access.
- The website has a Company brain page at `/company-brain/`, under Product. It shows how a fact goes from a source to a record, and lists what the feature cannot do yet. It is marked early access.
- The home page shows team rooms: two people and Shiba work on one job, on two screens.
- The API reference has a summary, a description and examples for all 82 operations. The words live in `apps/backend/src/v1/openapi-words.json`, and `pnpm openapi:generate` adds them.
- Docs have a home page at `/docs/`, with the first steps, guides, connections, self-hosting and API reference in one place.
- The Prices page opens at `/pricing/`. It shows the planned prices, which are not on sale yet. Before, the address sent you to the costs guide.
- **Home** asks an owner or admin what kind of business a team workspace is for: agency, online shop, consultant or coach, local business, software company, or something else. The answer gives three first jobs and two or three AI employees for that business. With a website address, Shiba reads that one page and drafts a text about the company and how it writes. A person corrects the text and chooses the employees before anything is saved. The text goes to **Settings → General**, so every AI employee and ready-made job reads it. Words that are already in Settings stay. Seven new employee templates come with it, such as **Client Report Writer**, **Product Copywriter** and **Review Reply Writer**. A new employee gets no app and no tool. This needs database step `0118_workspace_business.sql`. Without it, **Home** works as before and does not ask.
- **Employees → Jobs → Meeting prep** writes one page to read before a call. Give the invite, and add notes, an earlier **Call follow-up**, the company name or its website. Get the purpose, what is still open, three questions, the people, the history and a few facts about the company. An open point or a past event shows the line that it came from only when your texts really contain that line. A name that is not in your texts or on the website is left out, and a company fact always shows its page. The search service gets the company name and the name of the website, and never the name of a person in the invite. Shiba keeps the brief, the lines that it quotes and the first line of the invite, but not the full texts. **Call follow-up** now shows the complete sentence behind each promise, so a "not" before the quote stays visible.
- **Employees → Jobs → SEO** writes a content brief for one web page. Give a page address and a search phrase, and get the question behind the phrase, a title, a description, an outline, what a reader still misses, and links to other pages of the same site. Code checks the page itself, such as its title, its main heading and whether search engines may show it. A link or a source is shown only when the search returned that page, and each line with a number that no source has is listed to check. A new page needs only the phrase. The same tab reads a Google Search Console export and lists the pages that lost clicks, without AI. Shiba reads only the address that the person gives, over https, and refuses private addresses at each redirect. The brief uses the deployment's web search (`WEB_SEARCH_API_KEY`), and works from the page alone without it. Shiba changes nothing on the site and promises no rank. Adds the `parse5` package.
- **Employees → Jobs → Ads** compares the last 7, 14 or 30 days in an ad export with the days before, for the account and for each campaign. It reads Google Ads, Meta, LinkedIn and Microsoft column names. The database does the maths, and the summary is shown only when each number in it is in the report. It says what changed and not why. The same page tidies the tracking tags on campaign links in the browser. Shiba does not connect to the ad account or change it.
- **Employees → Jobs → Content** turns a brief into a social post, an article or a newsletter. Earlier pieces show the voice, and the workspace instructions, response style and brand voice apply. The draft lists each line with a number, a link or a quote that is not in the brief, so the person can check it. A person can edit it, copy it or save it as a private note. Shiba does not post it.
- **Employees → Jobs → Ask a file** answers a question about a CSV export of up to 10 MB. The model writes one read-only query and a private SQLite copy of the file does the maths. The answer shows the result, the rows it used, the query and what in the file can change the number (copied rows, empty dates, values that are not numbers). A sentence is shown only when each number in it is in the result, and two currencies are never added. File access is checked at each question, the AI provider does not get the full file, and the copy is deleted 30 days after its last use or when the file is deleted. Adds the `DataTable` Durable Object and the `papaparse` package.
- **Employees → Jobs** has ready-made work that starts from what a person already has. The first job is **Call follow-up**: paste a call transcript (or open a text file) and get a recap, the decisions, each promise with its owner and date, and an email to edit and copy. A promise or a decision shows the line it came from only when the call really contains that line; otherwise the screen asks the person to check it. Drafts are private to their creator, the transcript is not stored, and Shiba sends nothing. A team workspace uses its own saved AI key and the personal workspace uses Workers AI. A workspace can start 100 jobs in 24 hours. Migration `0109_agent_jobs.sql`.
- **Apps** connects most Composio apps in one click. Shiba creates the app's auth config in Composio on the first connect, uses your own OAuth app first when there is one, and supports apps that need an API key: the person types it on Composio's page, never in Shiba. The page has search, provider categories and one clear action per app. An app whose auth config is disabled in Composio stays off.
- Team members can browse the app list and ask for an app. Teammates add their vote, owners and admins see open requests on the Apps page and on Home, and they connect the app, mark it as added or answer with a short note. Connecting the app closes the request. A request never connects an account or gives an employee access. Needs migration 0110.
- Members of a team workspace can chat privately with an AI employee. **Chat** opens the employee page, with the chat in the middle, and **New chat** in the menu at its top makes a shared one. The company's own AI key pays, and every reply counts toward the daily limit. API keys, routines and coding runs stay closed for teams.
- An employee's request for approval now shows in its chat, in personal and team workspaces. After you approve, send "Go on" and the exact request runs once. Before, the next message asked for a new approval. The chat also opens at the newest message.
- Team workspaces can connect their own AI provider key (Anthropic, OpenAI, Google Gemini, OpenRouter or xAI) in **Settings → AI and spending**. Owners and admins choose the models and a daily reply limit, and can test or remove the key. Members see the provider, model and today's count.
- Spend breakdown: `GET /api/usage/breakdown?days=7|30|90` and a card on Analytics and Settings → Usage show spend by person, employee, thread, automation and model. Amounts come from the prepaid credit ledger when credits are on, or from your own retained runs when they are off. In a team workspace, owners and admins see everyone's spend and members only their own. Settings → Usage now shows a team's breakdown instead of an unavailable state. Each new ledger debit is labelled in a side table; the ledger's amounts and balance are unchanged. Needs migration 0096.
- Spend alerts behind `SHIBA_USAGE_ALERTS=1` (off by default): owners and admins hear once when prepaid credits pass 70% and 90% used, and a person hears the same for their monthly spending limit. Each alert gives an estimated run-out date from the last seven days' spend and arrives in the dashboard notifications and on registered Web Push, Slack or email endpoints.
- Custom APIs: a workspace owner or admin can register any REST API (base URL, bearer, header or query API key, basic auth or HMAC-signed body, and operations typed in or read from an OpenAPI 3 JSON document) under `/api/custom-apis`. Each operation becomes an employee tool at Ask by default; GET operations may be set to Auto, and every other call waits for the requesting person to approve the exact request before it is sent once. The credential is stored encrypted and added by the Worker, requests stay on the registered public `https://` host with no redirects, a 10-second timeout and a 64 KB response cap, and an admin can test a GET after reviewing the exact request. Off unless `SHIBA_CUSTOM_API=1`; needs migration 0097.
- Chat commands work the same in Slack, Discord, Teams, Telegram and the dashboard chat: send `!stop`, `!fast`, `!deep`, `!mute`, `!unmute` or `!help` as the whole message, or the bare word after `/shiba` (Telegram, Discord) or `shiba` (Teams). `!stop` cancels the thread's queued or running work and is limited to the channel's approver list. `!fast` and `!deep` set low or high reasoning effort for the next task in that thread only, shown on its approval card. `!mute` stops Slack from answering unmentioned replies in the thread, and a :checkered_flag: reaction does the same. Commands never create an approval or a run. Channel commands are off unless `SHIBA_CHAT_COMMANDS=1`; needs migration 0098, and the Slack reaction needs the `reaction_added` event and `reactions:read` scope.
- Routines can post their reports outside Shiba and employees can schedule follow-up reminders. A scheduled routine can deliver its finished report to up to five places: a Slack channel or DM the owner belongs to, a Teams conversation Shiba already replies in, or the owner's or a workspace member's email. Targets are checked against the owner's access when saved through `PUT /api/automations/:id/delivery` and again before each send, each report is posted once per run, Slack channels shared outside the workspace are skipped, and every attempt is kept as a receipt on the routine. Every occurrence still needs approval, the report is sent only after the approved run completes, and test runs never post externally. Employees get `schedule_reminder`, `list_reminders` and `cancel_reminder` to post a one-off message back into the same conversation (one minute to one year ahead, at most 15 scheduled per conversation, optionally only if nobody replied); reminders fire on the five-minute cron tick through the conversation's normal reply path and start no work. Tasks → Routines gains New report routine, delivery editing and Upcoming reminders with cancel (`GET /api/reminders`, `DELETE /api/reminders/:id`). Both are off by default behind `SHIBA_ROUTINE_DELIVERY` and `SHIBA_CONVERSATION_REMINDERS`.
- Chat can create Office files. The composer's **Create** menu adds **Spreadsheet** (`.xlsx` with several sheets, typed cells, real formulas, column widths and formats, a styled frozen header), **Slides** (a 16:9 `.pptx` deck from title, bullet, image, table and chart slides), **Document** (a `.docx` with headings, paragraphs, lists, tables, images and charts) and **Chart** (a bar, line or pie chart saved as SVG). Charts inside decks and Word documents are native, editable Office charts, and generated pages can place charts with `{{chart:id}}`. Files are built in the Worker with no external service, saved as private files up to 5 MB, and listed in Outputs under Documents with `documentKind` `spreadsheet`, `presentation`, `document` or `chart`. Formulas that reach outside the workbook (external links, DDE, `WEBSERVICE`, `HYPERLINK` and similar) are refused, and images must be PNG or JPEG files the user can already open.
- Microsoft Teams can receive approved run outputs when `SHIBA_TEAMS_FILE_UPLOAD=1`: a one-to-one chat gets a file consent card and the file is saved to the person's OneDrive only after they choose Allow, while channels and group chats get a card that opens the output in Shiba behind sign-in. With `SHIBA_TEAMS_GRAPH_HISTORY=1` the Teams adapter reads earlier messages through Microsoft Graph for group chats and teams-sync linked channels. Teams reactions stay unsupported because bots cannot add them. Both flags are off by default.
- Telegram accepts plain-message requests when `SHIBA_TELEGRAM_FREE_TEXT=1`: any message in a private chat with the bot, and in groups a reply to the bot or an `@bot` mention. Each request gets the same approval card as `/shiba`, which keeps working. Off by default.
- Employee `send_email` and `send_reply` can attach up to 10 Shiba files (10 MiB total) when `SHIBA_EMAIL_ATTACHMENTS=1`. The approval lists each file, and the mail is sent only if every file still matches the digest frozen at request time. Off by default.
- Workspace behaviour settings give every AI employee in a workspace the same standing guidance. Owners and admins set workspace instructions (up to 4,000 characters), a response style (Direct, Balanced or Friendly) and a brand kit (primary and accent colors, font name, a PNG, JPEG or WebP logo up to 64 KB, and a voice note) in **Settings → General**; members can read them. Employees receive the guidance in dashboard, employee API, routine, delegated and chat-channel replies, ranked below their own instructions and the current request and labelled so it never counts as approval or grants a tool. An employee profile can override the response style. Pages that employees generate use the brand colors, font and logo. Approved sandbox runs keep their frozen task and do not receive workspace instructions yet. `GET`/`PUT /api/workspace-behaviour` and `PUT`/`DELETE /api/workspace-behaviour/logo` use version checks and answer 409 on a stale write. Needs migration 0099.
- People can export their own saved memory as JSON or Markdown and wipe it after typing `wipe my memory`, from **Settings → General → Your memory** or `GET /api/memory/export` and `POST /api/memory/wipe`. Both act only on the signed-in person's memory and refuse API keys.
- Members can opt in to check-ins at times they choose in their own time zone (Settings → Notifications). A check-in lists approvals waiting on them, runs finished or needing a look since the last one, tasks waiting on them, automations scheduled later that day and, for owners and admins, low workspace credits. It is built from Shiba's own records without a model call, arrives in the notification inbox and through the member's existing push, Slack DM or email endpoints, is sent once per slot, and is skipped when there is nothing to report. Owners and admins can also get a weekly digest of runs completed, approvals decided, median time to approve and an estimated time saved, with the per-run assumption shown and editable. Off unless the deployment sets `SHIBA_CHECKINS=1`; needs migration 0100.
- **Apps → Advanced → Skill library** is a working skills marketplace. Browse built-in skill bundles (name, author, version, expected integrations, risk notes), read every instruction before installing, and install for a team workspace (owner or admin) or for yourself. Installed skills land in review and need an owner or admin to activate them; the install pins the bundle's checksum and answers 409 if it changed. Updates show a line diff and need activation again while the previous version stays active, and Remove disables the bundle's skills. You can upload a skill folder as a .zip or paste a SKILL.md (text only, size and file-count limits) through the same review path, and export any bundle as a zip. Operators can add a remote https catalog with `SHIBA_SKILLS_MARKETPLACE=1` and `SHIBA_SKILLS_CATALOG_URL` (off by default); private hosts and redirects are refused, responses are size-capped and bundles with a wrong sha256 are rejected. Needs migration 0101.
- When an employee in a Slack, Teams, Discord or Telegram thread needs an app the person has not connected, Shiba can answer in that thread with a Connect button. The link opens the dashboard's connect flow for that person only, works once and expires in 24 hours; finishing tells the thread and queues the paused request for approval again, so nothing runs on connect. Off by default behind `SHIBA_CONNECT_FROM_CHAT`. Needs migration 0102.
- App account owners can nickname an account and mark it the default for its app. An employee call can name the account it expects, and a call whose granted account has a different nickname is refused before anything is queued. One personal account per app per person is still the limit.
- Hosted pages: employees (with the new `publish_page` tool, Ask by default) and members (from **Files → Pages**) can save small static sites, dashboards and reports as versioned pages. Pages are private to workspace members; a public link needs a request and a workspace owner or admin approving the exact file list, and can be unpublished at any time. Page files are served with a `sandbox allow-scripts` content policy and token links, and only on `PAGES_HOST` when it is set. Off unless `SHIBA_HOSTED_PAGES=1`. Needs migration 0103.
- Employees can work with notes and the team workspace task board through reviewed tools. `notes_list` and `notes_read` return only notes the acting member can read, so another member's personal note stays hidden even in a shared room. `notes_write` replaces a note's markdown with the version it read at Ask level by default; a stale version returns the notes store's 409 `note_version_conflict` and writes nothing. `tasks_list`, `tasks_create`, `tasks_update` and `tasks_comment` act on a team workspace's board for an active member at Ask level, reusing the Work routes' membership, reviewer and version rules. Assigning a task to an employee records the owner only: it starts no run, sandbox, approval or notification, and task authority stays the acting human's. In a team workspace every notes and task call, personal notes included, requires a current membership, so a removed member is refused before anything is queued. The new `knowledge:write`, `tasks:read` and `tasks:write` scopes gate these tools, the shared orchestrator principal holds none of them, and the write handlers refuse any call that did not arrive through an approved employee dispatch.
- Settings has Workspace, Members, Connections, Billing, Usage and Integrations pages that read real state for the personal scope or the selected team: roles from the workspace record, app-connection state with grant counts, the credit ledger, reported run usage and connector readiness. They are read-only and add no permission, purchase or limit control. Usage has no team-workspace report, so a team shows an unavailable state, and a figure a run did not report reads "Not reported".
- People can edit or delete their own plain-text room messages. Edited messages show an "edited" marker, deleted ones stay as a visible tombstone, and messages mirrored in from Slack or Teams say they can only be changed in the source app. `PATCH` and `DELETE /api/collaboration/rooms/:roomId/messages/:messageId` answer 403 to anyone but the author and re-check room and workspace membership inside the write. Desktop shows inline Edit and Delete; mobile uses an overflow menu or a long press. Needs migration 0092.
- Employee profiles show reporting links and workspace ownership, and the roster groups people by department. A saved manager who is no longer visible is marked unavailable.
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
- An employee now asks before it opens a web address, because an address can carry data out. A person can set the tool to Auto. Always approve now also works for a tool that never had a stored level. App results and all webhook payloads, batched ones too, are marked as untrusted outside text.
- SDK error redaction now covers compact device access JWTs and `shdr_`
  device refresh tokens in addition to existing API-key and bearer redaction.

### Fixed
- Small faults on the dashboard. **Ask** shows at once on a new task of an AI employee, and the Tasks tab of an employee shows the full task names. An old link to an employee opens in the team that is open and never changes the workspace. **Account** starts from your saved name, not your email. An employee has the same face on every page. **Create employee** says what is missing. **Files** lists **Pages** only when the deployment has them.
- A task that a person gets from **Assign a task** in a chat is a normal task in **Work**. Its owner can change its status, comment on it and finish it. A message in the chat names the task and opens it. Work that was handed over in a chat before, and work for an AI employee, opens read-only in Work with **Open chat**. A rejected request is no longer under Done. A direct message shows the other person's name.
- A person who joined by invitation can use their whole team workspace. **Needs you**, search and the usage of the team answer instead of an error. Account, Notifications and Appearance open in the team. The choice "Personal workspace", the `+` to hire for a member, and the setup of MCP servers and custom APIs no longer show where they cannot work. Needs you never shows items of the person who runs the installation.
- Search and employee previews leave out a room whose linked Slack channel does not allow its audience, as the room list does.
- After you make the first account, the page says to check your email. After you open the email link, the sign-in page says that the address is confirmed, or that the link did not work.
- **Set up a team task** and the AI key form say what is still missing. **Files** no longer links to memory in a team that has no Company brain. An employee's chat suggests work from its own role.
- A person who joined by invitation sees what they can do before they type. A room shows **Assign a task** for people, and rooms and employee goals say who can request a run. Before, the form accepted the request, refused it, and left an open handoff in the room. The rule is the same: an invited account cannot start a run.
- The website's articles and docs match the app again. They say who can run tasks today, which answers need no approval, and what differs in a team workspace. **Jobs** has its own docs page. Three articles and five docs pages moved into others, and their old addresses redirect.
- **Home** and employee cards no longer show the name of a Slack channel that turned private. Shiba checks a name with Slack again after five minutes. Threads in private channels count only for people who manage the employee.
- A name in code, or in a package such as `@shiba/shared`, is not a mention.
- `/custom-agents/<id>/` opens the employee. Before, it was an empty page. In a team, the Employees panel no longer shows the personal Shiba session or a second Jobs and Employees link, and the page no longer asks for a primary employee, which changes nothing in a team.
- On a phone, **All conversations** works while a conversation loads or cannot load. A notification opens its message when the list covers the chat.
- A conversation counts as read only up to the messages on the screen. Before, a failed reload could hide a new message as read.
- When a group chat has no owner left, a workspace owner or admin in that chat sees the controls to invite and remove people.
- A screenshot taken while the desktop quick panel checks the account is kept. Before, a change of account lost it.
- In Slack, a file name such as `employee:finance.pdf` no longer chooses an AI employee.
- An invited person joins the workspace when they confirm their email address and sign in. Before, they had to find the invitation link and open it again.
- Shiba waits for the invitation email and says if it went out. Before, the page always said that no email was sent. The link in the email now also works for a person who is already signed in.
- A connected-app action that was sent but not confirmed, for example after a timeout, is now recorded as unknown instead of failed. The employee is told not to send it again and to check the app. A refused shared-account action, such as a rate limit, no longer blocks the account.
- Composio works on the Worker runtime. Every Composio request failed there with "Could not reach Composio.", because the Worker refuses the global `fetch` when it is called as a method of another object.
- A shared app account that ended in an unclear state after a disconnect or a failed first connect no longer blocks that app for ever. An owner or admin can disconnect it again; Shiba checks that no account remains before it allows a new sign-in. Switching back to Shiba during a shared sign-in no longer closes the sign-in window.
- Employee chat says why a reply failed: a refused AI key, an account without credit, a busy provider, a full chat or a cut answer. Text that arrived before an error, a cancel or a restart is saved. A second message while a reply runs is refused and stays in the composer. Long answers no longer lose their end.
- Employee chat says why a reply failed: a refused AI key, an account without credit, a busy provider, a full chat or a cut answer. Text that arrived before an error, a cancel or a restart is saved. A second message while a reply runs is refused and stays in the composer. Long answers no longer lose their end. A reply that is stuck for 14 minutes ends and frees the chat.
- Workspace owners who joined by invitation can use **Start trial**, **Choose plan** and the other billing actions for their own workspace.
- External MCP servers connect again on the Worker runtime. Discovery and tool calls no longer fail on workerd's unsupported `redirect: "error"` fetch mode (the same fix covers the Gmail API and revoke calls, the GitHub connection test, the personal-execution public-repository check and MCP OAuth exchanges, which now reject redirects explicitly), the MCP client validates schemas without runtime code generation, and tool schemas that declare a standard `$schema` dialect (`http://` or `https://`) are accepted. Remote tool calls skip the SDK's output-schema check, so a server-supplied `pattern` or a `structuredContent` mismatch can neither stall the Worker nor fail a call that already ran. Neither retrying discovery nor enabling a tool brings a disconnected server back or leaves an enabled tool row behind, and the page explains discovery errors instead of showing raw codes.
- ChatGPT sign-in names the missing `MODEL_CREDENTIAL_KEY` instead of a generic "ChatGPT auth failed.", and a featured connector that cannot connect yet says the operator must finish setup.
- The dashboard no longer sends every stored-approval and Needs you read twice on
  load, refresh and workspace switch, halving the orchestrator reads behind each.
- Cloud sandbox containers now default to `standard-3` so the current multi-harness image can unpack within the instance disk with documented runtime headroom.
- Slack approval and command callbacks, Slack file upload, Slack coworker private status, video polling and optional telemetry delivery no longer fail on workerd's unsupported `redirect: "error"` fetch mode. They use the same never-follow-redirects wrapper as external MCP, and a redirect is still refused without a second request.

### Changed
- **Skills** is one page: what a skill is, one switch (**For one task** or **For all work**), your saved skills, then the templates. **New skill** opens the form. The steps **Mark reviewed** and **Activate reviewed version** are the same as before.
- The chat with an AI employee shows its status only while the employee works, and a counter only near a limit. The add button that never worked is gone.
- **Chats** has one title and one **New chat** button. In a team it starts a chat with an AI employee, a direct message to a person, or a group chat.
- **Work** is one list of tasks with one title. The side panel is gone: **All**, **Assigned to me** and **Needs you** are filters above the tasks, and List, Board, Timeline and Organization are one switch. A task that you give to an AI employee says that the employee does not start it by itself, and **Ask** opens the chat with the task in the message box. Such a task does not count as "Working". The history of a task shows names, not ids. **New task** in a team opens Work with the cursor in the task box.
- On a phone, a bar at the bottom opens Home (teams only), Needs you with its count, Chats and Work. **More** opens the same short menu as on a computer, with each AI employee once, in place of a list of about 30 pages. In the personal workspace, a button at the top of Chats opens your list of chats.
- The dashboard uses one name for each thing: **Apps**, **Needs you**, **Work**, **New chat**, and **What it may do** in place of **Tool policy**. The docs use the same names. An empty Chats, Files, Skills or Apps page says what it is for and has one button.
- A group chat's work request has no **Task ID** field. The first line of the task is its name.
- **Needs you** is one page with one name, for a person and for a team. It lists approvals, questions and problems, newest first, and you approve or answer on the card. The number in the menu counts the same list. **Approvals** and **Inbox** are gone from the menu, and their old links open this page.
- Hiring an employee starts with one question, "What takes your time every week?", then a name. The answer suggests a role that you can change, and it goes into the employee's instructions. The chat opens next. The full form is under **More options**. In a team, a member sees who can hire. The **+** in the menu opens this form from every page.
- **Employees** has one list of employees by department, the chat with the employee you pick in the middle, and **Result**, **Tasks** and **Setup** at the right. Setup has one row each for instructions, apps, Slack, access and department, and you can change the department there. Slug, harness, sandbox and repository are under **Advanced**. Each active employee shows once, and archived employees are in the **Archived** tab. On a phone the list is first and a tap opens the chat. Old addresses work.
- **Settings** has seven links: General, Members, AI and spending, Slack and Teams, Account, Notifications and Appearance. The other pages are behind **Advanced**, which is off at first and stays as you left it in that browser. A team sees only the pages that work for a team, and can now open Slack and Teams, Groups, Sharing and Archived. An owner or admin can rename the workspace in General. Notification choices now save for the workspace you are in. Old settings links still work.
- **Apps** is one page with one list: your connected apps, then apps to add. An app shows Connected, or one Connect button. An app that cannot connect has no button and says what is missing. Accounts and access, chat channels, MCP servers, custom APIs, saved logins, packages, Mailbox and Spaces are behind **Advanced** at the end of the page. The Marketplace page is part of Apps, and old links still work.
- **Home** is one calm column: what needs you with its buttons, the next setup step, one box for "What do you need done?", four ready-made jobs, and one short row for each AI employee. The box opens the employee's chat with your text in it, and you press Send there. The number boxes, the work queue, recent activity and the workspace shortcuts are gone from Home. **Hire** on Home opens the hire form.
- The dashboard opens faster. The sign-in page no longer waits for the dashboard code, and each large page loads its own code. The code for the page you open starts to load at once, and the most used pages load while the browser is idle. The first page also starts without the code for menus, dialogs and side panels.
- Pages wait for fewer database reads. The session check, the setup status, first-run progress, the notification settings, the team page, the team's work, the room list and the employee list send their reads together. So do a team's first steps, its app requests and the overview of its employees' channels. A team's dashboard gains the most. Migration `0119_request_path_indexes.sql` adds five indexes. Apply it by hand; Shiba works without it.
- The dashboard sends its first requests together with the session check, so fewer of them wait for each other. A browser that was signed in opens its last workspace about one round trip sooner. The setup guide no longer opens for a moment and closes again.
- The setup status keeps a passed check of the model gateway or GitHub for up to one minute. A failed check runs again each time.
- Task history, **Live session**, **Remote access**, **Routines** and the Slack and Teams sync settings stop asking the server while their browser tab is hidden. They refresh when you return.
- The dashboard asks the server for less while it is open. A closed browser panel in a quiet chat is checked about every 10 seconds. A tab without the Chrome extension no longer takes browser commands that wait for another tab.
- The dashboard has one menu made of words in place of the icon rail and the second menu beside it. It holds Home (teams only), Needs you, Chats, Work and Apps, then the AI employees with their newest work, then More with Files, Skills, Memory and Automations, then Settings. The current area shows its pages under it. Extensions is now named **Apps**, and Memory is named **Company brain** in a team. A team does not see Company brain while the deployment has it off. The phone menu of a team no longer lists pages that do not open for a team.
- The website has new words. The home page now opens with "AI employees that ask before they act." Each feature and industry page opens with what you get. The home, pricing, use case, employee and waitlist pages speak to any company, and no longer name small teams.
- In a team workspace, the menus, side panels, search and shortcuts list only pages that open for a team. Automations, Tasks, Swarm, Activity, **What it may do**, Chief of staff, Outputs, Spaces, Mailbox and Analytics stay in the personal workspace. Their links still work. **Memory** opens the team's Company brain directly.
- The dashboard shows the Shiba crew, the same character as the website. An AI employee has the coat and headwear of its job, and a saved avatar keeps its coat and eyes. The avatar editors name what you see, such as **Red beret** or **Blue scarf**. The app icons, the desktop icons and the sign-in page show the orange Shiba.
- Messages and the message box in group chats show mentions as names, such as `@Ava`. Two equal names also show an email address or a part of the employee's ID. A person appears with the name from their account in place of the email address. An AI employee's answer shows its formatting.
- The website has a new tab icon, drawn from the Shiba character.
- The website shows the GitHub link and its star count in the header of every page. Before, they were in the footer. In a narrow desktop window the count goes first, then the link, which stays under **Resources** and in the footer list.
- The website has a phone design on every page. Cards become short rows, demo films fit the screen, and tables keep their first column in view. The menu opens as a panel on the right, and a Resources menu holds the docs, blog, research and API reference.
- Slack replies of a coding task for an AI employee show the employee's name and emoji, not "Shiba Lead" or "Shiba Fixer".
- Every docs page was checked against the code and rewritten in plain words. Many menu names, limits, defaults and setup steps were wrong and are now correct.
- The API reference has the look of the other docs pages, with readable names, groups by subject and a sample panel. Twelve operations have new permanent addresses, and the old ones redirect.
- The blog has covers drawn in code, a featured post, a contents list, related posts and a new share picture.
- The website has a new look: white pages, sky blue buttons, a crew of seven Shiba characters and short films that show one example job from start to end. A Pause motion button in the footer stops all movement, and your device's reduced-motion setting does the same.
- Every website and docs page now shares one header and one footer. The GitHub stars link moved from the header to the footer.
- A workspace member with no access rule can now chat with an employee, but not edit it. Before, every member could edit every employee. Owners, admins and saved rules keep their level. The member who creates an employee can manage it. To let everyone edit one, set **Everyone** to manage under **Setup → Who can use it** on its page.
- Self-hosted Alchemy bootstrap now applies the append-only D1 migration history
  with the same deployment credential; wrangler rollback installs use the new
  account-local migration helper rather than the checked-in upstream database id.

### Removed
- A team workspace has one setup list, on **Home**. The second checklist at the bottom of the menu is only in the personal workspace. The menu of a team no longer lists **Group chats** under **Chats**, because both open the same page.
- **Settings** shows no second way back beside the menu, and **General** shows no settings version. A quiet AI employee has no dot on its picture, and an app card without a button is no longer half empty.
- **New channel** is gone from search, and **Chats** shows the **Channels** tab only when a channel exists, because the dashboard cannot make one.
- **Customize rail** and the pins in the More menu are gone, because the menu shows every area. Saved rail orders are no longer read.
- **Pause motion** is gone from the website footer. The website stays still when the device asks for less motion, and a saved "off" from before has no effect.

## [0.1.0] - 2026-11-29

Baseline source release. Shiba was developed in the open before adopting tagged
releases; `v0.1.0` marks the first tagged commit rather than a first feature.

### Added
- Approval-gated AI employees on Cloudflare Workers: queue a task, approve the
  delegation, run in a sandboxed container, and separately approve publication.
- Dashboard, Slack, Teams, Discord, Telegram, email, and MCP surfaces; harnesses
  for opencode, Claude Code, Codex, and ACP agents.
- Self-hosted deploy via `pnpm run bootstrap` (Alchemy) with Wrangler rollback.
