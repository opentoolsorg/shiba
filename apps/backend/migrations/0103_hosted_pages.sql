-- Hosted pages: small static sites stored as immutable versions in R2
-- (pages/<workspace>/<page>/v<n>/<path>). A page is private to the workspace
-- until an owner or admin approves one exact version for "anyone with the
-- link"; unpublishing clears the link token so the old link stops working.
CREATE TABLE IF NOT EXISTS hosted_pages (
  page_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  latest_version INTEGER NOT NULL DEFAULT 0,
  preview_version INTEGER,
  published_version INTEGER,
  -- The link token is a read capability for an already public page, shown to
  -- workspace members so they can copy the link again; lookups use the hash.
  share_token TEXT,
  share_token_hash TEXT,
  published_at INTEGER,
  published_by TEXT,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS hosted_pages_workspace
  ON hosted_pages(workspace_id, deleted_at, updated_at);
CREATE UNIQUE INDEX IF NOT EXISTS hosted_pages_share_token
  ON hosted_pages(share_token_hash) WHERE share_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS hosted_page_versions (
  page_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  manifest TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL,
  file_count INTEGER NOT NULL,
  total_bytes INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('upload', 'employee')),
  employee_id TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (page_id, version)
);

CREATE TABLE IF NOT EXISTS hosted_page_publish_requests (
  request_id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  manifest_sha256 TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by TEXT,
  decided_at INTEGER
);

CREATE INDEX IF NOT EXISTS hosted_page_publish_requests_page
  ON hosted_page_publish_requests(page_id, status, requested_at);

-- Short-lived member view capabilities. A sandboxed page has an opaque origin,
-- so its file requests cannot rely on the dashboard session cookie.
CREATE TABLE IF NOT EXISTS hosted_page_view_tokens (
  token_hash TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS hosted_page_view_tokens_expiry
  ON hosted_page_view_tokens(expires_at);
