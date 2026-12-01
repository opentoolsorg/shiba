-- Generalized external chat synchronization state. Provider tokens remain in
-- the owning installation/member credential rows; these tables carry no bearer material.

CREATE TABLE IF NOT EXISTS sync_connections (
  connection_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  external_workspace_id TEXT NOT NULL,
  installation_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('connected','paused','disconnected','revoked','error')),
  auto_link INTEGER NOT NULL DEFAULT 0,
  connected_by_user_id TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  disconnected_at INTEGER,
  last_error TEXT,
  UNIQUE (provider, external_workspace_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS sync_connections_workspace_provider
  ON sync_connections(tenant_id, workspace_id, provider);
CREATE INDEX IF NOT EXISTS sync_connections_external
  ON sync_connections(provider, external_workspace_id, status);

CREATE TABLE IF NOT EXISTS sync_member_accounts (
  member_account_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL REFERENCES sync_connections(connection_id) ON DELETE CASCADE,
  external_workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  native_account_id TEXT NOT NULL,
  external_user_id TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','disconnected','revoked')),
  dm_opt_in INTEGER NOT NULL DEFAULT 0,
  token_key_id TEXT,
  token_cipher TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revoked_at INTEGER,
  UNIQUE (tenant_id, workspace_id, provider, user_id),
  UNIQUE (provider, external_workspace_id, external_user_id)
);
CREATE INDEX IF NOT EXISTS sync_member_accounts_connection
  ON sync_member_accounts(tenant_id, workspace_id, connection_id, status);

CREATE TABLE IF NOT EXISTS sync_member_oauth (
  id TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  native_account_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  verifier_key_id TEXT NOT NULL,
  verifier_cipher TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','exchanging','completed','unknown','cancelled')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (tenant_id, workspace_id, user_id, request_id)
);

CREATE TABLE IF NOT EXISTS sync_channel_links (
  link_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL REFERENCES sync_connections(connection_id) ON DELETE CASCADE,
  external_channel_id TEXT NOT NULL,
  external_channel_name TEXT,
  room_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('syncing','history','catching-up','paused','error','unlinked')),
  active INTEGER NOT NULL DEFAULT 1,
  auto_linked INTEGER NOT NULL DEFAULT 0,
  history_cursor TEXT,
  history_percent INTEGER NOT NULL DEFAULT 0 CHECK (history_percent BETWEEN 0 AND 100),
  history_complete INTEGER NOT NULL DEFAULT 0,
  retry_after_at INTEGER,
  last_event_at INTEGER,
  last_error TEXT,
  created_by_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  unlinked_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS sync_channel_links_one_external_active
  ON sync_channel_links(tenant_id, workspace_id, provider, connection_id, external_channel_id) WHERE active=1;
CREATE UNIQUE INDEX IF NOT EXISTS sync_channel_links_one_room_active
  ON sync_channel_links(tenant_id, workspace_id, room_id) WHERE active=1;
CREATE INDEX IF NOT EXISTS sync_channel_links_scope
  ON sync_channel_links(tenant_id, workspace_id, connection_id, state, updated_at);

CREATE TABLE IF NOT EXISTS sync_message_map (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL,
  link_id TEXT NOT NULL,
  external_channel_id TEXT NOT NULL,
  external_message_id TEXT NOT NULL,
  external_thread_ts TEXT,
  external_user_id TEXT,
  room_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, provider, external_channel_id, external_message_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS sync_message_map_one_room_message
  ON sync_message_map(tenant_id, workspace_id, room_id, message_id);
CREATE INDEX IF NOT EXISTS sync_message_map_room
  ON sync_message_map(tenant_id, workspace_id, room_id, created_at);
CREATE INDEX IF NOT EXISTS sync_message_map_thread
  ON sync_message_map(tenant_id, workspace_id, provider, external_channel_id, external_thread_ts);

CREATE TABLE IF NOT EXISTS sync_identities (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL,
  external_user_id TEXT NOT NULL,
  shiba_user_id TEXT,
  display_name TEXT,
  avatar_url TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, provider, connection_id, external_user_id)
);
CREATE INDEX IF NOT EXISTS sync_identities_shiba_user
  ON sync_identities(tenant_id, workspace_id, provider, shiba_user_id);

CREATE TABLE IF NOT EXISTS sync_inbound_events (
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  external_workspace_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  connection_id TEXT,
  tenant_id TEXT,
  workspace_id TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('received','processing','processed','ignored','failed','dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  processing_at INTEGER,
  error TEXT,
  received_at INTEGER NOT NULL,
  processed_at INTEGER,
  PRIMARY KEY (provider, external_workspace_id, event_id)
);
CREATE INDEX IF NOT EXISTS sync_inbound_events_status
  ON sync_inbound_events(status, received_at);
CREATE INDEX IF NOT EXISTS sync_inbound_events_scope
  ON sync_inbound_events(tenant_id, workspace_id, provider, received_at);

CREATE TABLE IF NOT EXISTS sync_outbound_messages (
  outbound_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('slack','teams')),
  connection_id TEXT NOT NULL,
  link_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  member_account_id TEXT NOT NULL,
  external_channel_id TEXT NOT NULL,
  thread_root_message_id TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','sending','sent','failed','unknown','blocked')),
  external_message_id TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  sent_at INTEGER,
  UNIQUE (tenant_id, workspace_id, room_id, message_id)
);
CREATE INDEX IF NOT EXISTS sync_outbound_messages_status
  ON sync_outbound_messages(status, created_at);
