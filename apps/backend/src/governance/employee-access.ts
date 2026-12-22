import { employeeAccessLevelSchema, isTeamWorkspaceId, type EmployeeAccessGrant, type EmployeeAccessLevel } from "@shiba/shared";
import type { Env } from "../env.js";
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import { ensureTeamWorkspacesSchema, getTeamWorkspaceMembership, normalizeTeamWorkspaceEmail } from "../team-workspaces-store.js";
import { getCustomAgentById, getCustomAgentBySlug } from "../custom-agents-store.js";
import { randomHex } from "../mailbox-store.js";
import { GovernanceError, hashOpaqueToken } from "./governance-store.js";

type AccessEnv = Pick<Env, "AGENT_AUDIT">;
const rank: Record<EmployeeAccessLevel, number> = { none: 0, view: 1, chat: 2, manage: 3 };

export function employeeAccessDenial(level: EmployeeAccessLevel, required: EmployeeAccessLevel): Response | null {
  if (level === "none") return Response.json({ error: "Not found." }, { status: 404 });
  if (rank[level] < rank[required]) return Response.json({ error: "Employee access denied." }, { status: 403 });
  return null;
}

export async function listEmployeeAccess(env: AccessEnv, workspaceId: string, employeeId: string): Promise<EmployeeAccessGrant[]> {
  if (!env.AGENT_AUDIT) throw new GovernanceError("Workspace storage unavailable.", 503);
  const rows = await env.AGENT_AUDIT.prepare(`SELECT principal_kind AS principalKind, principal_id AS principalId,
    principal_name AS name, level FROM employee_access WHERE tenant_id=? AND workspace_id=? AND employee_id=?
    ORDER BY principal_kind, principal_id`).bind(COLLAB_TENANT_ID, workspaceId, employeeId).all<EmployeeAccessGrant>();
  return rows.results ?? [];
}

interface EmployeeLevel { employeeId: string | null; level: EmployeeAccessLevel }

/**
 * One person's level for each employee id or slug, read in one D1 call. `employeeId` is null when
 * no such employee exists. A person who is not an active member gets "none" for every one.
 */
async function readEmployeeLevels(env: AccessEnv, workspaceId: string, userId: string, references: string[]): Promise<(reference: string) => EmployeeLevel> {
  const nothing = (): EmployeeLevel => ({ employeeId: null, level: "none" });
  if (!isTeamWorkspaceId(workspaceId)) return nothing;
  let user: string;
  try { user = normalizeTeamWorkspaceEmail(userId); }
  catch { return nothing; }
  await ensureTeamWorkspacesSchema(env);
  const db = env.AGENT_AUDIT!, orgId = `team:${workspaceId}`, asked = JSON.stringify([...new Set(references)]);
  const [members, profiles, grants] = await db.batch([
    db.prepare(`SELECT role FROM team_workspace_memberships WHERE tenant_id=? AND workspace_id=? AND user_id=? AND status='active'`)
      .bind(COLLAB_TENANT_ID, workspaceId, user),
    db.prepare(`SELECT asked.value AS reference, (SELECT id FROM org_custom_agents WHERE org_id=? AND (id=asked.value OR slug=asked.value) AND deleted_at IS NULL
      ORDER BY (id=asked.value) DESC, (archived_at IS NULL) DESC, id LIMIT 1) AS id FROM json_each(?) asked`).bind(orgId, asked),
    // Only the rules that can apply to this person: their own, those of their active groups, and Everyone.
    db.prepare(`SELECT employee_id, principal_kind, level FROM employee_access WHERE tenant_id=? AND workspace_id=?
      AND employee_id IN (SELECT value FROM json_each(?) UNION SELECT id FROM org_custom_agents WHERE org_id=? AND slug IN (SELECT value FROM json_each(?)))
      AND ((principal_kind='user' AND principal_id=?) OR principal_kind='everyone' OR (principal_kind='group' AND principal_id IN
        (SELECT group_id FROM workspace_group_members WHERE tenant_id=? AND workspace_id=? AND user_id=? AND removed_at IS NULL)))`)
      .bind(COLLAB_TENANT_ID, workspaceId, asked, orgId, asked, user, COLLAB_TENANT_ID, workspaceId, user),
  ]);
  const role = (members?.results[0] as { role: string } | undefined)?.role;
  if (!role) return nothing;
  const ids = new Map((profiles?.results as { reference: string; id: string | null }[]).map((row) => [row.reference, row.id]));
  const rules = grants?.results as { employee_id: string; principal_kind: string; level: EmployeeAccessLevel }[];
  return (reference) => {
    const employeeId = ids.get(reference) ?? null;
    if (role === "owner" || role === "admin") return { employeeId, level: "manage" };
    const own = rules.filter((rule) => rule.employee_id === (employeeId ?? reference));
    const levels = (kind: string) => own.filter((rule) => rule.principal_kind === kind).map((rule) => rule.level);
    const [direct] = levels("user"), groups = levels("group");
    if (direct) return { employeeId, level: direct };
    if (groups.length) return { employeeId, level: groups.reduce((best, level) => rank[level] > rank[best] ? level : best) };
    return { employeeId, level: levels("everyone")[0] ?? "chat" };
  };
}

export async function resolveEmployeeAccess(env: AccessEnv, workspaceId: string, employeeId: string, userId: string): Promise<EmployeeAccessLevel> {
  return (await readEmployeeLevels(env, workspaceId, userId, [employeeId]))(employeeId).level;
}

/**
 * Members default to chat, so the member who creates an employee gets an explicit manage rule.
 * Batch it after the profile insert; it writes nothing when that insert or an active membership is missing.
 */
export function creatorManageRule(env: { AGENT_AUDIT: D1Database }, employeeId: string, creatorId: string): D1PreparedStatement {
  return env.AGENT_AUDIT.prepare(`INSERT INTO employee_access (tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level)
    SELECT m.tenant_id,m.workspace_id,a.id,'user',m.user_id,m.user_id,'manage' FROM org_custom_agents a
    JOIN team_workspace_memberships m ON a.org_id='team:'||m.workspace_id
    WHERE a.id=? AND m.tenant_id=? AND m.user_id=? AND m.status='active'`)
    .bind(employeeId, COLLAB_TENANT_ID, creatorId.trim().toLowerCase());
}

export async function visibleEmployees<T extends { id: string }>(env: AccessEnv, workspaceId: string, userId: string, employees: T[]): Promise<T[]> {
  return filterEmployeesByAccess(env, { workspaceId, userId }, employees, "view", (employee) => employee.id);
}

/** The team's employees this person can see, each with their level. */
export async function visibleEmployeesWithAccess<T extends { id: string }>(env: AccessEnv, workspaceId: string, userId: string, employees: T[]): Promise<{ employee: T; access: EmployeeAccessLevel }[]> {
  if (employees.length === 0) return [];
  const levels = await readEmployeeLevels(env, workspaceId, userId, employees.map(({ id }) => id));
  return employees.map((employee) => ({ employee, access: levels(employee.id).level }))
    .filter(({ access }) => rank[access] >= rank.view);
}

export async function filterEmployeesByAccess<T>(
  env: AccessEnv,
  scope: { workspaceId: string; userId: string },
  items: T[],
  required: EmployeeAccessLevel,
  reference: (item: T) => string | null,
): Promise<T[]> {
  if (!scope.workspaceId.startsWith("ws_")) return items;
  const named = items.map((item) => {
    const ref = reference(item);
    return { item, key: ref?.startsWith("agent:") ? ref.slice(6) : ref };
  });
  const keys = named.flatMap(({ key }) => key === null ? [] : [key]);
  if (keys.length === 0) return items;
  const levels = await readEmployeeLevels(env, scope.workspaceId, scope.userId, keys);
  return named.filter(({ key }) => {
    if (key === null) return true;
    const { employeeId, level } = levels(key);
    return employeeId !== null && rank[level] >= rank[required];
  }).map(({ item }) => item);
}

export async function setEmployeeAccess(env: AccessEnv, workspaceId: string, employeeId: string, actorId: string, input: Record<string, unknown>): Promise<void> {
  const denied = employeeAccessDenial(await resolveEmployeeAccess(env, workspaceId, employeeId, actorId), "manage");
  if (denied) throw new GovernanceError(denied.status === 404 ? "Not found." : "Employee manage access required.", denied.status);
  if (!env.AGENT_AUDIT) throw new GovernanceError("Workspace storage unavailable.", 503);
  const employee = await getCustomAgentById({ AGENT_AUDIT: env.AGENT_AUDIT }, `team:${workspaceId}`, employeeId);
  if (!employee) throw new GovernanceError("Employee not found.", 404);
  const level = employeeAccessLevelSchema.safeParse(input.level);
  const inherit = input.level === "inherit";
  if (!level.success && !inherit) throw new GovernanceError("Invalid employee access level.");
  const kind = input.principalKind;
  if (kind !== "everyone" && kind !== "user" && kind !== "group") throw new GovernanceError("Invalid principal kind.");
  if (inherit && kind === "everyone") throw new GovernanceError("Everyone requires an explicit level.");
  let principalId = typeof input.principalId === "string" ? input.principalId.trim() : "";
  let name = "Everyone";
  if (kind === "everyone") principalId = "*";
  if (kind === "user") {
    principalId = principalId.toLowerCase();
    const member = await getTeamWorkspaceMembership(env, workspaceId, principalId);
    if (!member) throw new GovernanceError("Member not found.", 404);
    name = member.userId;
  }
  if (kind === "group") {
    const group = await env.AGENT_AUDIT.prepare(`SELECT name FROM workspace_groups WHERE tenant_id=? AND workspace_id=? AND group_id=?`)
      .bind(COLLAB_TENANT_ID, workspaceId, principalId).first<{ name: string }>();
    if (!group) throw new GovernanceError("Group not found.", 404);
    name = group.name;
  }
  const before = (await listEmployeeAccess(env, workspaceId, employeeId)).find((grant) => grant.principalKind === kind && grant.principalId === principalId)?.level ?? null;
  const after = level.success ? level.data : null;
  if (before === after) return;
  const detail = JSON.stringify({ workspaceId, employeeId, employeeName: employee.config.name, actorName: actorId, principalKind: kind, principalId, principalName: name, before, after });
  await env.AGENT_AUDIT.batch([
    inherit ? env.AGENT_AUDIT.prepare(`DELETE FROM employee_access WHERE tenant_id=? AND workspace_id=? AND employee_id=? AND principal_kind=? AND principal_id=?`)
      .bind(COLLAB_TENANT_ID, workspaceId, employeeId, kind, principalId) : env.AGENT_AUDIT.prepare(`INSERT INTO employee_access (tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(tenant_id,workspace_id,employee_id,principal_kind,principal_id)
      DO UPDATE SET principal_name=excluded.principal_name, level=excluded.level`)
      .bind(COLLAB_TENANT_ID, workspaceId, employeeId, kind, principalId, name, after),
    env.AGENT_AUDIT.prepare(`INSERT INTO audit_log (id,ts,principal,tool,args_hash,outcome,detail) VALUES (?,?,?,?,?,?,?)`)
      .bind(`aud-${randomHex(16)}`, Date.now(), actorId, "employee.access.changed", await hashOpaqueToken(detail), "ok", detail),
  ]);
}

/** The employee id behind `agent:<id or slug>` when the member may chat with it; null for any other owner, a missing or archived employee, or lower access. */
export async function resolveChatEmployeeId(env: AccessEnv, workspaceId: string, userId: string, ownerRef: string | null | undefined): Promise<string | null> {
  if (!ownerRef?.startsWith("agent:") || !env.AGENT_AUDIT) return null;
  const key = ownerRef.slice("agent:".length);
  const orgId = `team:${workspaceId}`;
  const employee = await getCustomAgentById({ AGENT_AUDIT: env.AGENT_AUDIT }, orgId, key) ?? await getCustomAgentBySlug({ AGENT_AUDIT: env.AGENT_AUDIT }, orgId, key);
  if (!employee) return null;
  return rank[await resolveEmployeeAccess(env, workspaceId, employee.id, userId)] >= rank.chat ? employee.id : null;
}
