-- Proactive check-ins (SHIBA_CHECKINS). A member's chosen check-in times and
-- weekly digest opt-in, the workspace's "minutes saved per completed run"
-- assumption, and one claim row per delivered slot so a retried or overlapping
-- job tick never sends the same check-in twice. Nothing here grants authority:
-- a check-in only reads existing state and links to the surfaces that act.
CREATE TABLE IF NOT EXISTS checkin_preferences (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  times_json TEXT NOT NULL,
  weekdays_json TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  weekly_digest INTEGER NOT NULL DEFAULT 0 CHECK (weekly_digest IN (0, 1)),
  weekly_day INTEGER NOT NULL DEFAULT 1 CHECK (weekly_day BETWEEN 0 AND 6),
  weekly_time TEXT NOT NULL DEFAULT '09:00',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS checkin_preferences_active
  ON checkin_preferences(enabled, weekly_digest, updated_at);

-- subject is the billing-style owner of the assumption: `team:<workspaceId>`
-- for a team workspace, `user:<userId>` for a personal workspace.
CREATE TABLE IF NOT EXISTS checkin_workspace_settings (
  subject TEXT PRIMARY KEY,
  minutes_saved_per_run INTEGER NOT NULL CHECK (minutes_saved_per_run BETWEEN 0 AND 480),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- slot_key is the recipient's local date and time (`2026-12-14T09:00`) for a
-- daily check-in, or the local date of the weekly digest. status 'empty'
-- records a slot that had nothing to report so the next window starts there.
CREATE TABLE IF NOT EXISTS checkin_deliveries (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('daily', 'weekly')),
  slot_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('claimed', 'sent', 'empty')),
  notification_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, user_id, kind, slot_key)
);

CREATE INDEX IF NOT EXISTS checkin_deliveries_recent
  ON checkin_deliveries(tenant_id, workspace_id, user_id, kind, created_at);
