-- Who and what each ledger debit paid for, so spend can be broken down by
-- person, employee, thread, automation and model. The ledger's amounts and
-- balance are unchanged; these rows only label a debit and are written beside
-- it when a run settles. Debits recorded before this table have no row.
CREATE TABLE IF NOT EXISTS workspace_billing_run_attribution (
  subject TEXT NOT NULL,
  run_id TEXT NOT NULL,
  user_id TEXT,
  employee_id TEXT,
  thread_id TEXT,
  automation_id TEXT,
  model_id TEXT,
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (subject, run_id)
);

-- One row per alert sent, so each threshold notifies once per period.
CREATE TABLE IF NOT EXISTS workspace_usage_alerts (
  subject TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('credits', 'monthly_budget')),
  period TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  fired_at INTEGER NOT NULL,
  PRIMARY KEY (subject, source, period, threshold)
);
