-- Files that an employee keeps between tasks. One row for each employee and
-- person, so one person's files never reach a task of another person. The files
-- are one object in the ARTIFACTS bucket; `r2_key` is new for each save, so a
-- save can check that no other task saved first.
CREATE TABLE IF NOT EXISTS employee_workspaces (
  org_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  last_run_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, employee_id, owner_id)
);
