-- Per-thread chat command state (`!mute`, `!fast`, `!deep`). One row per
-- channel thread or conversation key. Rows hold preferences only: a row never
-- queues a run, mints an approval, or widens who may approve one.
CREATE TABLE IF NOT EXISTS chat_thread_controls (
  control_key TEXT PRIMARY KEY,
  muted INTEGER NOT NULL DEFAULT 0 CHECK (muted IN (0, 1)),
  next_tier TEXT CHECK (next_tier IS NULL OR next_tier IN ('fast', 'deep')),
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
