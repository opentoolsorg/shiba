-- App requests: a workspace member asks for an app, teammates add a vote, and a
-- manager connects it or answers. A request is workspace text. It never starts a
-- sign-in, connects an account or grants an employee anything.
CREATE TABLE IF NOT EXISTS workspace_app_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  -- 'app:<catalog key>' or 'name:<lower-case name>'; one open request per key.
  request_key TEXT NOT NULL,
  provider_key TEXT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  reason TEXT NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','added','declined','withdrawn')),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  decided_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_app_requests_open
  ON workspace_app_requests(workspace_id, request_key) WHERE status='open';
CREATE INDEX IF NOT EXISTS workspace_app_requests_list
  ON workspace_app_requests(workspace_id, status, updated_at);

CREATE TABLE IF NOT EXISTS workspace_app_request_votes (
  request_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (request_id, user_id)
);
CREATE INDEX IF NOT EXISTS workspace_app_request_votes_user
  ON workspace_app_request_votes(workspace_id, user_id);
