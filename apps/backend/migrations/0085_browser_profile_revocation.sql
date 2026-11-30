ALTER TABLE browser_profile_states ADD COLUMN revoked_at INTEGER;
CREATE INDEX idx_browser_profile_states_revoked
  ON browser_profile_states (org_id, employee_id, revoked_at);
