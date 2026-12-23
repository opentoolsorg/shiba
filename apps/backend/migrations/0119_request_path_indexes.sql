-- Queries that people wait for and that read a whole table without an index.

-- Connected apps of a workspace, newest first.
CREATE INDEX IF NOT EXISTS workspace_app_connections_workspace
  ON workspace_app_connections(workspace_id, created_at);

-- Unfinished actions of one app connection.
CREATE INDEX IF NOT EXISTS workspace_app_approvals_connection
  ON workspace_app_approvals(connection_id, status);

-- Saved run outputs of one person, newest first.
CREATE INDEX IF NOT EXISTS run_output_archive_owner_recent
  ON run_output_archive_reservations(owner_id, created_at);

-- A handoff by its id alone. The primary key starts with the tenant.
CREATE INDEX IF NOT EXISTS collaboration_handoffs_id
  ON collaboration_handoffs(handoff_id);

-- Is this room a copy of a provider DM? The unique index has active links only.
CREATE INDEX IF NOT EXISTS sync_dm_links_room
  ON sync_dm_links(tenant_id, workspace_id, room_id);
