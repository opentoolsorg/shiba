import { isEmployeeToolName } from "./employee-tool-policy.js";
import { randomHex } from "./mailbox-store.js";
import type { AuditEnv } from "./audit.js";
import { expireUnusedEmployeeActionApproval } from "./capability-invocations.js";
import type { EmployeeRole } from "./employee-tool-policy.js";
import type { EmployeeActionApproval } from "./employee-tool-policy.js";
import type { CapabilityRef, ConnectionGrant } from "./connection-policy.js";
import type { Env } from "./env.js";
import { getCustomAgentById } from "./custom-agents-store.js";
import { resolveEmployeeRuntimeExecutionContext, resolveOwnedAppSession } from "./employee-app-session.js";
import type { OnboardingRunFields, SkillExecutionPin } from "@shiba/shared";
import { revalidateOnboardingBinding } from "./onboarding-task-binding.js";
import { areSkillPinsActive } from "./skills-store.js";

export interface EmployeeExternalMcpBinding extends OnboardingRunFields {
  orgId: string; actorId: string; employeeId: string; employeeVersion: number; executionContextId: string;
  skillPins?: SkillExecutionPin[];
}
export interface EmployeeExternalMcpApprovalContext extends EmployeeExternalMcpBinding {
  capabilityId: string; schemaVersion: string; resourceArgument: string; resourceIds: string[];
}

export function employeeExternalPolicyVersion(generation: number, schemaVersion: string, resourceArgument: string): string {
  return `external-mcp:${generation}:${schemaVersion}:${resourceArgument}`;
}

/** Resolve the current named-session selection before applying the normal employee grant intersection. */
export async function resolveEmployeeExternalMcpPolicy(env: Env, binding: EmployeeExternalMcpBinding, runtimeExecutionPrevalidated = false) {
  try {
    if (!env.AGENT_AUDIT) return null;
    const session = await resolveOwnedAppSession(env, binding.executionContextId);
    const runtimeExecution = session ? false : runtimeExecutionPrevalidated || await resolveEmployeeRuntimeExecutionContext(env, binding);
    if (!runtimeExecution && (!session || session.userId !== binding.actorId)) return null;
    if (!runtimeExecution && (session?.deletingAt || session?.metadata?.customAgentId !== binding.employeeId || (session?.metadata?.orgId ?? "self-hosted") !== binding.orgId)) return null;
    const profile = await getCustomAgentById(env, binding.orgId, binding.employeeId);
    if (!profile || profile.version !== binding.employeeVersion || !Array.isArray(profile.config.toolScopes)) return null;
    if (!await areSkillPinsActive(env, binding.orgId, binding.skillPins ?? [])) return null;
    await revalidateOnboardingBinding(env, binding.actorId, binding);
    const membership = await resolveCurrentEmployeeToolMembership(env, binding);
    if (!membership || membership.actorId !== binding.actorId) return null;
    const policy = await resolveEmployeeToolPolicy(env, binding);
    return policy && policy.role === membership.role ? { profile, policy } : null;
  } catch { return null; }
}

/** Persisted exact-write approvals must retain current session/profile/resource authority. */
export async function isEmployeeExternalMcpApprovalCurrent(
  env: Env, context: EmployeeExternalMcpApprovalContext, serverId: string, generation: number, schemaVersion: string,
): Promise<boolean> {
  if (context.schemaVersion !== schemaVersion || !/^mcp:shiba:ext_[a-f0-9]{12}_[a-f0-9]{16}$/.test(context.capabilityId) ||
    !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(context.resourceArgument) || !Array.isArray(context.resourceIds) ||
    context.resourceIds.length !== 1 || context.resourceIds.some((id) => typeof id !== "string" || !id.trim() || id.length > 200)) return false;
  const current = await resolveEmployeeExternalMcpPolicy(env, context);
  if (!current?.profile.config.toolScopes?.includes(context.capabilityId)) return false;
  const resourceId = context.resourceIds[0];
  if (!resourceId) return false;
  const grant = await resolveEmployeeConnectionGrant(env, { ...context, resourceId });
  return Boolean(grant && grant.connectionId === serverId && grant.accountId === serverId && grant.generation === generation &&
    grant.policyVersion === employeeExternalPolicyVersion(generation, schemaVersion, context.resourceArgument));
}

export type EmployeeGrantSubjectType = "workspace" | "actor" | "role";
export interface EmployeeToolGrantRecord {
  orgId: string;
  employeeId: string;
  employeeVersion: number;
  subjectType: EmployeeGrantSubjectType;
  subjectId: string;
  capabilityId: string;
  connectionId: string;
  resourceId: string;
  lifecycle: "active" | "revoked" | "expired";
  providerScopes: string[];
  accountId?: string;
  policyVersion: string;
  generation: number;
  createdBy: string;
  updatedAt: number;
};

export interface EmployeeApprovalRecord {
  approvalId: string;
  orgId: string;
  employeeId: string;
  employeeVersion: number;
  actorId: string;
  /** Worker-side run/session; external MCP approvals omit this value. */
  executionContextId?: string;
  employeeContext?: EmployeeExternalMcpApprovalContext;
  /** Durable one-shot claim, retained after the capability receipt is pruned. */
  consumedAt?: number;
  consumedInvocationId?: string;
  connectionId: string;
  connectionGeneration: number;
  capability: CapabilityRef;
  action: string;
  resourceId?: string;
  accountId?: string;
  argumentDigest: string;
  payload: Record<string, unknown>;
  policyVersion: string;
  status: "pending" | "approved" | "denied" | "expired";
  createdAt: number;
  expiresAt: number;
  decidedBy?: string;
  decidedAt?: number;
  /** Canonical connection owner vouched by the authenticated human decision route. */
  decisionOwnerAccountId?: string;
  /** The employee's Ask/Auto/Off level for this tool when a person decided, and when the approved call ran. */
  levelAtDecision?: string;
  levelAtExecution?: string;
}

export function hasControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0);
    if (code !== undefined && (code <= 0x1f || code === 0x7f)) return true;
  }
  return false;
}

export async function replaceEmployeeToolGrants(
  env: AuditEnv,
  input: {
    orgId: string; employeeId: string; employeeVersion: number; actorId: string; role: EmployeeRole;
    capabilityIds: readonly string[]; resourcesByCapability: Readonly<Record<string, readonly string[]>>;
    resourceConnectionsByCapability?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    resourceAccountsByCapability?: Readonly<Record<string, Readonly<Record<string, string>>>>; now?: number;
    resourcePolicyVersionsByCapability?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    resourceGenerationsByCapability?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  },
): Promise<void> {
  if (!input.orgId || !input.employeeId || !input.actorId || !Number.isSafeInteger(input.employeeVersion) || input.employeeVersion < 1) throw new Error("Invalid employee grant owner.");
  if (!Array.isArray(input.capabilityIds) || input.capabilityIds.length > 50) throw new Error("Employee tool grant limit exceeded.");
  const now = input.now ?? Date.now();
  const capabilityIds = [...new Set(input.capabilityIds)];
  const statements: D1PreparedStatement[] = [
    env.AGENT_AUDIT.prepare(`INSERT INTO employee_tool_memberships
      (org_id, employee_id, actor_id, role, employee_version, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(org_id, employee_id, actor_id) DO UPDATE SET role=excluded.role,
        employee_version=excluded.employee_version, updated_at=excluded.updated_at, updated_by=excluded.updated_by`)
      .bind(input.orgId, input.employeeId, input.actorId, input.role, input.employeeVersion, now, input.actorId),
    env.AGENT_AUDIT.prepare(`DELETE FROM employee_tool_grants WHERE org_id = ? AND employee_id = ? AND subject_id IN (?, ?, ?)`)
      .bind(input.orgId, input.employeeId, input.orgId, input.actorId, input.role),
  ];
  for (const capabilityId of capabilityIds) {
    if ((!capabilityId.startsWith("mcp:shiba:") || !isEmployeeToolName(capabilityId.slice("mcp:shiba:".length)))) throw new Error("Unsupported employee capability id.");
    const resources = input.resourcesByCapability[capabilityId];
    if (!Array.isArray(resources) || resources.length < 1 || resources.length > 100) throw new Error("At least one bounded resource grant is required for every capability.");
    for (const resourceId of [...new Set(resources)]) {
      if (typeof resourceId !== "string" || !resourceId.trim() || resourceId.length > 200) throw new Error("Invalid employee resource grant.");
      const connectionId = input.resourceConnectionsByCapability?.[capabilityId]?.[resourceId] ?? `shiba:${input.employeeId}:${capabilityId}`;
      const accountId = input.resourceAccountsByCapability?.[capabilityId]?.[resourceId] ?? null;
      const policyVersion = input.resourcePolicyVersionsByCapability?.[capabilityId]?.[resourceId] ?? "employee-policy-current";
      const generation = input.resourceGenerationsByCapability?.[capabilityId]?.[resourceId] ?? 1;
      if (!policyVersion || policyVersion.length > 200 || !Number.isSafeInteger(generation) || generation < 1) throw new Error("Invalid employee connection version.");
      if (!connectionId || connectionId.length > 200 || (accountId !== null && (!accountId || accountId.length > 254))) throw new Error("Invalid employee connection grant.");
      for (const [subjectType, subjectId] of [["workspace", input.orgId], ["actor", input.actorId], ["role", input.role]] as const) {
        statements.push(env.AGENT_AUDIT.prepare(`INSERT INTO employee_tool_grants
          (org_id, employee_id, employee_version, subject_type, subject_id, capability_id, connection_id, resource_id,
           lifecycle, provider_scopes_json, account_id, policy_version, generation, created_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', '[]', ?, ?, ?, ?, ?)`)
          .bind(input.orgId, input.employeeId, input.employeeVersion, subjectType, subjectId, capabilityId,
            connectionId, resourceId, accountId, policyVersion, generation, input.actorId, now));
      }
    }
  }
  await env.AGENT_AUDIT.batch(statements);
}

interface MembershipRow { role: string; employee_version: number; }
interface GrantRow extends Record<string, unknown> {
  org_id: string; employee_id: string; employee_version: number; subject_type: string; subject_id: string;
  capability_id: string; connection_id: string; resource_id: string; lifecycle: string;
  provider_scopes_json: string; account_id: string | null; policy_version: string; generation: number;
  created_by: string; updated_at: number;
}

export async function resolveEmployeeToolPolicy(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; employeeVersion: number; actorId: string },
): Promise<{ role: EmployeeRole; workspaceCapabilityIds: string[]; actorCapabilityIds: string[]; roleCapabilityIds: string[]; employeeGrants: EmployeeToolGrantRecord[] } | null> {
  const membership = await env.AGENT_AUDIT.prepare(`SELECT role, employee_version FROM employee_tool_memberships
    WHERE org_id = ? AND employee_id = ? AND actor_id = ?`).bind(input.orgId, input.employeeId, input.actorId).first<MembershipRow>();
  if (!membership || membership.employee_version !== input.employeeVersion || !isEmployeeRole(membership.role)) return null;
  const rows = await env.AGENT_AUDIT.prepare(`SELECT * FROM employee_tool_grants
    WHERE org_id = ? AND employee_id = ? AND employee_version = ? AND lifecycle = 'active'
      AND (subject_type = 'workspace' OR (subject_type = 'actor' AND subject_id = ?) OR (subject_type = 'role' AND subject_id = ?))`)
    .bind(input.orgId, input.employeeId, input.employeeVersion, input.actorId, membership.role).all<GrantRow>();
  const grants = (rows.results ?? []).map(grantFromRow).filter((row): row is EmployeeToolGrantRecord => row !== null);
  return {
    role: membership.role,
    workspaceCapabilityIds: [...new Set(grants.filter((grant) => grant.subjectType === "workspace").map((grant) => grant.capabilityId))],
    actorCapabilityIds: [...new Set(grants.filter((grant) => grant.subjectType === "actor").map((grant) => grant.capabilityId))],
    roleCapabilityIds: [...new Set(grants.filter((grant) => grant.subjectType === "role").map((grant) => grant.capabilityId))],
    employeeGrants: grants,
  };
}

/** Resolve the one current membership frozen by a policy write, if unique. */
export async function resolveCurrentEmployeeToolMembership(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; employeeVersion: number },
): Promise<{ actorId: string; role: EmployeeRole } | null> {
  const rows = await env.AGENT_AUDIT.prepare(`SELECT actor_id, role FROM employee_tool_memberships
    WHERE org_id = ? AND employee_id = ? AND employee_version = ? LIMIT 2`)
    .bind(input.orgId, input.employeeId, input.employeeVersion).all<{ actor_id: string; role: string }>();
  if (rows.results?.length !== 1) return null;
  const row = rows.results[0]!;
  if (typeof row.actor_id !== "string" || !row.actor_id || !isEmployeeRole(row.role)) return null;
  return { actorId: row.actor_id, role: row.role };
}

export async function listEmployeeToolGrantRecords(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; employeeVersion?: number },
): Promise<EmployeeToolGrantRecord[]> {
  const query = input.employeeVersion === undefined
    ? `SELECT * FROM employee_tool_grants WHERE org_id = ? AND employee_id = ? ORDER BY employee_version DESC, subject_type, subject_id, capability_id, resource_id LIMIT 500`
    : `SELECT * FROM employee_tool_grants WHERE org_id = ? AND employee_id = ? AND employee_version = ? ORDER BY subject_type, subject_id, capability_id, resource_id LIMIT 500`;
  const rows = input.employeeVersion === undefined
    ? await env.AGENT_AUDIT.prepare(query).bind(input.orgId, input.employeeId).all<GrantRow>()
    : await env.AGENT_AUDIT.prepare(query).bind(input.orgId, input.employeeId, input.employeeVersion).all<GrantRow>();
  return (rows.results ?? []).map(grantFromRow).filter((item): item is EmployeeToolGrantRecord => item !== null);
}

export async function resolveEmployeeConnectionGrant(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; employeeVersion: number; actorId: string; capabilityId: string; resourceId: string },
): Promise<ConnectionGrant | null> {
  const policy = await resolveEmployeeToolPolicy(env, input);
  if (!policy) return null;
  for (const subjectType of ["workspace", "actor", "role"] as const) {
    if (!policy.employeeGrants.some((grant) => grant.subjectType === subjectType &&
      grant.capabilityId === input.capabilityId && grant.resourceId === input.resourceId && grant.lifecycle === "active")) return null;
  }
  const consistent = policy.employeeGrants.filter((grant) => grant.capabilityId === input.capabilityId && grant.resourceId === input.resourceId && grant.lifecycle === "active");
  if (consistent.length !== 3 || new Set(consistent.map((grant) => `${grant.connectionId}\u0000${grant.accountId ?? ""}\u0000${grant.policyVersion}\u0000${grant.generation}`)).size !== 1) return null;
  const row = await env.AGENT_AUDIT.prepare(`SELECT * FROM employee_tool_grants
    WHERE org_id = ? AND employee_id = ? AND employee_version = ? AND subject_type = 'actor' AND subject_id = ?
      AND capability_id = ? AND resource_id = ? AND lifecycle = 'active' LIMIT 1`)
    .bind(input.orgId, input.employeeId, input.employeeVersion, input.actorId, input.capabilityId, input.resourceId).first<GrantRow>();
  if (!row) return null;
  const grant = grantFromRow(row);
  if (!grant) return null;
  if (grant.providerScopes.length !== 0) return null;
  return {
    connectionId: grant.connectionId,
    owner: { type: "user", userId: input.actorId, workspaceId: input.orgId },
    lifecycle: grant.lifecycle,
    verification: "configured",
    capability: { kind: "mcp", id: grant.capabilityId },
    providerScopes: [], allowedResources: [grant.resourceId],
    ...(grant.accountId ? { accountId: grant.accountId } : {}),
    policyVersion: grant.policyVersion, generation: grant.generation,
  };
}

function grantFromRow(row: GrantRow): EmployeeToolGrantRecord | null {
  let providerScopes: unknown;
  try { providerScopes = JSON.parse(row.provider_scopes_json); } catch { return null; }
  if (
    typeof row.org_id !== "string" || typeof row.employee_id !== "string" || !Number.isSafeInteger(row.employee_version) ||
    (row.subject_type !== "workspace" && row.subject_type !== "actor" && row.subject_type !== "role") ||
    typeof row.subject_id !== "string" || typeof row.capability_id !== "string" ||
    typeof row.connection_id !== "string" || typeof row.resource_id !== "string" ||
    (row.lifecycle !== "active" && row.lifecycle !== "revoked" && row.lifecycle !== "expired") ||
    !Array.isArray(providerScopes) || !providerScopes.every((value) => typeof value === "string") ||
    typeof row.policy_version !== "string" || !Number.isSafeInteger(row.generation) ||
    typeof row.created_by !== "string" || !Number.isSafeInteger(row.updated_at)
  ) return null;
  return {
    orgId: row.org_id, employeeId: row.employee_id, employeeVersion: row.employee_version,
    subjectType: row.subject_type, subjectId: row.subject_id, capabilityId: row.capability_id,
    connectionId: row.connection_id, resourceId: row.resource_id, lifecycle: row.lifecycle,
    providerScopes, ...(row.account_id ? { accountId: row.account_id } : {}),
    policyVersion: row.policy_version, generation: row.generation, createdBy: row.created_by, updatedAt: row.updated_at,
  };
}

function isEmployeeRole(value: unknown): value is EmployeeRole {
  return value === "owner" || value === "admin" || value === "operator" || value === "member" || value === "viewer";
}

function approvalFromRow(row: Record<string, unknown>): EmployeeApprovalRecord | null {
  let capabilityKind: CapabilityRef["kind"];
  let payload: unknown;
  try { payload = JSON.parse(String(row.payload_json)); } catch { return null; }
  const kind = row.capability_kind;
  if (kind !== "connector" && kind !== "skill" && kind !== "mcp") return null;
  capabilityKind = kind;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const status = row.status;
  if (status !== "pending" && status !== "approved" && status !== "denied" && status !== "expired") return null;
  const executionContextId = row.execution_context_id;
  if (executionContextId !== null && executionContextId !== undefined &&
      (typeof executionContextId !== "string" || !executionContextId || executionContextId.length > 200 || hasControlCharacters(executionContextId))) return null;
  let employeeContext: EmployeeExternalMcpApprovalContext | undefined;
  if (row.employee_context_json !== undefined && row.employee_context_json !== null) {
    let value: unknown;
    try { value = JSON.parse(String(row.employee_context_json)); } catch { return null; }
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const context = value as Record<string, unknown>;
    if (context.orgId !== row.org_id || context.actorId !== row.actor_id ||
      typeof context.employeeId !== "string" || !context.employeeId || !Number.isSafeInteger(context.employeeVersion) || Number(context.employeeVersion) < 1 ||
      typeof context.executionContextId !== "string" || !context.executionContextId || context.executionContextId.length > 200 ||
      typeof context.capabilityId !== "string" || !/^mcp:shiba:ext_[a-f0-9]{12}_[a-f0-9]{16}$/.test(context.capabilityId) ||
      typeof context.schemaVersion !== "string" || !/^[a-f0-9]{64}$/.test(context.schemaVersion) ||
      typeof context.resourceArgument !== "string" || !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(context.resourceArgument) ||
      !Array.isArray(context.resourceIds) || context.resourceIds.length !== 1 || context.resourceIds.some((id) => typeof id !== "string" || !id.trim() || id.length > 200)) return null;
    employeeContext = context as unknown as EmployeeExternalMcpApprovalContext;
  }
  return {
    approvalId: String(row.approval_id), orgId: String(row.org_id), employeeId: String(row.employee_id),
    employeeVersion: Number(row.employee_version), actorId: String(row.actor_id),
    ...(typeof executionContextId === "string" ? { executionContextId } : {}),
    ...(employeeContext ? { employeeContext } : {}),
    ...(typeof row.consumed_at === "number" ? { consumedAt: row.consumed_at } : {}),
    ...(typeof row.consumed_invocation_id === "string" ? { consumedInvocationId: row.consumed_invocation_id } : {}),
    connectionId: String(row.connection_id),
    connectionGeneration: Number(row.connection_generation), capability: { kind: capabilityKind, id: String(row.capability_id) },
    action: String(row.action), ...(typeof row.resource_id === "string" ? { resourceId: row.resource_id } : {}),
    ...(typeof row.account_id === "string" ? { accountId: row.account_id } : {}), argumentDigest: String(row.argument_digest),
    payload: payload as Record<string, unknown>, policyVersion: String(row.policy_version), status,
    createdAt: Number(row.created_at), expiresAt: Number(row.expires_at),
    ...(typeof row.decided_by === "string" ? { decidedBy: row.decided_by } : {}),
    ...(typeof row.decided_at === "number" ? { decidedAt: row.decided_at } : {}),
    ...(typeof row.decision_owner_account_id === "string" ? { decisionOwnerAccountId: row.decision_owner_account_id } : {}),
    ...(typeof row.level_at_decision === "string" ? { levelAtDecision: row.level_at_decision } : {}),
    ...(typeof row.level_at_execution === "string" ? { levelAtExecution: row.level_at_execution } : {}),
  };
}

const APPROVAL_SELECT = `SELECT * FROM employee_tool_approvals`;

export async function requestEmployeeActionApproval(
  env: AuditEnv,
  input: Omit<EmployeeApprovalRecord, "approvalId" | "status" | "createdAt" | "decidedBy" | "decidedAt"> & { now?: number; readRequestId?: string },
): Promise<EmployeeApprovalRecord> {
  const now = input.now ?? Date.now();
  const approvalId = `eap-${randomHex(16)}`;
  await env.AGENT_AUDIT.prepare(`INSERT OR IGNORE INTO employee_tool_approvals
    (approval_id, org_id, employee_id, employee_version, actor_id, execution_context_id, connection_id, connection_generation,
     capability_kind, capability_id, action, resource_id, account_id, argument_digest, payload_json,
     policy_version, status, created_at, expires_at, employee_context_json, read_request_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`)
    .bind(approvalId, input.orgId, input.employeeId, input.employeeVersion, input.actorId, input.executionContextId ?? null, input.connectionId,
      input.connectionGeneration, input.capability.kind, input.capability.id, input.action, input.resourceId ?? null,
      input.accountId ?? null, input.argumentDigest, JSON.stringify(input.payload), input.policyVersion, now, input.expiresAt,
      input.employeeContext ? JSON.stringify(input.employeeContext) : null, input.readRequestId ?? "").run();
  const row = await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT}
    WHERE org_id = ? AND employee_id = ? AND employee_version = ? AND actor_id = ? AND execution_context_id IS ? AND capability_id = ? AND action = ?
      AND argument_digest = ? AND resource_id IS ? AND connection_generation = ? AND read_request_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`)
    .bind(input.orgId, input.employeeId, input.employeeVersion, input.actorId, input.executionContextId ?? null, input.capability.id,
      input.action, input.argumentDigest, input.resourceId ?? null, input.connectionGeneration, input.readRequestId ?? "").first<Record<string, unknown>>();
  const result = row && approvalFromRow(row);
  if (!result) throw new Error("Could not persist employee action approval.");
  return result;
}

export async function getEmployeeActionApproval(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; approvalId: string; actorId?: string; now?: number },
): Promise<EmployeeApprovalRecord | null> {
  const row = await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT} WHERE org_id = ? AND employee_id = ? AND approval_id = ?${input.actorId ? " AND actor_id = ?" : ""} LIMIT 1`)
    .bind(input.orgId, input.employeeId, input.approvalId, ...(input.actorId ? [input.actorId] : [])).first<Record<string, unknown>>();
  const approval = row && approvalFromRow(row);
  if (!approval) return null;
  const now = input.now ?? Date.now();
  if (approval.status === "pending" && now >= approval.expiresAt) {
    await env.AGENT_AUDIT.prepare(`UPDATE employee_tool_approvals SET status = 'expired' WHERE approval_id = ? AND status = 'pending'`).bind(approval.approvalId).run();
    return { ...approval, status: "expired" };
  }
  if (approval.status === "approved" && now >= approval.expiresAt) {
    const expired = await expireUnusedEmployeeActionApproval(env, {
      approvalId: approval.approvalId, orgId: approval.orgId, principal: approval.actorId,
      ...(input.now !== undefined ? { now: input.now } : {}),
    });
    if (expired) return { ...approval, status: "expired" };
    // If the atomic expiration lost to a concurrent dispatch, the durable
    // idempotency receipt owns the outcome. Keep approved so the caller can
    // retrieve that receipt; never create a fresh approval and new write key.
    const current = await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT} WHERE approval_id = ? LIMIT 1`)
      .bind(approval.approvalId).first<Record<string, unknown>>();
    return current ? approvalFromRow(current) : approval;
  }
  return approval;
}

export async function findEmployeeActionApproval(
  env: AuditEnv,
  input: {
    orgId: string; employeeId: string; employeeVersion: number; actorId: string;
    capabilityId: string; action: string; argumentDigest: string; resourceId: string;
    connectionGeneration: number; executionContextId?: string; now?: number; readRequestId?: string;
  },
): Promise<EmployeeApprovalRecord | null> {
  const row = await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT}
    WHERE org_id = ? AND employee_id = ? AND employee_version = ? AND actor_id = ? AND IFNULL(execution_context_id, '') = ? AND capability_id = ?
      AND action = ? AND argument_digest = ? AND resource_id = ? AND connection_generation = ? AND read_request_id = ?
    ORDER BY created_at DESC LIMIT 1`)
    .bind(input.orgId, input.employeeId, input.employeeVersion, input.actorId, input.executionContextId ?? "", input.capabilityId,
      input.action, input.argumentDigest, input.resourceId, input.connectionGeneration, input.readRequestId ?? "").first<Record<string, unknown>>();
  if (!row) return null;
  const approval = approvalFromRow(row);
  if (!approval) return null;
  const now = input.now ?? Date.now();
  if (approval.status === "pending" && now >= approval.expiresAt) {
    await env.AGENT_AUDIT.prepare(`UPDATE employee_tool_approvals SET status = 'expired' WHERE approval_id = ? AND status = 'pending'`).bind(approval.approvalId).run();
    return { ...approval, status: "expired" };
  }
  if (approval.status === "approved" && now >= approval.expiresAt) {
    const expired = await expireUnusedEmployeeActionApproval(env, {
      approvalId: approval.approvalId, orgId: approval.orgId, principal: approval.actorId,
      ...(input.now !== undefined ? { now: input.now } : {}),
    });
    if (expired) return { ...approval, status: "expired" };
    const current = await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT} WHERE approval_id = ? LIMIT 1`)
      .bind(approval.approvalId).first<Record<string, unknown>>();
    return current ? approvalFromRow(current) : approval;
  }
  return approval;
}

/** One approved request that did not run yet, as the exact tool call that uses it. */
export interface ApprovedEmployeeCall { tool: string; input: Record<string, unknown> }

/**
 * A turn ends when a tool asks for approval, so the person decides after it. Their next turn in the same conversation
 * takes over the open approvals and learns the exact calls. Payload, person, version, expiry and single use stay the same.
 */
export async function takeOverEmployeeActionApprovals(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; employeeVersion: number; actorId: string; executionId: string; earlierExecutionIds: string[]; delegationContextId: string; now?: number },
): Promise<ApprovedEmployeeCall[]> {
  const now = input.now ?? Date.now();
  const open = `org_id = ? AND employee_id = ? AND employee_version = ? AND actor_id = ? AND expires_at > ?
    AND consumed_at IS NULL AND consumed_invocation_id IS NULL AND employee_context_json IS NULL`;
  const bindings = [input.orgId, input.employeeId, input.employeeVersion, input.actorId, now];
  await env.AGENT_AUDIT.prepare(`UPDATE OR IGNORE employee_tool_approvals SET execution_context_id = ?
    WHERE ${open} AND status IN ('pending', 'approved') AND execution_context_id IN (SELECT value FROM json_each(?))`)
    .bind(input.executionId, ...bindings, JSON.stringify(input.earlierExecutionIds)).run();
  const rows = await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT}
    WHERE ${open} AND status = 'approved' AND execution_context_id IN (?, ?) ORDER BY created_at LIMIT 5`)
    .bind(...bindings, input.executionId, input.delegationContextId).all<Record<string, unknown>>();
  return (rows.results ?? []).flatMap((row): ApprovedEmployeeCall[] => {
    const approval = approvalFromRow(row);
    if (!approval) return [];
    const { action, payload } = approval;
    if (payload.kind === "employee_delegation") {
      const target = payload.target as { employeeId: string; name: string };
      return [{ tool: action, input: { description: `${target.name} (${target.employeeId})`, task: payload.task,
        ...(payload.context === null ? {} : { context: payload.context }), permissions: payload.permissions } }];
    }
    if (payload.kind === "custom_api_request") return [{ tool: "tool_call", input: { name: payload.tool, args: payload.args } }];
    return [{ tool: "employee_tool_call", input: { tool: action, args: payload, ...(row.read_request_id ? { readRequestId: row.read_request_id } : {}) } }];
  });
}

/** Requests that this turn made and that wait for a person. A request that an earlier turn made keeps its earlier card. */
export async function waitingTurnApprovals(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; executionId: string; since: number },
): Promise<EmployeeApprovalRecord[]> {
  const rows = await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT} WHERE org_id = ? AND employee_id = ? AND execution_context_id = ?
    AND status = 'pending' AND employee_context_json IS NULL AND created_at >= ? AND expires_at > ? ORDER BY created_at LIMIT 5`)
    .bind(input.orgId, input.employeeId, input.executionId, input.since, Date.now()).all<Record<string, unknown>>();
  return (rows.results ?? []).map(approvalFromRow).filter((item): item is EmployeeApprovalRecord => item !== null);
}

export async function listEmployeeActionApprovals(
  env: AuditEnv,
  input: { orgId: string; status?: EmployeeApprovalRecord["status"]; decided?: boolean; limit?: number },
): Promise<EmployeeApprovalRecord[]> {
  const limit = Math.max(1, Math.min(50, input.limit ?? 20));
  const rows = input.decided
    ? await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT} WHERE org_id = ? AND decided_at IS NOT NULL ORDER BY decided_at DESC LIMIT ?`)
      .bind(input.orgId, limit).all<Record<string, unknown>>()
    : input.status
    ? await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT} WHERE org_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?`)
      .bind(input.orgId, input.status, limit).all<Record<string, unknown>>()
    : await env.AGENT_AUDIT.prepare(`${APPROVAL_SELECT} WHERE org_id = ? ORDER BY created_at DESC LIMIT ?`)
      .bind(input.orgId, limit).all<Record<string, unknown>>();
  return (rows.results ?? []).map(approvalFromRow).filter((item): item is EmployeeApprovalRecord => item !== null);
}

export async function decideEmployeeActionApproval(
  env: AuditEnv,
  input: { orgId: string; employeeId: string; approvalId: string; approved: boolean; decidedBy: string; now?: number; requirePendingTransition?: boolean; decisionOwnerAccountId?: string; standingCapabilityId?: string },
): Promise<EmployeeApprovalRecord | null> {
  const now = input.now ?? Date.now();
  const currentLevel = `(SELECT level FROM employee_tool_levels AS levels
    WHERE levels.org_id = employee_tool_approvals.org_id AND levels.employee_id = employee_tool_approvals.employee_id
      AND levels.capability_id = employee_tool_approvals.capability_id)`;
  const decision = env.AGENT_AUDIT.prepare(`UPDATE employee_tool_approvals
    SET status = ?, decided_by = ?, decided_at = ?, decision_owner_account_id = ?,
      level_at_decision = CASE WHEN capability_kind = 'mcp' AND employee_context_json IS NULL THEN COALESCE(${currentLevel}, 'ask') END
    WHERE org_id = ? AND employee_id = ? AND approval_id = ? AND status = 'pending' AND expires_at > ?
      AND (capability_kind != 'mcp' OR employee_context_json IS NOT NULL OR COALESCE(${currentLevel}, 'ask') != 'off')
      AND (capability_kind != 'mcp' OR capability_id != ('mcp:shiba:' || action)
        OR (account_id IS NULL AND action NOT IN ('gmail_read', 'integrations.search_actions', 'integrations.execute'))
        OR (account_id IS NOT NULL AND account_id = ?))
      AND (? IS NULL OR (capability_id = ? AND COALESCE(${currentLevel}, 'ask') = 'ask'))`)
    .bind(input.approved ? "approved" : "denied", input.decidedBy, now, input.decisionOwnerAccountId ?? null,
      input.orgId, input.employeeId, input.approvalId, now, input.decisionOwnerAccountId ?? null,
      input.standingCapabilityId ?? null, input.standingCapabilityId ?? null);
  const updated = input.approved && input.standingCapabilityId
    ? (await env.AGENT_AUDIT.batch([
      decision,
      // A tool on its default Ask has no stored level yet, so this inserts one.
      env.AGENT_AUDIT.prepare(`INSERT INTO employee_tool_levels (org_id, employee_id, capability_id, level, set_by, updated_at)
        SELECT ?, ?, ?, 'auto', ?, ? WHERE changes() = 1
        ON CONFLICT(org_id, employee_id, capability_id) DO UPDATE SET level = excluded.level, set_by = excluded.set_by, updated_at = excluded.updated_at,
          previous_level = NULL, undo_token = NULL, undo_expires_at = NULL`)
        .bind(input.orgId, input.employeeId, input.standingCapabilityId, input.decidedBy, now),
    ]))[0]!
    : await decision.run();
  if (input.requirePendingTransition && updated.meta.changes !== 1) return null;
  return getEmployeeActionApproval(env, { orgId: input.orgId, employeeId: input.employeeId, approvalId: input.approvalId, now });
}

export function asEmployeeActionApproval(record: EmployeeApprovalRecord): EmployeeActionApproval | null {
  if (record.status !== "approved") return null;
  return {
    approvalId: record.approvalId, approved: true, approvedAt: record.decidedAt ?? record.createdAt,
    principalUserId: record.actorId, workspaceId: record.orgId, connectionId: record.connectionId,
    connectionGeneration: record.connectionGeneration, capability: record.capability, action: record.action,
    ...(record.resourceId ? { resourceId: record.resourceId } : {}), ...(record.accountId ? { accountId: record.accountId } : {}),
    argumentDigest: record.argumentDigest, policyVersion: record.policyVersion, expiresAt: record.expiresAt,
    employeeId: record.employeeId, employeeVersion: record.employeeVersion,
    ...(record.executionContextId ? { executionContextId: record.executionContextId } : {}),
  };
}
