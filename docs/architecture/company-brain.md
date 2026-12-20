# Company brain

The company brain keeps one record per person, project, customer and team, built from dated facts ("claims") in workspace sources. Employees read it before they act, so they work with the same context as a teammate. It is off unless `SHIBA_COMPANY_BRAIN=1`.

Code lives in `apps/backend/src/brain/`. Wire contracts live in `packages/shared/src/brain.ts`. Tables come from `apps/backend/migrations/0104_company_brain.sql`. The dashboard view is `apps/frontend/src/components/BrainView.tsx` (Memory → Company brain, `/knowledge/brain/`).

## Flow

1. **Sources.** Workspace files and notes trigger extraction at the end of `runIngestionJob`, after their chunks commit. Synced Slack and Teams rooms are read by the `brain.rooms` scheduled job (`brain-rooms.ts`) from a per-room cursor, once the room's backfill is done (link state `syncing`). Each window stops at the extraction budget. A meeting summary enters when its owner keeps it (`POST /api/brain/meetings/:id/keep`), which saves it as a note.
2. **Extraction** (`brain-ingest.ts`, `brain-extract.ts`). One `brain-extract` message per source version on the shared `shiba-ingest` queue. The job redacts secrets, asks the deployment's Workers AI model for JSON claims, and keeps only claims with an allowed predicate and entity kind.
3. **Matching** (`brain-entities.ts`, `brain-match.ts`). Exact alias first, then the normalized name, then first-name candidates. Two close candidates leave the claim `unresolved` for a person. Nothing merges silently.
4. **Review.** Extracted claims are `pending`. A person accepts, dismisses, picks the record, or edits them (`POST /api/brain/corrections`). A dismissed claim's fingerprint keeps it from coming back. Facts a person states (dashboard form, or the chat tool `brain_remember` after the person approves it) are confirmed at once.
5. **Freshness** (`brain-freshness.ts`, pure). Every change to a single-value group (accept, dismiss, merge, edit) ends in `reconcileBrainGroup`. A newer single value (role, team, reports_to, status, deadline) makes the older one `history` with `invalid_at`. Different values from two sources within 24 hours become `conflict`. Nothing is deleted.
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
- The brain consumer shares `shiba-ingest` with knowledge ingestion and provider sync. Each ignores messages it cannot parse.
- D1 sets the EU jurisdiction only at creation, and Vectorize has none. An EU deployment needs new databases and a decision on the vector store.
- Extraction runs on Workers AI (`ORCHESTRATOR_MODEL`). Running it on the workspace's own model key is not built yet.
