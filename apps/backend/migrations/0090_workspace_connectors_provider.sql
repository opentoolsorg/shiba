-- Connector registry rows may belong to either supported provider implementation.
-- SQLite cannot alter a CHECK constraint, so rebuild the small registry table
-- while preserving rows and its indexes.
CREATE TABLE workspace_connectors_provider_migration (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'openconnector' CHECK (provider IN ('openconnector', 'composio')),
  provider_key TEXT NOT NULL,
  connected_account_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'workspace')),
  archived_at INTEGER,
  archived_by TEXT,
  archived_from_scope TEXT CHECK (
    archived_from_scope IS NULL OR archived_from_scope IN ('personal', 'workspace')
  ),
  workspace_app_connection_id TEXT,
  identity_label TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO workspace_connectors_provider_migration (
  id, workspace_id, user_id, provider, provider_key, connected_account_id, scope,
  archived_at, archived_by, archived_from_scope, workspace_app_connection_id,
  identity_label, created_at, updated_at
)
SELECT
  id, workspace_id, user_id, provider, provider_key, connected_account_id, scope,
  archived_at, archived_by, archived_from_scope, workspace_app_connection_id,
  identity_label, created_at, updated_at
FROM workspace_connectors;

DROP TABLE workspace_connectors;
ALTER TABLE workspace_connectors_provider_migration RENAME TO workspace_connectors;

CREATE INDEX workspace_connectors_workspace_view
  ON workspace_connectors(workspace_id, scope, archived_at, updated_at DESC);
CREATE INDEX workspace_connectors_workspace_user
  ON workspace_connectors(workspace_id, user_id, archived_at);
CREATE INDEX workspace_connectors_provider_account
  ON workspace_connectors(workspace_id, provider_key, connected_account_id);
CREATE UNIQUE INDEX workspace_connectors_active_account
  ON workspace_connectors(workspace_id, user_id, connected_account_id)
  WHERE archived_at IS NULL;
CREATE INDEX workspace_connectors_app_connection
  ON workspace_connectors(workspace_app_connection_id);
