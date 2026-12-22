-- How an AI employee is reached in Slack.
--   app:     the employee has its own Slack app, with its own @name and picture.
--   channel: the shared Shiba app answers one channel as this employee.
-- Tokens and signing secrets are encrypted with the vault key.
CREATE TABLE IF NOT EXISTS slack_employee_connections (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('app', 'channel')),
  state TEXT NOT NULL CHECK (state IN ('pending', 'active', 'revoked')),
  app_id TEXT,
  team_id TEXT,
  team_name TEXT,
  channel_id TEXT,
  channel_name TEXT,
  bot_user_id TEXT,
  icon_url TEXT,
  reply_mode TEXT NOT NULL DEFAULT 'mentions' CHECK (reply_mode IN ('mentions', 'all')),
  -- The person whose connected apps the employee may use from Slack. NULL means none.
  tool_actor_id TEXT,
  token_cipher TEXT,
  secret_cipher TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_message_at INTEGER,
  last_problem TEXT
);
CREATE INDEX IF NOT EXISTS slack_employee_connections_employee
  ON slack_employee_connections (org_id, employee_id);
CREATE UNIQUE INDEX IF NOT EXISTS slack_employee_connections_app
  ON slack_employee_connections (team_id, app_id) WHERE kind = 'app' AND state = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS slack_employee_connections_channel
  ON slack_employee_connections (team_id, channel_id) WHERE kind = 'channel' AND state = 'active';

-- The employee that people last addressed in a thread. A follow-up without a
-- mention goes to that employee only, so two employees never both answer it.
-- One company cannot take a thread from another, so the company is in the key.
CREATE TABLE IF NOT EXISTS slack_employee_threads (
  org_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  thread_ts TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, team_id, channel_id, thread_ts)
);
CREATE INDEX IF NOT EXISTS slack_employee_threads_connection
  ON slack_employee_threads (connection_id, updated_at);
