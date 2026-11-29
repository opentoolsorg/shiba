CREATE TABLE browser_profile_states (
  org_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  state_ciphertext TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, employee_id, origin)
);

CREATE INDEX idx_browser_profile_states_employee
  ON browser_profile_states (org_id, employee_id, updated_at DESC);
