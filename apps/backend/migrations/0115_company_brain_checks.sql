-- Company brain: "Still true?" checks on old facts.
-- When a person last confirmed a fact is still true. Accepting, editing or stating a fact sets
-- it; "Still true" sets only this. NULL means confirmed_at. A current fact whose last check is
-- older than its predicate's age (BRAIN_CHECK_AGE_MS) is shown as due for a check.
-- The due list reads through brain_claims_status (workspace_id, status), so no new index.
ALTER TABLE brain_claims ADD COLUMN verified_at INTEGER;

-- The corrections log gets the verify_claim action. SQLite cannot change a CHECK in place, so
-- the table is rebuilt with every row kept.
CREATE TABLE brain_corrections_verify_migration (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('accept_claim','dismiss_claim','merge','resolve_claim','edit_claim','add_alias','state_fact','verify_claim')),
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO brain_corrections_verify_migration (id, workspace_id, actor_user_id, action, payload_json, created_at)
SELECT id, workspace_id, actor_user_id, action, payload_json, created_at FROM brain_corrections;
DROP TABLE brain_corrections;
ALTER TABLE brain_corrections_verify_migration RENAME TO brain_corrections;
CREATE INDEX IF NOT EXISTS brain_corrections_workspace
  ON brain_corrections(workspace_id, created_at);
