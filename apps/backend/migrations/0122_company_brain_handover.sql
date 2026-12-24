-- The corrections log gets the end_ownership action: a person says an older owner no longer owns
-- a thing. SQLite cannot change a CHECK in place, so the table is rebuilt with every row kept, as
-- 0116 did for undo_auto_accept. The new table has no CHECK on the action, so the next action needs
-- no rebuild. `brainCorrectionSchema` checks each action before a row is written.
CREATE TABLE brain_corrections_handover_migration (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO brain_corrections_handover_migration (id, workspace_id, actor_user_id, action, payload_json, created_at)
SELECT id, workspace_id, actor_user_id, action, payload_json, created_at FROM brain_corrections;
DROP TABLE brain_corrections;
ALTER TABLE brain_corrections_handover_migration RENAME TO brain_corrections;
CREATE INDEX IF NOT EXISTS brain_corrections_workspace
  ON brain_corrections(workspace_id, created_at);

CREATE INDEX IF NOT EXISTS brain_corrections_ownership ON brain_corrections(workspace_id, action);
