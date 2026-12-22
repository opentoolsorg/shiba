# Channel acceptance matrix

Every chat lane (Slack, Discord, Teams, Telegram) must satisfy the same
security invariants, because a lane that violates one breaks the
approval-first model no matter how well its own tests pass. The matrix lives
in two test-only files:

- `apps/backend/test/helpers/channel-acceptance.ts` — the reusable harness:
  `runChannelAcceptanceSuite(name, makeRow)` registers the per-channel
  invariant tests, `runChannelAcceptanceMatrix(makeRows)` registers the
  cross-channel tests. Nothing in the Worker bundle imports it.
- `apps/backend/test/channel-acceptance.test.ts` — one row per lane. A new
  platform plugs in by adding one row; it may not skip an invariant by
  omitting parts of the row unless the platform genuinely lacks the surface
  (the row's `lane` fixture is the only optional part, and omitting it means
  the matrix proves nothing about that lane's replay handling).
- `apps/backend/test/telegram-production-dedupe.test.ts` — production Worker
  ingress proof that the Telegram route wires the durable Automations dedupe
  boundary and returns a retryable, redacted 503 when that boundary fails.
  Handler-level injection alone cannot catch a missing production wire.

## Invariants and where they are locked

| Invariant | What the matrix proves |
| --- | --- |
| Signature/auth | The lane's real transport accepts a correctly authenticated delivery, fails closed with 503 when its secrets are unset, refuses unauthenticated deliveries with 401 before parsing, and rejects a tampered body where the platform signs the bytes. Telegram (shared secret) and Teams (JWT bound to the serviceUrl) authenticate the delivery rather than the body; the row declares that with `bodyUnsigned`. |
| Dedupe | Parsing a delivery twice yields the same non-empty delivery id, message and action ids differ, conversation keys are namespaced `<channel>:` so lanes never share a dedupe or orchestrator namespace, and a replayed authenticated delivery through the real webhook handler triggers at most one unit of work, and dedupe-backend failure closes the lane to a retryable/no-queue outcome rather than dispatching an unproven duplicate. |
| No execution before approval | Intake (`queueChatRun`) only ever POSTs `/api/runs` — one call, no sandbox or execution endpoint — and queues nothing when the orchestrator cannot mint an approval. A replayed or expired decision resolves nothing. The publication executor refuses pending, rejected, executed, future-dated, or TTL-expired approvals. |
| Approver binding | Publication executes only for the channel's own allowlisted human (`SLACK_APPROVERS`, `TELEGRAM_APPROVERS`, `DISCORD_APPROVERS`, `TEAMS_APPROVERS`); a decider missing from the list, an `agent:`/`system:`/`automation:` prefix, or a decider allowlisted only on a different channel is refused before any GitHub traffic. |
| Result/postback shape | Approval card text carries the exact repo, frozen task, approval id, and the separate-publication notice within `CARD_TASK_LIMIT` bounds; the decision line names the decider and whether a run started; postbacks are capped per platform (Discord 2000, others 4000) and never post into web or unknown threads. |
| Publication pointer bounds | Decision pointers round-trip only as `{threadKey, approvalId}`; the publication proposal schema is strict with bounded digests, byte and file caps, an immutable `pr-publish:<runId>` approval id, and scope-checked owner/run/repo — the executor never widens it. |

## Relationship to the channel contract suite

`src/ports/channel/contract-suite.ts` (run by `test/channel-contract.test.ts`)
locks the transport/adapter behavior contract: parsing shapes, mentions,
capabilities, egress hosts. The acceptance matrix sits above it and locks the
*security* invariants across lanes, including the lane-level webhook handlers
and the publication executor. They overlap on signature verification
deliberately: the contract suite proves the mechanism, the matrix proves the
invariant holds for every lane at once.

Slack channel sync is intentionally distinct from coworker/agent execution. Because Slack permits one Events API URL per app, the verified `/api/slack/events` ingress stores sync deliveries in D1 beside coworker handling; `/api/slack/sync/events` remains available as a dedicated verified ingress. Raw HMAC verification and D1 event idempotency happen before processing, message identity is `(team, channel, ts)` rather than delivery id, and linked-room writes have no execution authority. Disconnect/revocation blocks later ingest and outbound writes while preserving already imported room history. Unlinking or moving a channel prevents queued writes and later edit/delete/reaction events from using stale mappings into the former room; relinking the same channel into the same room intentionally preserves update continuity. Reply-as-self echo suppression uses the durable outbound id or exact platform timestamp; same-text or same-author messages are not suppressed. Teams channel sync is likewise collaboration-only: Microsoft Graph webhook delivery is authenticated by subscription lookup plus per-link random clientState rather than a body signature, raw notifications are stored idempotently before processing, message identity is the Graph channel message id, lifecycle failure or a Graph missed-notification signal pauses or catches up a link for repair, basic notifications are hydrated server-side before ingestion, head-first live repair preserves historical cursors, and delegated reply-as-self echo suppression uses the exact returned Graph message id without duplicating the native message.

## What the matrix does not cover

- Slack lane ingress dedupe is covered at the events-handler level; Slack's
  coworker lane behavior stays in `test/slack-coworker*.test.ts`.
- Teams postback delivery goes through `postTeamsTaskReply` and its stored
  reply addresses; the matrix covers the shared postback caps for the
  adapter-based lanes and leaves Teams reply-address lifecycle to
  `test/teams.test.ts` and `test/teams-worker.integration.test.ts`.
  The Teams adapter repeats a post or edit that Microsoft refuses with 429, up
  to two times, and only when the wait is 8 seconds or less. One delivery
  waits 16 seconds at most in total. It repeats no
  other status, because those may already have posted.
- Orchestrator-internal approval resolution is locked by
  `test/phase1-core-loop.integration.test.ts` and `test/pr-publish-approval.test.ts`;
  the matrix proves the lanes and shared plumbing never bypass it.

Advanced sync adds opt-in Slack/Teams direct-message mirroring and mutation mirroring. DM history and live copies are per-member private rooms rather than workspace channels; room membership management cannot widen those mirrors, and duplicate provider deliveries are deduplicated per mirror. Attachments are copied server-side into bounded R2 storage and exposed only through authenticated same-origin Shiba downloads; provider URLs and bearer tokens are never browser/model inputs. Human-authored edits, deletes, reactions, and supported attachments become durable per-provider operation rows with deterministic idempotency keys and exact echo suppression. Queue messages are wake-up references only: D1 owns raw events, workspace leases serialize processing, live recovery is prioritized before history, and rate limits pause work with exact retry state. Health responses report volume, backlog, uncertain deliveries, paused/error reasons, and remediation without secrets.

## Personal room archiving

`POST /api/collaboration/rooms/:roomId/archive` records a per-member archive row and `DELETE` on the same path removes it. Archiving is only a personal list preference: the room, messages, tasks, memberships and provider mirrors are unchanged, and another member keeps seeing the room. `GET /api/collaboration/rooms?kind=...` hides rooms archived by the authenticated member; `includeArchived=1` returns them with `archivedAt` so the dashboard can show a separate Archived section and reverse the action. The write repeats active room and workspace membership, so a non-member receives the same 404 as an unknown room. This route adds no deletion, sharing, execution or approval authority.

Locked by `apps/backend/test/collab-channels-dms.test.ts`, `apps/frontend/src/components/CollaborationView.channels.test.tsx` and `apps/frontend/src/components/collab/RoomRail.test.tsx`.

## Unread counts

`unreadCount` in `GET /api/collaboration/rooms?kind=...` counts messages after the member's read mark that the member did not write. An employee's message counts for everyone, the person who runs that employee included. Writing a message does not move a read mark. `lastMessageSeq` in `GET /api/collaboration/rooms/:roomId` is the newest message that the answer covers. The dashboard moves the read mark only that far.

Locked by `apps/backend/test/read-cursors.test.ts`.

## Managing room members

A room owner adds and removes people and employees. When a room has no active owner left, a workspace owner or admin who is already in that room manages it. The rule applies to rooms and channels, private ones included, because that person can already read them. It never applies to a direct message. It gives no access to a room that the admin is not in, and it stops when an active owner exists. The writes repeat the rule, and `GET /api/collaboration/rooms/:roomId` returns the answer for the reader as `canManageMembers`. Slack thread links stay with the room owner.

Locked by `apps/backend/test/collaboration-team-scope.test.ts`.

## Editing and deleting room messages

An author can edit or delete their own plain-text room message with `PATCH` / `DELETE /api/collaboration/rooms/:roomId/messages/:messageId`. The route checks room membership, and the write itself repeats the author, active room membership, active workspace membership, message kind and mirrored-origin conditions, so a member removed mid-request cannot write. Another member gets 403 (`not-author`). An edit sets `edited_at` and bumps `version`; resending the same text changes nothing. A delete clears the body and attachment links, sets `deleted_at`, and keeps the row as a visible tombstone; repeating it succeeds and editing a tombstone returns 409.

A message mirrored in from Slack or Teams (a `sync_message_map` row with direction `inbound`, a legacy Slack source, or a synced id prefix) is refused with 403 `mirrored` and the dashboard says to change it in the source app. Messages authored here and mirrored out stay editable and queue the existing provider edit/delete operations. Provider-side deletes also set `deleted_at`, and provider edits never rewrite a tombstone. Edit stays on plain text. Delete stays with the author for anything they posted, including a message carrying attachments, so a person can always withdraw their own words and files; run results, handoffs and shared deliverables are refused for both, since removing them would change what a handoff or reviewer already relied on. An edit updates the search document, a bot's latest-activity preview and any mention notification snippet; a delete removes the first two and clears the third. Delivery records for mirrored-out messages, frozen handoff context and uploaded bytes are not rewritten by a delete. Migration 0092 also marks messages that earlier provider or author deletes had cleared in place as tombstones. Editing or deleting a message that a handoff froze as context stops that handoff from being dispatchable rather than carrying the old text forward. These routes add no execution, approval or sharing authority. Discord and Telegram do not mirror into rooms at this head; the guard is keyed to the provider-agnostic mapping so a future mirror is covered once it records an inbound mapping.

Locked by `apps/backend/test/collaboration-message-edit-delete.test.ts` and `apps/frontend/src/components/CollaborationView.message-edit.test.tsx`.

## Reactions and pins on room messages

`POST` / `DELETE /api/collaboration/reactions` and `/api/collaboration/pins` name a `roomId` and a `messageId`. The caller must be an active member of that room. Adding a reaction or a pin needs a message that is in that room and is not deleted; any other id returns 404. An emoji is at most 100 characters.

Both room reads return optional fields on each message: `reactions: [{ emoji, count, mine }]` and `pinned: true`. `mine` is about the reader, and no reader sees who else reacted. A message without them has neither field, and a tombstone shows none. One query reads them for the whole page, after the `room.read` check and before its recheck. A change sends the room the same content-free notice as an edit.

Locked by `apps/backend/test/collab-reactions-pins-saved.test.ts` and `apps/backend/test/collaboration-room-realtime.test.ts`.

## Reading earlier room messages

`GET /api/collaboration/rooms/:roomId` returns the newest 200 messages and `olderCursor`, which is `null` when those include the room's first message. `GET /api/collaboration/rooms/:roomId/messages?before=<cursor>&limit=<n>` returns the `n` messages (default 50, 1 to 100) immediately before the cursor, oldest first, and the next `olderCursor`. The cursor is an opaque position, `(created_at, message_id)`, so a page boundary inside one timestamp neither repeats nor skips a message. A malformed cursor or page size returns 400. The route runs the same `room.read` check as the room read, before and after the page is assembled, and the query repeats the active room and workspace membership conditions, so a caller outside the workspace, a workspace member outside a private room, or a member removed mid-read gets no messages. Edited messages and tombstones stay in their original place. A page carries its own attachments, and hides a run result whose handoff context is no longer current, like the room read.

A room opens at its newest message unless a linked message is being shown. The room view loads the next page when the reader scrolls up to the top of the conversation, pulls up while already at the top, or presses **Load earlier messages**. The message the reader was looking at stays in place. **Beginning of conversation** marks the first message once nothing older remains. Loaded pages stay through later room refreshes; the newest 200 messages always come from the latest room read.

Locked by `apps/backend/test/collaboration-message-paging.test.ts`, `apps/frontend/src/components/CollaborationView.older-messages.test.tsx` and `apps/frontend/src/components/collab/room-history.test.ts`.

## Shared-channel employee routing

Slack and Teams expose the same first multiplayer employee slice. In an addressed shared-channel message, `employees` (or `roster`) returns the active employee roster for the lane's configured workspace. A member can route work explicitly with `employee:<slug> <task>`; Teams resolves that roster from its bound `team:<workspaceId>`, while Slack uses the operator-selected `CHAT_EMPLOYEE_ORG_ID` roster. The selected employee profile contributes its immutable id/version, harness, default repository or artifact target, and instructions before the run approval is frozen. Approval cards name the employee and keep the exact frozen input approval-first; no employee-to-employee autonomous execution is enabled by this routing syntax.

When a Slack or Teams channel is linked to a collaboration room, output posted by the connected Shiba bot is mirrored into that room as agent activity so approval cards and result postbacks are visible in the dashboard with the same audience as the channel. Slack bot output is accepted only when the delivery's `bot_id` exactly matches the active connected installation; other bots remain excluded. Teams app output is accepted only for the configured app registration and adaptive-card text is converted to plain room text. This is synchronization of already channel-visible output, never execution authority. Slack's legacy single-workspace lane cannot infer a native workspace installation by itself, so managed multi-installation identity routing remains a follow-up rather than implied authority.

## Meeting transcript capture boundary


Manual transcript intake (`POST /api/meetings/transcripts`) accepts pasted text or an uploaded plain-text/WebVTT transcript and stores it in R2 before starting `MeetingSummaryWorkflow`. The workflow creates a reviewable draft artifact only. If the intake names a Slack, Teams, Discord, or Telegram destination, the workflow queues a `meeting_summary_post` approval binding the exact rendered text, destination, artifact digest, and deployment channel adapter; approval is the first point at which a channel post may execute.

Microsoft Graph change notifications do not carry transcript bytes, and the current Teams channel adapter has no transcript-fetch or join capability. Automatic Teams capture therefore still requires a separately approved app registration, subscription setup, transcript fetch, and dedupe design. Treating a Teams webhook as transcript content or as an execution trigger is out of contract.
