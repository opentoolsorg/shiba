-- Advanced external chat synchronization: explicit per-member DM consent,
-- mirrored attachment metadata, idempotent outbound operations, and durable
-- per-workspace live-ingest coordination. Bearer material remains only in the
-- owning encrypted member-account credential rows.

ALTER TABLE sync_member_accounts ADD COLUMN dm_consent_at INTEGER;
ALTER TABLE sync_member_accounts ADD COLUMN dm_revoked_at INTEGER;
ALTER TABLE sync_member_accounts ADD COLUMN dm_last_poll_at INTEGER;
ALTER TABLE sync_member_accounts ADD COLUMN dm_poll_cursor TEXT;
ALTER TABLE sync_member_accounts ADD COLUMN dm_last_error TEXT;

CREATE TABLE IF NOT EXISTS sync_dm_links (
  dm_link_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL REFERENCES sync_connections(connection_id) ON DELETE CASCADE,
  member_account_id TEXT NOT NULL REFERENCES sync_member_accounts(member_account_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  external_conversation_id TEXT NOT NULL,
  external_conversation_name TEXT,
  room_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('syncing','history','catching-up','paused','error','unlinked')),
  active INTEGER NOT NULL DEFAULT 1,
  live_cursor TEXT,
  history_cursor TEXT,
  history_percent INTEGER NOT NULL DEFAULT 0 CHECK (history_percent BETWEEN 0 AND 100),
  history_complete INTEGER NOT NULL DEFAULT 0,
  retry_after_at INTEGER,
  last_event_at INTEGER,
  last_polled_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  unlinked_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS sync_dm_links_one_member_conversation_active
  ON sync_dm_links(tenant_id, workspace_id, provider, member_account_id, external_conversation_id) WHERE active=1;
CREATE UNIQUE INDEX IF NOT EXISTS sync_dm_links_one_room_active
  ON sync_dm_links(tenant_id, workspace_id, room_id) WHERE active=1;
CREATE INDEX IF NOT EXISTS sync_dm_links_poll
  ON sync_dm_links(provider, state, retry_after_at, last_polled_at) WHERE active=1;

CREATE TABLE IF NOT EXISTS sync_attachments (
  attachment_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL,
  link_id TEXT,
  dm_link_id TEXT,
  room_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  external_message_id TEXT,
  external_file_id TEXT,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT,
  r2_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','mirrored','skipped','failed','deleted')),
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (tenant_id, workspace_id, provider, external_message_id, external_file_id)
);
CREATE INDEX IF NOT EXISTS sync_attachments_message
  ON sync_attachments(tenant_id, workspace_id, room_id, message_id, direction);
CREATE INDEX IF NOT EXISTS sync_attachments_status
  ON sync_attachments(status, updated_at);

CREATE TABLE IF NOT EXISTS sync_outbound_operations (
  operation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL,
  link_id TEXT,
  dm_link_id TEXT,
  room_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  member_account_id TEXT NOT NULL,
  external_channel_id TEXT NOT NULL,
  external_message_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('edit','delete','reaction_add','reaction_remove','attachment')),
  operation_key TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','sending','sent','failed','unknown','blocked','unsupported')),
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  sent_at INTEGER,
  UNIQUE (tenant_id, workspace_id, provider, operation_key)
);
CREATE INDEX IF NOT EXISTS sync_outbound_operations_status
  ON sync_outbound_operations(status, created_at);
CREATE INDEX IF NOT EXISTS sync_outbound_operations_message
  ON sync_outbound_operations(tenant_id, workspace_id, room_id, message_id, kind);

CREATE TABLE IF NOT EXISTS sync_workspace_ingest_leases (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  external_workspace_id TEXT NOT NULL,
  lease_token TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, provider)
);
