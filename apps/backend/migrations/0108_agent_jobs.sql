-- Ready-made jobs (call follow-up first). One row per job, private to its creator.
-- The text a person pastes is not stored; only the finished draft is.
CREATE TABLE IF NOT EXISTS agent_jobs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'ready', 'failed')),
  error TEXT,
  result_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS agent_jobs_owner ON agent_jobs(org_id, created_by, created_at DESC);

-- One row per model call in the last day, so deleting a job never lifts the daily limit.
CREATE TABLE IF NOT EXISTS agent_job_calls (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  used_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS agent_job_calls_org ON agent_job_calls(org_id, used_at);
