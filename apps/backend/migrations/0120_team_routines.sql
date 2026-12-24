-- Routines of a team's AI employee: a text that the employee works on at a set
-- time. `owner_id` is the owner or admin who saved it last. When that person is no
-- longer an owner or admin, the routine stops. `paused_reason` says why Shiba
-- turned it off.
CREATE TABLE IF NOT EXISTS team_routines (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('daily', 'weekdays', 'weekly')),
  hour INTEGER NOT NULL,
  minute INTEGER NOT NULL,
  weekday INTEGER,
  timezone TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  paused_reason TEXT,
  next_run_at INTEGER,
  owner_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_routines_due ON team_routines (enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_team_routines_employee ON team_routines (org_id, employee_id);

-- One row for each start. The pair of routine and time is unique, so two
-- schedulers cannot start the same work twice.
CREATE TABLE IF NOT EXISTS team_routine_runs (
  id TEXT PRIMARY KEY,
  routine_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  scheduled_for INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  result TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (routine_id, scheduled_for)
);
CREATE INDEX IF NOT EXISTS idx_team_routine_runs_open ON team_routine_runs (status, updated_at);
CREATE INDEX IF NOT EXISTS idx_team_routine_runs_org ON team_routine_runs (org_id, updated_at DESC);
