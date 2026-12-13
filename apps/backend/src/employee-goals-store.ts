import {
  EMPLOYEE_GOAL_LIMITS,
  EMPLOYEE_GOAL_STATES,
  employeeGoalCancelInputSchema,
  employeeGoalCreateInputSchema,
  employeeGoalDeliverableContractSchema,
  employeeGoalExecutionLimitsSchema,
  employeeGoalHandoffLinkInputSchema,
  employeeGoalMaterialsSchema,
  employeeGoalPlanSchema,
  employeeGoalPlanUpdateInputSchema,
  employeeGoalSuccessCriteriaSchema,
  type CustomAgentConfig,
  type EmployeeGoal,
  type EmployeeGoalCreateInput,
  type EmployeeGoalDetail,
  type EmployeeGoalHandoffLinkInput,
  type EmployeeGoalPlanUpdateInput,
  type EmployeeGoalPlanVersion,
  type EmployeeGoalState,
  type EmployeeGoalTaskLink,
} from "@shiba/shared";
import { COLLAB_TENANT_ID } from "./collaboration-store.js";
import { getCustomAgentById } from "./custom-agents-store.js";
import { randomHex } from "./mailbox-store.js";
import type { AuditEnv } from "./audit.js";

export interface EmployeeGoalScope {
  orgId: string;
  /** Null is the personal dashboard scope. */
  workspaceId: string | null;
}

export class EmployeeGoalError extends Error {
  constructor(message: string, readonly status = 400, readonly code = "employee_goal_error") {
    super(message);
    this.name = "EmployeeGoalError";
  }
}

interface GoalRow extends Record<string, unknown> {
  workspace_id: string;
  goal_id: string;
  owner_user_id: string;
  lead_employee_id: string;
  lead_employee_version: number;
  outcome: string;
  materials_json: string;
  deliverable_contract_json: string;
  success_criteria_json: string;
  execution_limits_json: string;
  state: string;
  current_plan_version: number;
  revision: number;
  created_at: number;
  updated_at: number;
  cancelled_at: number | null;
  cancel_reason: string | null;
}
interface PlanRow extends Record<string, unknown> {
  goal_id: string;
  plan_version: number;
  plan_json: string;
  created_by_user_id: string;
  created_at: number;
}
interface LinkRow extends Record<string, unknown> {
  goal_id: string;
  link_id: string;
  kind: string;
  reference_id: string;
  created_by_user_id: string;
  created_at: number;
}

const changed = (result: D1Result | undefined) => Number(result?.meta?.changes ?? 0) === 1;
const workspaceKey = (scope: EmployeeGoalScope) => scope.workspaceId ?? "";

function requireStore(env: Partial<AuditEnv>): D1Database {
  if (!env.AGENT_AUDIT) throw new EmployeeGoalError("Goal storage is unavailable.", 503, "storage_unavailable");
  return env.AGENT_AUDIT;
}

function parseStored<T>(value: string, schema: { safeParse: (input: unknown) => { success: boolean; data?: T } }): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data as T : null;
  } catch {
    return null;
  }
}

function goalFromRow(row: GoalRow, orgId: string): EmployeeGoal | null {
  const materials = parseStored(row.materials_json, employeeGoalMaterialsSchema);
  const deliverableContract = parseStored(row.deliverable_contract_json, employeeGoalDeliverableContractSchema);
  const successCriteria = parseStored(row.success_criteria_json, employeeGoalSuccessCriteriaSchema);
  const executionLimits = parseStored(row.execution_limits_json, employeeGoalExecutionLimitsSchema);
  if (!materials || !deliverableContract || !successCriteria || !executionLimits) return null;
  if (!(EMPLOYEE_GOAL_STATES as readonly string[]).includes(row.state)) return null;
  return {
    goalId: row.goal_id,
    orgId,
    workspaceId: row.workspace_id || null,
    ownerUserId: row.owner_user_id,
    leadEmployeeId: row.lead_employee_id,
    leadEmployeeVersion: Number(row.lead_employee_version),
    outcome: row.outcome,
    materials,
    deliverableContract,
    successCriteria,
    executionLimits,
    state: row.state as EmployeeGoal["state"],
    currentPlanVersion: Number(row.current_plan_version),
    revision: Number(row.revision),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    ...(row.cancelled_at === null ? {} : { cancelledAt: Number(row.cancelled_at) }),
    ...(row.cancel_reason === null ? {} : { cancelReason: row.cancel_reason }),
  };
}

function planFromRow(row: PlanRow): EmployeeGoalPlanVersion | null {
  const plan = parseStored(row.plan_json, employeeGoalPlanSchema);
  if (!plan) return null;
  return {
    goalId: row.goal_id,
    version: Number(row.plan_version),
    plan,
    createdByUserId: row.created_by_user_id,
    createdAt: Number(row.created_at),
  };
}

function linkFromRow(row: LinkRow): EmployeeGoalTaskLink | null {
  if (!["approval", "run", "durable_task", "room_handoff", "parent_goal", "child_goal"].includes(row.kind)) return null;
  const link: EmployeeGoalTaskLink = {
    linkId: row.link_id,
    goalId: row.goal_id,
    kind: row.kind as EmployeeGoalTaskLink["kind"],
    createdByUserId: row.created_by_user_id,
    createdAt: Number(row.created_at),
  };
  if (row.kind === "approval") link.approvalId = row.reference_id;
  if (row.kind === "run") link.runId = row.reference_id;
  if (row.kind === "durable_task") link.durableTaskId = row.reference_id;
  if (row.kind === "room_handoff") link.roomHandoffId = row.reference_id;
  if (row.kind === "parent_goal") link.parentGoalId = row.reference_id;
  if (row.kind === "child_goal") link.childGoalId = row.reference_id;
  return link;
}

export interface EmployeeProfileVersionEvidence {
  exists: boolean;
  archived: boolean;
  versionMatches: boolean;
  currentVersion?: number;
  config?: CustomAgentConfig;
}

/** Resolve an immutable saved profile version without treating the profile as authority. */
export async function readEmployeeProfileVersionEvidence(
  env: AuditEnv,
  orgId: string,
  employeeId: string,
  version: number,
): Promise<EmployeeProfileVersionEvidence> {
  const current = await getCustomAgentById(env, orgId, employeeId, { includeArchived: true });
  if (!current || !Number.isSafeInteger(version) || version < 1) return { exists: false, archived: false, versionMatches: false };
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT config_json FROM org_custom_agent_versions WHERE org_id=? AND agent_id=? AND version=?`,
  ).bind(orgId, employeeId, version).first<Record<string, unknown>>();
  let config: CustomAgentConfig | undefined;
  try {
    if (row) config = JSON.parse(String(row.config_json)) as CustomAgentConfig;
  } catch {
    config = undefined;
  }
  return {
    exists: true,
    archived: current.archivedAt !== undefined,
    versionMatches: config !== undefined,
    currentVersion: current.version,
    ...(config ? { config } : {}),
  };
}

function requireParsed<T>(schema: { safeParse: (input: unknown) => { success: boolean; data?: T } }, input: unknown, message: string): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new EmployeeGoalError(message, 400, "invalid_input");
  return parsed.data as T;
}

async function readGoalRow(env: AuditEnv, scope: EmployeeGoalScope, goalId: string): Promise<GoalRow | null> {
  const db = requireStore(env);
  return db.prepare(
    `SELECT * FROM employee_goals WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=?`,
  ).bind(COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId).first<GoalRow>();
}

export async function createEmployeeGoal(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  ownerUserId: string,
  rawInput: EmployeeGoalCreateInput,
  now = Date.now(),
): Promise<Omit<EmployeeGoalDetail, "readiness">> {
  const db = requireStore(env);
  const input = requireParsed(employeeGoalCreateInputSchema, rawInput, "Invalid employee goal.");
  const profile = await readEmployeeProfileVersionEvidence(env, scope.orgId, input.leadEmployeeId, input.leadEmployeeVersion);
  if (!profile.exists) throw new EmployeeGoalError("Lead employee not found.", 404, "employee_not_found");
  if (!profile.versionMatches) throw new EmployeeGoalError("Lead employee version is not a saved profile version.", 400, "employee_version_invalid");
  if (input.parentGoalId && !(await readGoalRow(env, scope, input.parentGoalId))) {
    throw new EmployeeGoalError("Parent goal not found.", 404, "parent_goal_not_found");
  }

  const goalId = `ego_${randomHex(12)}`;
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO employee_goals (
        tenant_id,org_id,workspace_id,goal_id,owner_user_id,lead_employee_id,lead_employee_version,
        outcome,materials_json,deliverable_contract_json,success_criteria_json,execution_limits_json,
        state,current_plan_version,revision,created_at,updated_at
      ) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'planning',1,1,?,?
      WHERE (SELECT COUNT(*) FROM employee_goals WHERE tenant_id=? AND org_id=? AND workspace_id=?) < ?`,
    ).bind(
      COLLAB_TENANT_ID,
      scope.orgId,
      workspaceKey(scope),
      goalId,
      ownerUserId,
      input.leadEmployeeId,
      input.leadEmployeeVersion,
      input.outcome,
      JSON.stringify(input.materials),
      JSON.stringify(input.deliverableContract),
      JSON.stringify(input.successCriteria),
      JSON.stringify(input.executionLimits),
      now,
      now,
      COLLAB_TENANT_ID,
      scope.orgId,
      workspaceKey(scope),
      EMPLOYEE_GOAL_LIMITS.goalsPerWorkspace,
    ),
    db.prepare(
      `INSERT INTO employee_goal_plan_versions (tenant_id,org_id,goal_id,plan_version,plan_json,created_by_user_id,created_at)
       SELECT ?,?,?,1,?,?,? WHERE changes()=1`,
    ).bind(COLLAB_TENANT_ID, scope.orgId, goalId, JSON.stringify(input.plan), ownerUserId, now),
  ];
  if (input.parentGoalId) {
    statements.push(
      db.prepare(
        `UPDATE employee_goals SET revision=revision+1, updated_at=?
         WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=? AND changes()=1`,
      ).bind(now, COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), input.parentGoalId),
      db.prepare(
        `INSERT INTO employee_goal_links (tenant_id,org_id,workspace_id,goal_id,link_id,kind,reference_id,created_by_user_id,created_at)
         SELECT ?,?,?,?,?,'parent_goal',?,?,?
         WHERE changes()=1 AND EXISTS(
           SELECT 1 FROM employee_goals parent WHERE parent.tenant_id=? AND parent.org_id=? AND parent.workspace_id=? AND parent.goal_id=?
         )`,
      ).bind(
        COLLAB_TENANT_ID,
        scope.orgId,
        workspaceKey(scope),
        goalId,
        `egl_${randomHex(12)}`,
        input.parentGoalId,
        ownerUserId,
        now,
        COLLAB_TENANT_ID,
        scope.orgId,
        workspaceKey(scope),
        input.parentGoalId,
      ),
      db.prepare(
        `INSERT INTO employee_goal_links (tenant_id,org_id,workspace_id,goal_id,link_id,kind,reference_id,created_by_user_id,created_at)
         SELECT ?,?,?,?,?,'child_goal',?,?,?
         WHERE changes()=1 AND EXISTS(
           SELECT 1 FROM employee_goals parent WHERE parent.tenant_id=? AND parent.org_id=? AND parent.workspace_id=? AND parent.goal_id=?
         ) AND (SELECT COUNT(*) FROM employee_goal_links existing WHERE existing.tenant_id=? AND existing.org_id=? AND existing.goal_id=?) < ?`,
      ).bind(
        COLLAB_TENANT_ID,
        scope.orgId,
        workspaceKey(scope),
        input.parentGoalId,
        `egl_${randomHex(12)}`,
        goalId,
        ownerUserId,
        now,
        COLLAB_TENANT_ID,
        scope.orgId,
        workspaceKey(scope),
        input.parentGoalId,
        COLLAB_TENANT_ID,
        scope.orgId,
        input.parentGoalId,
        EMPLOYEE_GOAL_LIMITS.linksPerGoal,
      ),
    );
  }
  const results = await db.batch(statements);
  if (!changed(results[0])) throw new EmployeeGoalError("Workspace goal capacity reached.", 409, "goal_capacity");
  if (!changed(results[1])) throw new EmployeeGoalError("Goal creation conflicted; retry.", 409, "goal_create_conflict");
  if (input.parentGoalId && results.slice(2).some((result) => !changed(result))) {
    throw new EmployeeGoalError("Parent lineage could not be recorded atomically.", 409, "goal_lineage_conflict");
  }
  const detail = await readEmployeeGoalDetail(env, scope, goalId);
  if (!detail) throw new EmployeeGoalError("Goal creation could not be read back.", 500, "goal_readback_failed");
  return detail;
}

export async function listEmployeeGoals(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  options: { leadEmployeeId?: string; ownerUserId?: string; limit?: number } = {},
): Promise<EmployeeGoal[]> {
  const db = requireStore(env);
  const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 200)));
  const where = [`tenant_id=?`, `org_id=?`, `workspace_id=?`];
  const bindings: unknown[] = [COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope)];
  if (options.leadEmployeeId) {
    where.push(`lead_employee_id=?`);
    bindings.push(options.leadEmployeeId);
  }
  if (scope.workspaceId === null && options.ownerUserId) {
    where.push(`owner_user_id=?`);
    bindings.push(options.ownerUserId);
  }
  const rows = await db.prepare(
    `SELECT * FROM employee_goals WHERE ${where.join(" AND ")}
     ORDER BY updated_at DESC, goal_id LIMIT ?`,
  ).bind(...bindings, limit).all<GoalRow>();
  return (rows.results ?? []).map((row) => goalFromRow(row, scope.orgId)).filter((goal): goal is EmployeeGoal => goal !== null);
}

export async function readEmployeeGoalDetail(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  goalId: string,
): Promise<Omit<EmployeeGoalDetail, "readiness"> | null> {
  const db = requireStore(env);
  const row = await readGoalRow(env, scope, goalId);
  if (!row) return null;
  const goal = goalFromRow(row, scope.orgId);
  if (!goal) return null;
  const planRows = await db.prepare(
    `SELECT * FROM employee_goal_plan_versions WHERE tenant_id=? AND org_id=? AND goal_id=? ORDER BY plan_version ASC LIMIT 200`,
  ).bind(COLLAB_TENANT_ID, scope.orgId, goalId).all<PlanRow>();
  const planVersions = (planRows.results ?? []).map(planFromRow).filter((plan): plan is EmployeeGoalPlanVersion => plan !== null);
  const currentPlan = planVersions.find((plan) => plan.version === goal.currentPlanVersion);
  if (!currentPlan) return null;
  const linkRows = await db.prepare(
    `SELECT * FROM employee_goal_links WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=? ORDER BY created_at, rowid LIMIT ?`,
  ).bind(COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, EMPLOYEE_GOAL_LIMITS.linksPerGoal).all<LinkRow>();
  const links = (linkRows.results ?? []).map(linkFromRow).filter((link): link is EmployeeGoalTaskLink => link !== null);
  return { goal, currentPlan, planVersions, links };
}

export async function updateEmployeeGoalPlan(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  goalId: string,
  actorUserId: string,
  rawInput: EmployeeGoalPlanUpdateInput,
  now = Date.now(),
): Promise<Omit<EmployeeGoalDetail, "readiness">> {
  const db = requireStore(env);
  const input = requireParsed(employeeGoalPlanUpdateInputSchema, rawInput, "Invalid employee goal plan update.");
  const results = await db.batch([
    db.prepare(
      `UPDATE employee_goals SET current_plan_version=current_plan_version+1, revision=revision+1, updated_at=?
       WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=? AND revision=? AND state IN ('planning','blocked')`,
    ).bind(now, COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, input.expectedRevision),
    db.prepare(
      `INSERT INTO employee_goal_plan_versions (tenant_id,org_id,goal_id,plan_version,plan_json,created_by_user_id,created_at)
       SELECT tenant_id,org_id,goal_id,current_plan_version,?,?,? FROM employee_goals
       WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=? AND changes()=1`,
    ).bind(JSON.stringify(input.plan), actorUserId, now, COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId),
  ]);
  if (!changed(results[0]) || !changed(results[1])) {
    throw new EmployeeGoalError("Goal not found, not editable, or its revision changed.", 409, "goal_revision_conflict");
  }
  const detail = await readEmployeeGoalDetail(env, scope, goalId);
  if (!detail) throw new EmployeeGoalError("Goal update could not be read back.", 500, "goal_readback_failed");
  return detail;
}

export async function cancelEmployeeGoal(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  goalId: string,
  rawInput: unknown,
  now = Date.now(),
): Promise<Omit<EmployeeGoalDetail, "readiness">> {
  const db = requireStore(env);
  const input = requireParsed(employeeGoalCancelInputSchema, rawInput, "Invalid cancellation request.");
  const result = await db.prepare(
    `UPDATE employee_goals SET state='cancelled', revision=revision+1, updated_at=?, cancelled_at=?, cancel_reason=?
     WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=? AND revision=? AND state IN ('planning','blocked')`,
  ).bind(now, now, input.reason ?? null, COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, input.expectedRevision).run();
  if (!changed(result)) throw new EmployeeGoalError("Goal not found, already closed, or its revision changed.", 409, "goal_revision_conflict");
  const detail = await readEmployeeGoalDetail(env, scope, goalId);
  if (!detail) throw new EmployeeGoalError("Cancelled goal could not be read back.", 500, "goal_readback_failed");
  return detail;
}

function collaborationWorkspaceId(scope: EmployeeGoalScope): string {
  return scope.workspaceId ?? "default";
}

export async function linkEmployeeGoalHandoff(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  goalId: string,
  actorUserId: string,
  rawInput: EmployeeGoalHandoffLinkInput,
  now = Date.now(),
): Promise<Omit<EmployeeGoalDetail, "readiness">> {
  const db = requireStore(env);
  const input = requireParsed(employeeGoalHandoffLinkInputSchema, rawInput, "Invalid handoff link request.");
  if (!(await readGoalRow(env, scope, goalId))) throw new EmployeeGoalError("Goal not found.", 404, "goal_not_found");
  const handoff = await db.prepare(
    `SELECT handoff_id FROM collaboration_handoffs WHERE tenant_id=? AND workspace_id=? AND handoff_id=?`,
  ).bind(COLLAB_TENANT_ID, collaborationWorkspaceId(scope), input.handoffId).first<{ handoff_id: string }>();
  if (!handoff) throw new EmployeeGoalError("Handoff not found in this workspace.", 404, "handoff_not_found");
  const linkId = `egl_${randomHex(12)}`;
  try {
    const results = await db.batch([
      db.prepare(
        `UPDATE employee_goals SET revision=revision+1, updated_at=?
         WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=? AND revision=? AND state<>'cancelled'`,
      ).bind(now, COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, input.expectedRevision),
      db.prepare(
        `INSERT INTO employee_goal_links (tenant_id,org_id,workspace_id,goal_id,link_id,kind,reference_id,created_by_user_id,created_at)
         SELECT ?,?,?,?,?,'room_handoff',?,?,?
         WHERE changes()=1
           AND EXISTS(SELECT 1 FROM collaboration_handoffs handoff WHERE handoff.tenant_id=? AND handoff.workspace_id=? AND handoff.handoff_id=?)
           AND (SELECT COUNT(*) FROM employee_goal_links existing WHERE existing.tenant_id=? AND existing.org_id=? AND existing.goal_id=?) < ?`,
      ).bind(
        COLLAB_TENANT_ID,
        scope.orgId,
        workspaceKey(scope),
        goalId,
        linkId,
        input.handoffId,
        actorUserId,
        now,
        COLLAB_TENANT_ID,
        collaborationWorkspaceId(scope),
        input.handoffId,
        COLLAB_TENANT_ID,
        scope.orgId,
        goalId,
        EMPLOYEE_GOAL_LIMITS.linksPerGoal,
      ),
    ]);
    if (!changed(results[0]) || !changed(results[1])) {
      throw new EmployeeGoalError("Goal not found, closed, at its link capacity, or its revision changed.", 409, "goal_revision_conflict");
    }
  } catch (error) {
    if (error instanceof EmployeeGoalError) throw error;
    if (error instanceof Error && /constraint|unique/i.test(error.message)) {
      throw new EmployeeGoalError("That handoff is already linked to this goal.", 409, "handoff_already_linked");
    }
    throw error;
  }
  const detail = await readEmployeeGoalDetail(env, scope, goalId);
  if (!detail) throw new EmployeeGoalError("Goal link could not be read back.", 500, "goal_readback_failed");
  return detail;
}


export interface EmployeeGoalExecutionLinkInput {
  expectedRevision: number;
  approvalId: string;
  runId: string;
  roomHandoffId?: string;
}

export async function linkEmployeeGoalExecution(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  goalId: string,
  actorUserId: string,
  input: EmployeeGoalExecutionLinkInput,
  now = Date.now(),
): Promise<{ detail: Omit<EmployeeGoalDetail, "readiness">; deduped: boolean }> {
  const db = requireStore(env);
  const existing = await readEmployeeGoalDetail(env, scope, goalId);
  if (!existing) throw new EmployeeGoalError("Goal not found.", 404, "goal_not_found");
  const approvalLinked = existing.links.some((link) => link.kind === "approval" && link.approvalId === input.approvalId);
  const runLinked = existing.links.some((link) => link.kind === "run" && link.runId === input.runId);
  const handoffLinked = !input.roomHandoffId || existing.links.some((link) => link.kind === "room_handoff" && link.roomHandoffId === input.roomHandoffId);
  if (approvalLinked && runLinked && handoffLinked) return { detail: existing, deduped: true };
  if (approvalLinked || runLinked || (input.roomHandoffId && existing.links.some((link) => link.kind === "room_handoff" && link.roomHandoffId === input.roomHandoffId))) {
    throw new EmployeeGoalError("The retained execution lineage is incomplete; read the goal again before retrying.", 409, "goal_execution_conflict");
  }
  if (existing.goal.state !== "planning" && existing.goal.state !== "blocked") {
    throw new EmployeeGoalError("Goal execution has already been requested or the goal is closed.", 409, "goal_execution_conflict");
  }
  const approvalLinkId = `egl_${randomHex(12)}`;
  const runLinkId = `egl_${randomHex(12)}`;
  const handoffLinkId = `egl_${randomHex(12)}`;
  const nextRevision = input.expectedRevision + 1;
  const insertedLinkCount = input.roomHandoffId ? 3 : 2;
  try {
    const goalWhere = `tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=?`;
    const aliasedGoalWhere = `goal.tenant_id=? AND goal.org_id=? AND goal.workspace_id=? AND goal.goal_id=?`;
    const results = await db.batch([
      db.prepare(
        `UPDATE employee_goals SET state='awaiting_approval', revision=revision+1, updated_at=?
         WHERE ${goalWhere} AND revision=? AND state IN ('planning','blocked')`,
      ).bind(now, COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, input.expectedRevision),
      db.prepare(
        `INSERT INTO employee_goal_links (tenant_id,org_id,workspace_id,goal_id,link_id,kind,reference_id,created_by_user_id,created_at)
         SELECT ?,?,?,?,?,'approval',?,?,?
         WHERE EXISTS(SELECT 1 FROM employee_goals goal WHERE ${aliasedGoalWhere} AND goal.revision=? AND goal.updated_at=?)
           AND (SELECT COUNT(*) FROM employee_goal_links existing WHERE existing.tenant_id=? AND existing.org_id=? AND existing.goal_id=?) + ? <= ?`,
      ).bind(
        COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, approvalLinkId, input.approvalId, actorUserId, now,
        COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, nextRevision, now,
        COLLAB_TENANT_ID, scope.orgId, goalId, insertedLinkCount, EMPLOYEE_GOAL_LIMITS.linksPerGoal,
      ),
      db.prepare(
        `INSERT INTO employee_goal_links (tenant_id,org_id,workspace_id,goal_id,link_id,kind,reference_id,created_by_user_id,created_at)
         SELECT ?,?,?,?,?,'run',?,?,?
         WHERE EXISTS(SELECT 1 FROM employee_goal_links linked WHERE linked.tenant_id=? AND linked.org_id=? AND linked.goal_id=? AND linked.kind='approval' AND linked.reference_id=?)`,
      ).bind(
        COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, runLinkId, input.runId, actorUserId, now,
        COLLAB_TENANT_ID, scope.orgId, goalId, input.approvalId,
      ),
      db.prepare(
        `INSERT INTO employee_goal_links (tenant_id,org_id,workspace_id,goal_id,link_id,kind,reference_id,created_by_user_id,created_at)
         SELECT ?,?,?,?,?,'room_handoff',?,?,?
         WHERE ? IS NOT NULL
           AND EXISTS(SELECT 1 FROM employee_goal_links linked WHERE linked.tenant_id=? AND linked.org_id=? AND linked.goal_id=? AND linked.kind='run' AND linked.reference_id=?)`,
      ).bind(
        COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, handoffLinkId, input.roomHandoffId ?? null, actorUserId, now,
        input.roomHandoffId ?? null,
        COLLAB_TENANT_ID, scope.orgId, goalId, input.runId,
      ),
    ]);
    if (!changed(results[0]) || !changed(results[1]) || !changed(results[2]) || (input.roomHandoffId !== undefined && !changed(results[3]))) {
      throw new EmployeeGoalError("Goal not found, already executing, at its link capacity, or its revision changed.", 409, "goal_revision_conflict");
    }
  } catch (error) {
    if (error instanceof EmployeeGoalError) throw error;
    if (error instanceof Error && /constraint|unique/i.test(error.message)) {
      throw new EmployeeGoalError("That approval or run is already linked to this goal.", 409, "goal_execution_conflict");
    }
    throw error;
  }
  const detail = await readEmployeeGoalDetail(env, scope, goalId);
  if (!detail) throw new EmployeeGoalError("Goal execution link could not be read back.", 500, "goal_readback_failed");
  return { detail, deduped: false };
}

/** Exact linkage gate for the room approval lane: an unlinked or obsolete goal handoff can never dispatch work. */
export async function hasCurrentTeamGoalExecutionLineage(
  env: AuditEnv,
  workspaceId: string,
  handoffId: string,
  approvalId: string,
  runId: string,
): Promise<boolean> {
  if (!env.AGENT_AUDIT) return false;
  const orgId = `team:${workspaceId}`;
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT handoff.goal_id, goal.state,
       EXISTS(SELECT 1 FROM employee_goal_links approval
         WHERE approval.tenant_id=handoff.tenant_id AND approval.org_id=handoff.org_id AND approval.goal_id=handoff.goal_id
           AND approval.workspace_id=handoff.workspace_id AND approval.kind='approval' AND approval.reference_id=?) AS approval_linked,
       EXISTS(SELECT 1 FROM employee_goal_links run
         WHERE run.tenant_id=handoff.tenant_id AND run.org_id=handoff.org_id AND run.goal_id=handoff.goal_id
           AND run.workspace_id=handoff.workspace_id AND run.kind='run' AND run.reference_id=?) AS run_linked
     FROM employee_goal_links handoff
     JOIN employee_goals goal ON goal.tenant_id=handoff.tenant_id AND goal.org_id=handoff.org_id AND goal.goal_id=handoff.goal_id
       AND goal.workspace_id=handoff.workspace_id
     WHERE handoff.tenant_id=? AND handoff.org_id=? AND handoff.workspace_id=?
       AND handoff.kind='room_handoff' AND handoff.reference_id=?
     LIMIT 2`,
  ).bind(
    approvalId,
    runId,
    COLLAB_TENANT_ID,
    orgId,
    workspaceId,
    handoffId,
  ).all<{ goal_id: string; state: string; approval_linked: number; run_linked: number }>();
  const row = rows.results?.length === 1 ? rows.results[0] : null;
  return Boolean(row && row.state === "awaiting_approval" && row.approval_linked === 1 && row.run_linked === 1);
}

export async function reconcileEmployeeGoalExecutionState(
  env: AuditEnv,
  scope: EmployeeGoalScope,
  goalId: string,
  expectedRevision: number,
  state: EmployeeGoalState,
  now = Date.now(),
): Promise<Omit<EmployeeGoalDetail, "readiness">> {
  const db = requireStore(env);
  await db.prepare(
    `UPDATE employee_goals SET state=?, revision=revision+1, updated_at=?
     WHERE tenant_id=? AND org_id=? AND workspace_id=? AND goal_id=? AND revision=?
       AND state<>? AND state NOT IN ('completed','failed','cancelled')`,
  ).bind(state, now, COLLAB_TENANT_ID, scope.orgId, workspaceKey(scope), goalId, expectedRevision, state).run();
  const detail = await readEmployeeGoalDetail(env, scope, goalId);
  if (!detail) throw new EmployeeGoalError("Goal could not be read back after execution reconciliation.", 500, "goal_readback_failed");
  return detail;
}
