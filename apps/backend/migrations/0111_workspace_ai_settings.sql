-- AI for a team workspace, paid by the company's own provider key. The key
-- stays in org_secrets; these tables hold the choices and a daily counter.
CREATE TABLE IF NOT EXISTS workspace_ai_settings (
  org_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'openai', 'google', 'openrouter', 'xai')),
  model TEXT NOT NULL,
  background_model TEXT NOT NULL,
  daily_reply_limit INTEGER NOT NULL CHECK (daily_reply_limit BETWEEN 0 AND 10000),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- One row per workspace and UTC day (YYYY-MM-DD).
CREATE TABLE IF NOT EXISTS workspace_ai_daily_usage (
  org_id TEXT NOT NULL,
  day TEXT NOT NULL,
  replies INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, day)
);
