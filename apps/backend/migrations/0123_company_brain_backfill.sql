-- The version of each file and note that the brain has queued (queued_at) and read to the end
-- (read_at). The brain.backfill job queues a version with no row here, and a version that is still
-- unread one day after it was queued. The table starts empty, so an install that already uses the
-- brain reads its files and notes once more. A repeated read replaces its own unreviewed facts and
-- never changes a reviewed one. When the earlier read left facts, the new facts wait for review, also
-- when the source is trusted. reading_token and reading_at name the one job that reads the version
-- now, so two deliveries of one job do not both pay for the model.
CREATE TABLE IF NOT EXISTS brain_source_reads (
  workspace_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('file','note')),
  source_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  queued_at INTEGER NOT NULL,
  read_at INTEGER,
  reading_token TEXT,
  reading_at INTEGER,
  PRIMARY KEY (workspace_id, source_kind, source_id)
);
