-- Workspace-scoped employee goal/plan ledger. Planning and visibility rows only:
-- neither a goal nor a link is execution authority or evidence of a grant.

CREATE TABLE IF NOT EXISTS employee_goals (
  tenant_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  -- Empty string is the personal dashboard scope; team workspaces store their ws_ id.
  workspace_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  lead_employee_id TEXT NOT NULL,
  lead_employee_version INTEGER NOT NULL CHECK (lead_employee_version > 0),
  outcome TEXT NOT NULL,
  materials_json TEXT NOT NULL,
  deliverable_contract_json TEXT NOT NULL,
  success_criteria_json TEXT NOT NULL,
  execution_limits_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('planning','awaiting_approval','running','blocked','verifying','awaiting_review','failed','cancelled','completed')),
  current_plan_version INTEGER NOT NULL CHECK (current_plan_version > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  cancel_reason TEXT,
  PRIMARY KEY (tenant_id, org_id, goal_id)
);

CREATE INDEX IF NOT EXISTS employee_goals_workspace
  ON employee_goals(tenant_id, org_id, workspace_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS employee_goals_lead
  ON employee_goals(tenant_id, org_id, workspace_id, lead_employee_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS employee_goal_plan_versions (
  tenant_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL CHECK (plan_version > 0),
  plan_json TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, org_id, goal_id, plan_version),
  FOREIGN KEY (tenant_id, org_id, goal_id)
    REFERENCES employee_goals(tenant_id, org_id, goal_id) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS employee_goal_plan_versions_no_update
BEFORE UPDATE ON employee_goal_plan_versions
BEGIN
  SELECT RAISE(ABORT, 'employee goal plan versions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS employee_goal_plan_versions_no_delete
BEFORE DELETE ON employee_goal_plan_versions
BEGIN
  SELECT RAISE(ABORT, 'employee goal plan versions are immutable');
END;

CREATE TABLE IF NOT EXISTS employee_goal_links (
  tenant_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  link_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('approval','run','durable_task','room_handoff','parent_goal','child_goal')),
  reference_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, org_id, goal_id, link_id),
  UNIQUE (tenant_id, org_id, goal_id, kind, reference_id),
  FOREIGN KEY (tenant_id, org_id, goal_id)
    REFERENCES employee_goals(tenant_id, org_id, goal_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS employee_goal_links_reference
  ON employee_goal_links(tenant_id, org_id, workspace_id, kind, reference_id);
