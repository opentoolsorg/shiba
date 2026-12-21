-- Personal room archiving hides a room only for the member who archived it.

CREATE TABLE IF NOT EXISTS collaboration_room_archives (
    tenant_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    room_id TEXT NOT NULL REFERENCES collaboration_rooms(room_id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    archived_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, workspace_id, room_id, user_id)
);

CREATE INDEX IF NOT EXISTS collaboration_room_archives_user
  ON collaboration_room_archives(tenant_id, workspace_id, user_id, room_id);
