-- Company brain: accept facts from trusted sources automatically.
-- A workspace owner or admin trusts a source; new facts from it that match one record are
-- accepted through the normal accept path, without review. Only a workspace file or note, or a
-- shared synced room, can be trusted (never a personal file or note, a DM or a private channel),
-- and only by someone who can read it. Trust changes no access: a fact keeps its source's access.
-- Removing a row stops future auto-accepts; it does not change facts already accepted.
-- An auto-accepted fact is marked by its confirmed_by: 'auto:' then added_by of the trust row.
CREATE TABLE IF NOT EXISTS brain_trusted_sources (
  workspace_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('file','note','room')),
  source_id TEXT NOT NULL,
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, source_kind, source_id)
);

-- The corrections log gets the undo_auto_accept action. SQLite cannot change a CHECK in place, so
-- the table is rebuilt with every row kept, as 0115 did for verify_claim.
CREATE TABLE brain_corrections_trusted_migration (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('accept_claim','dismiss_claim','merge','resolve_claim','edit_claim','add_alias','state_fact','verify_claim','undo_auto_accept')),
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO brain_corrections_trusted_migration (id, workspace_id, actor_user_id, action, payload_json, created_at)
SELECT id, workspace_id, actor_user_id, action, payload_json, created_at FROM brain_corrections;
DROP TABLE brain_corrections;
ALTER TABLE brain_corrections_trusted_migration RENAME TO brain_corrections;
CREATE INDEX IF NOT EXISTS brain_corrections_workspace
  ON brain_corrections(workspace_id, created_at);
