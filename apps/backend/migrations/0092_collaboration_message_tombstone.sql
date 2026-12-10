-- A deleted room message keeps its row as a tombstone: the body is cleared and
-- deleted_at records when. edited_at (0046) already marks edits.
ALTER TABLE collaboration_messages ADD COLUMN deleted_at INTEGER;
