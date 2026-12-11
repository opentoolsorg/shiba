-- The last manager-triggered live check of a workspace-shared app account.
-- connection_version pins the result to the connection version it checked, so
-- a reconnect or disconnect never inherits an earlier pass.
CREATE TABLE IF NOT EXISTS workspace_app_connection_checks (
  connection_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  connection_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('healthy', 'error')),
  checked_at INTEGER NOT NULL,
  detail TEXT NOT NULL,
  checked_by TEXT NOT NULL
);
