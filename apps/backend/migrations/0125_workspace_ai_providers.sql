-- A team can use a key of DeepSeek, Mistral or OpenCode. SQLite cannot change a CHECK in place, so
-- the table is rebuilt with every row kept, as 0122 did. The new table has no CHECK on the provider,
-- so the next provider needs no rebuild. `parseWorkspaceAiSettings` checks it before a row is written.
CREATE TABLE workspace_ai_settings_providers_migration (
  org_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  background_model TEXT NOT NULL,
  daily_reply_limit INTEGER NOT NULL CHECK (daily_reply_limit BETWEEN 0 AND 10000),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO workspace_ai_settings_providers_migration (org_id, provider, model, background_model, daily_reply_limit, updated_by, updated_at)
SELECT org_id, provider, model, background_model, daily_reply_limit, updated_by, updated_at FROM workspace_ai_settings;
DROP TABLE workspace_ai_settings;
ALTER TABLE workspace_ai_settings_providers_migration RENAME TO workspace_ai_settings;
