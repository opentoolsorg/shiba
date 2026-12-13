-- Connect-from-chat links. Shiba posts one of these in the chat thread where a
-- run stopped on a missing app account. The secret part of the link is never
-- stored: only its SHA-256 digest. A link is bound to one person and one
-- workspace, expires after a day and can be redeemed once.
CREATE TABLE IF NOT EXISTS chat_connect_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider_key TEXT NOT NULL,
  thread_name TEXT NOT NULL,
  employee_id TEXT,
  block_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  redeemed_at INTEGER,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS chat_connect_links_user
  ON chat_connect_links(user_id, provider_key, created_at DESC);

-- A person can label each app account they keep in the connector registry
-- ("work Gmail") and mark one account per app as their default.
ALTER TABLE workspace_connectors ADD COLUMN nickname TEXT;
ALTER TABLE workspace_connectors ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1));
CREATE UNIQUE INDEX IF NOT EXISTS workspace_connectors_default_per_app
  ON workspace_connectors(workspace_id, user_id, provider_key)
  WHERE is_default = 1 AND archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS workspace_connectors_nickname_per_user
  ON workspace_connectors(workspace_id, user_id, lower(nickname))
  WHERE nickname IS NOT NULL AND archived_at IS NULL;
