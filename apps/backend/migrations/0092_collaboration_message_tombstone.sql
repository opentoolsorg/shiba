-- A deleted room message keeps its row as a tombstone: the body is cleared and
-- deleted_at records when. edited_at (0046) already marks edits.
ALTER TABLE collaboration_messages ADD COLUMN deleted_at INTEGER;

-- A tombstone must not stay searchable or show as a bot's latest activity or
-- in a mention notification, and an edit keeps a mention notification current.
-- The body-update trigger from 0060 is recreated so it cannot re-add the search
-- document when the same UPDATE also sets deleted_at.
DROP TRIGGER IF EXISTS palette_search_message_au;
CREATE TRIGGER palette_search_message_au AFTER UPDATE OF body ON collaboration_messages
WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT INTO workspace_search_docs (
    tenant_id, workspace_id, doc_id, kind, title, body, updated_at, room_id, thread_root_id, sender_actor_id
  ) VALUES (
    NEW.tenant_id, NEW.workspace_id, NEW.room_id || ':' || NEW.message_id, 'message',
    COALESCE((SELECT title FROM collaboration_rooms r WHERE r.tenant_id = NEW.tenant_id AND r.workspace_id = NEW.workspace_id AND r.room_id = NEW.room_id), ''),
    substr(NEW.body, 1, 16000), NEW.created_at, NEW.room_id, NULL, NEW.sender_actor_id
  )
  ON CONFLICT(tenant_id, workspace_id, doc_id) DO UPDATE SET
    kind = excluded.kind, title = excluded.title, body = excluded.body, updated_at = excluded.updated_at,
    room_id = excluded.room_id, thread_root_id = excluded.thread_root_id, sender_actor_id = excluded.sender_actor_id;
END;

CREATE TRIGGER palette_search_message_deleted AFTER UPDATE OF deleted_at ON collaboration_messages
WHEN NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM workspace_search_docs
  WHERE tenant_id = NEW.tenant_id AND workspace_id = NEW.workspace_id
    AND doc_id = NEW.room_id || ':' || NEW.message_id;
  DELETE FROM bot_room_activity
  WHERE tenant_id = NEW.tenant_id AND workspace_id = NEW.workspace_id
    AND room_id = NEW.room_id AND last_message_id = NEW.message_id;
  UPDATE workspace_notifications SET body = ''
  WHERE tenant_id = NEW.tenant_id AND workspace_id = NEW.workspace_id
    AND message_id = NEW.message_id AND kind = 'mention';
END;

CREATE TRIGGER workspace_notifications_message_au AFTER UPDATE OF body ON collaboration_messages
WHEN NEW.deleted_at IS NULL
BEGIN
  UPDATE workspace_notifications SET body = substr(NEW.body, 1, 500)
  WHERE tenant_id = NEW.tenant_id AND workspace_id = NEW.workspace_id
    AND message_id = NEW.message_id AND kind = 'mention';
END;

-- Before this column, a delete cleared the body in place and set edited_at.
UPDATE collaboration_messages SET deleted_at = edited_at
WHERE deleted_at IS NULL AND body = '' AND edited_at IS NOT NULL
  AND (message_kind IS NULL OR message_kind = 'text');
