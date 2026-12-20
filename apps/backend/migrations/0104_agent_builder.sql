-- Agent builder: repeated work found per workspace, agent proposals drafted
-- from it, replay cases that test a draft on past work, and owner edits kept
-- as learning examples. A proposal grants nothing; hiring still goes through
-- org_custom_agents and every routine run still needs a human approval.

CREATE TABLE IF NOT EXISTS work_pattern_scans (
    workspace_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    last_scanned_at INTEGER NOT NULL,
    event_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, owner_id)
  );

CREATE TABLE IF NOT EXISTS work_patterns (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    pattern_json TEXT NOT NULL,
    hours_per_week REAL NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open','proposed','dismissed')),
    dismissed_until INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (workspace_id, owner_id, fingerprint)
  );

CREATE INDEX IF NOT EXISTS work_patterns_owner ON work_patterns(workspace_id, owner_id, status, hours_per_week);

CREATE TABLE IF NOT EXISTS agent_proposals (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    pattern_id TEXT NOT NULL,
    proposal_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('proposed','testing','tested','approved','dismissed')),
    custom_agent_id TEXT,
    automation_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

CREATE INDEX IF NOT EXISTS agent_proposals_owner ON agent_proposals(workspace_id, owner_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS agent_proposals_pattern ON agent_proposals(pattern_id);

CREATE TABLE IF NOT EXISTS agent_replay_cases (
    id TEXT PRIMARY KEY,
    proposal_id TEXT NOT NULL,
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    as_of INTEGER NOT NULL,
    input TEXT NOT NULL,
    team_result TEXT,
    agent_output TEXT,
    approval_id TEXT,
    judge_json TEXT,
    rating TEXT CHECK (rating IS NULL OR rating IN ('as_good','better','worse')),
    status TEXT NOT NULL CHECK (status IN ('pending','queued','done','skipped')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (proposal_id, source_kind, source_id)
  );

CREATE INDEX IF NOT EXISTS agent_replay_cases_proposal ON agent_replay_cases(proposal_id, as_of);

CREATE TABLE IF NOT EXISTS agent_edit_examples (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    source TEXT NOT NULL,
    run_id TEXT,
    before_text TEXT NOT NULL,
    after_text TEXT NOT NULL,
    changed_share REAL NOT NULL,
    summary TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

CREATE INDEX IF NOT EXISTS agent_edit_examples_employee ON agent_edit_examples(workspace_id, employee_id, created_at);
