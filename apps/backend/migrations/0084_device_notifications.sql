CREATE TABLE device_pairing_codes (
  code_hash TEXT PRIMARY KEY,
  pairing_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  device_name TEXT,
  platform TEXT NOT NULL DEFAULT 'unknown',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX device_pairing_codes_user ON device_pairing_codes(user_id, created_at);

CREATE TABLE mobile_devices (
  device_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER,
  revoked_reason TEXT
);
CREATE INDEX mobile_devices_user ON mobile_devices(user_id, created_at);

CREATE TABLE device_refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  rotated_at INTEGER,
  grace_until INTEGER,
  revoked_at INTEGER,
  FOREIGN KEY(device_id) REFERENCES mobile_devices(device_id)
);
CREATE INDEX device_refresh_tokens_device ON device_refresh_tokens(device_id, created_at);

CREATE TABLE notification_endpoints (
  endpoint_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  endpoint_cipher TEXT NOT NULL,
  endpoint_preview TEXT NOT NULL,
  keys_cipher TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  last_used_at INTEGER
);
CREATE INDEX notification_endpoints_user ON notification_endpoints(user_id, channel, revoked_at);

CREATE TABLE notification_preferences (
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  prefs_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, workspace_id)
);

CREATE TABLE notification_deliveries (
  delivery_id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  retryable INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX notification_deliveries_notification ON notification_deliveries(notification_id);

CREATE TABLE notification_outbox (
  notification_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  user_ids_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX notification_outbox_status ON notification_outbox(status, created_at);
