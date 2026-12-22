-- What Slack last said about a channel where an AI employee works. The
-- dashboard shows conversations of public channels only. A channel without a
-- row, or one that Slack did not call public, counts as private and has no
-- name here. The company is in the key, so one company's app cannot change
-- what Shiba knows about a channel of another company.
CREATE TABLE IF NOT EXISTS slack_employee_channels (
  org_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_name TEXT,
  is_public INTEGER NOT NULL CHECK (is_public IN (0, 1)),
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, team_id, channel_id)
);

-- `last_message_at` also moves when the employee did not answer.
ALTER TABLE slack_employee_connections ADD COLUMN last_answer_at INTEGER;
UPDATE slack_employee_connections SET last_answer_at = last_message_at WHERE last_problem IS NULL;
