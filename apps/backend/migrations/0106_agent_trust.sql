-- Trusted mode: per-agent, per-routine, per-action grants that an owner gives
-- after an agent earns them, plus a log of every trust event. This version
-- runs in shadow enforcement: grants record the approvals they would skip,
-- and every run and write still waits for a human approval.

CREATE TABLE IF NOT EXISTS agent_trust_settings (
    workspace_id TEXT PRIMARY KEY,
    trusted_mode INTEGER NOT NULL DEFAULT 0 CHECK (trusted_mode IN (0, 1)),
    updated_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

CREATE TABLE IF NOT EXISTS agent_trust_grants (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    automation_id TEXT NOT NULL,
    config_sha256 TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('trusted_runs','trusted_actions')),
    action_kind TEXT,
    scope_json TEXT,
    status TEXT NOT NULL CHECK (status IN ('offered','active','revoked','expired')),
    daily_cap INTEGER NOT NULL,
    offered_at INTEGER NOT NULL,
    granted_by TEXT,
    granted_at INTEGER,
    last_used_at INTEGER,
    revoked_at INTEGER,
    revoke_reason TEXT
  );

CREATE INDEX IF NOT EXISTS agent_trust_grants_employee ON agent_trust_grants(workspace_id, employee_id, status);
CREATE INDEX IF NOT EXISTS agent_trust_grants_automation ON agent_trust_grants(automation_id, status);

CREATE TABLE IF NOT EXISTS agent_trust_events (
    id TEXT PRIMARY KEY,
    grant_id TEXT,
    workspace_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    run_id TEXT,
    action_kind TEXT,
    target TEXT,
    input_sha256 TEXT,
    actor TEXT NOT NULL,
    reason TEXT,
    at INTEGER NOT NULL
  );

CREATE INDEX IF NOT EXISTS agent_trust_events_employee ON agent_trust_events(workspace_id, employee_id, at);
CREATE INDEX IF NOT EXISTS agent_trust_events_grant ON agent_trust_events(grant_id, kind, at);
