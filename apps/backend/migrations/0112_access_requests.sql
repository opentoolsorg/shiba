-- People who asked for access on the sign-in page. One row for each email.
-- The first account of the deployment invites them or deletes the row.
CREATE TABLE IF NOT EXISTS access_requests (
  request_id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  company TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  -- Null while the request waits for an answer.
  invited_at INTEGER,
  -- Kept after the invitation, so that a second one opens the same workspace.
  workspace_id TEXT,
  invitation_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_access_requests_created ON access_requests (created_at);
