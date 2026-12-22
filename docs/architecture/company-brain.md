# Company brain

The company brain keeps one record per person, project, customer and team, built from dated facts ("claims") in workspace sources. Employees read it before they act, so they work with the same context as a teammate. It is off unless `SHIBA_COMPANY_BRAIN=1`.

Code lives in `apps/backend/src/brain/`. Wire contracts live in `packages/shared/src/brain.ts`. Tables come from `apps/backend/migrations/0107_company_brain.sql`. The dashboard view is `apps/frontend/src/components/BrainView.tsx` (Memory → Company brain, `/knowledge/brain/`).

## Flow

1. **Sources.** Workspace files and notes trigger extraction at the end of `runIngestionJob`, after their chunks commit. Synced Slack and Teams rooms are read by the `brain.rooms` scheduled job (`brain-rooms.ts`), once the room's backfill is done (link state `syncing`). Each visit reads messages by id: it looks back one day from the newest message read and skips the ids in `brain_room_reads`, so a late Slack retry with an older time is still read. Each window stops at the extraction budget. A single message longer than the budget goes alone and is read in parts. A meeting summary enters when its owner keeps it (`POST /api/brain/meetings/:id/keep`), which saves it as a note.
2. **Extraction** (`brain-ingest.ts`, `brain-extract.ts`). One `brain-extract` message per source version on the shared `shiba-ingest` queue. The job redacts secrets, asks the deployment's Workers AI model for JSON claims, and keeps only claims with an allowed predicate and entity kind.
3. **Matching** (`brain-entities.ts`, `brain-match.ts`). Exact alias first, then the normalized name, then first-name candidates. Two close candidates leave the claim `unresolved` for a person. Nothing merges silently.
4. **Review.** Extracted claims are `pending`. A person accepts, dismisses, picks the record, or edits them (`POST /api/brain/corrections`). A dismissed claim's fingerprint keeps it from coming back. Facts a person states (dashboard form, or the chat tool `brain_remember` after the person approves it) are confirmed at once.
5. **Freshness** (`brain-freshness.ts`, pure). Every change to a single-value group (accept, dismiss, merge, edit) ends in a recompute of the whole group (`settleBrainGroup` in `brain-confirm.ts`). It writes all statuses, and the confirmation when there is one, in one batch under the group's lock token (`brain_group_locks`). A recompute that raced another reads again. A newer single value (role, team, reports_to, status, deadline) makes the older one `history` with `invalid_at`. Different values from two sources within 24 hours become `conflict`. Nothing is deleted.
6. **Search** (`brain-read.ts`). D1 FTS5 plus Vectorize, merged by reciprocal rank fusion. Vectors are keyed by the claim text hash (`bvec_<hash>`), written after the claim, and reused when the text is unchanged.
7. **Reads.** `brain_lookup`, `brain_search`, `brain_related` and `brain_same_entity` for chat employees and `/mcp` (scope `knowledge:read`). Each employee prompt starts with a company card and record index (`brainCompanyCardBlock`), and a Slack-thread turn adds the room's records (`brainThreadContextBlock`). Each record has a readable page (`GET /api/brain/entities/:id/page`).

## Rules

- A claim is data. It never enters a system prompt as text, never grants approval, and never names a tool. The prompt blocks carry only record names and ids.
- Access for a claim is its source's access, checked on every read: `canAccessKnowledgeResource` for files and notes (current, unarchived version only), `canReadCollaborationRoom` for rooms, and author or workspace membership for stated facts.
- The company card lists only records with live facts from sources every member can read: workspace-scope files and notes, and facts shared with the workspace.
- Extraction never changes a confirmed claim. A new source version retires only unconfirmed claims.
- MCP clients get no write tool.

## Notes for AI

- `stated_at` is when the source said it; `created_at` is when Shiba stored it. Freshness compares `stated_at`.
- Freshness is decided per audience (`reconcileByAudience`). A claim's audience is `workspace` (every member can read its source), `room:<id>` or `person:<user>`. A claim is only compared with claims whose audience covers its own, so a private fact never moves a workspace fact into history or conflict. Readers who see several audiences get one view from `BrainReader.readerView`, which writes nothing. That view also hides the short window between a merge and its recompute.
- A merge needs the actor to read every fact on the record being merged away; otherwise it is 403.
- Aliases the model proposes wait in `brain_claim_aliases` and join `brain_aliases` in the batch that accepts their claim. A dismissed claim's aliases never apply. Names and aliases a person gives (resolve_claim, stated facts) apply at once.
- A dismissal is stored per source in `brain_dismissals` and blocks only that source. `brain_dismissed` (workspace-wide) is no longer used.
- A dismissal changes only a claim that is still pending, unresolved or in conflict. If someone accepted it meanwhile, the route answers 409 and nothing changes. Dismissing a side of a conflict removes the aliases it brought, unless another accepted claim on the record proposed the same one.
- Name evidence (`BrainStore.nameClaims`) comes from accepted facts only, one row per name and source, so many hidden facts cannot push a readable name out. Review pages also use facts waiting for review. A name a person gave (`brain_aliases.added_by`, from add_alias or resolve_claim) counts for everyone who can see the record. A lookup also finds a record by the subject its accepted facts use (`entitiesBySubject`), so the name a reader is shown always finds the record.
- `brain_aliases.claim_id` names the accepted claim an alias came from. A reader finds a record by an email or handle only when they can read that claim. Aliases with no claim (taught names, chat identities) always count.
- Extraction also matches a subject on an alias still waiting for review, when exactly one record waits on it. This only matches; nothing is bound until a person accepts.
- An edit carries the value the person edited (`expectedValue` from the page, else the value the route read). The edit, the group changes and the confirmation land only while the claim still has that value, so two edits at once never overwrite each other: the later one gets 409. An edit is a correction in place, not a newer fact; the corrections log keeps `previousValue`.
- `readerView`: when a group holds a fact the reader cannot see (a source made private or archived after acceptance, or a fact retired before audiences existed), readable history facts in that group take part again, so the reader gets the answer their own sources give.
- Chat in a team session uses the team workspace's brain for the card, the switch and the tools (`sessionWorkspaceOrgId` in the orchestrator). Other chat tools still use the composer's org.
- Open: a file or note saved while the switch was off is not learned when it turns on, but room history is. A room job queued just before the switch goes off is dropped. Decide whether turning the brain on should read existing files.
- Open: freshness is stored per the audience a claim had when accepted. A source whose scope changes later is corrected at read time (`readerView`), not in storage.
- `/api/brain/*` is a dashboard surface: a request with an API credential gets 403. The credential picks its own workspace while the actor comes from the dashboard session, so the two could disagree. Do not add bearer access without one decision for actor, workspace and write scope.
- A record's stored name and aliases can come from a source the viewer cannot read. `BrainReader` shows a name only when a readable claim uses it (`nameEvidence`): the subject of a claim about the record, or a link value that contains it. Otherwise it shows the newest readable subject. A name lookup matches only such names. The company card and the room block take each name from the claim that qualified the record.
- The brain consumer shares `shiba-ingest` with knowledge ingestion and provider sync. Each ignores messages it cannot parse.
- D1 sets the EU jurisdiction only at creation, and Vectorize has none. An EU deployment needs new databases and a decision on the vector store.
- Group writes: never update a claim's status outside `commitGroup`. A status write that skips the lock token can leave two current values. Dismiss and merge bump the tokens of the groups they touch, and an edit lands only in the batch that confirms it. A dismissal reads the claim's record inside its batch, so a merge that moved the claim still bumps the new group, and the route recomputes both records.
- A claim inserted for a record that a merge has retired moves to the survivor in the same batch (`insertClaim`).
- A source that later states a different value retires its own older value before any conflict is computed.
- Merges carry their own `merge_token`. Later statements of the merge batch run only under it, so a repeated merge moves nothing.
- Vector cleanup deletes remote vectors first and markers after, so a failed delete is retried. It re-embeds every text that is live after its delete, with `force`, because a marker can land after the delete.
- Room text is redacted as a whole before it is split into parts.
- Room reads miss a message that arrives more than one day after its own time (`BRAIN_ROOM_LATE_MS`). A job reads every part of one long message, so a very long message costs one model call per part.
- Extraction runs on Workers AI (`ORCHESTRATOR_MODEL`). Running it on the workspace's own model key is not built yet.
