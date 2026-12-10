import { sha256Hex } from "./agent-tokens.js";
import type { AuditEnv } from "./audit.js";
import { EMPLOYEE_DELEGATION_CAPABILITY_ID, EMPLOYEE_DELEGATION_TOOL } from "./employee-tool-levels.js";
import {
  findEmployeeActionApproval,
  requestEmployeeActionApproval,
  type EmployeeApprovalRecord,
} from "./employee-tool-store.js";

export const EMPLOYEE_DELEGATION_APPROVAL_TTL_MS = 15 * 60_000;
export const EMPLOYEE_DELEGATION_REJECTION_COOLDOWN_MS = 10 * 60_000;
const DELEGATION_CONNECTION_ID = "employee-delegation";
const DELEGATION_POLICY_VERSION = "delegation:1";

/** Everything the person approves. A change to any field is a different request and needs its own approval. */
export interface EmployeeDelegationRequest {
  orgId: string;
  actorId: string;
  conversationId: string;
  asker: { employeeId: string; employeeVersion: number };
  target: { employeeId: string; employeeVersion: number; name: string };
  task: string;
  context: string | null;
  permissions: string[];
  resourceCeiling: Record<string, string[]>;
  levelCeiling: Record<string, string>;
}

function sortedRecord<T>(record: Record<string, T>, normalize: (value: T) => T): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([key, value]) => [key, normalize(value)]));
}

export function delegationApprovalContext(conversationId: string): string {
  return `delegation:${conversationId}`;
}

export function isEmployeeDelegationApproval(record: Pick<EmployeeApprovalRecord, "capability" | "action">): boolean {
  return record.capability.id === EMPLOYEE_DELEGATION_CAPABILITY_ID && record.action === EMPLOYEE_DELEGATION_TOOL;
}

function approvalPayload(request: EmployeeDelegationRequest): Record<string, unknown> {
  return {
    kind: "employee_delegation",
    asker: request.asker,
    target: request.target,
    task: request.task,
    context: request.context,
    permissions: [...request.permissions].sort(),
    resourceCeiling: sortedRecord(request.resourceCeiling, (resources) => [...resources].sort()),
    levelCeiling: sortedRecord(request.levelCeiling, (level) => level),
  };
}

export interface EmployeeDelegationApprovalState {
  state: "approved" | "pending" | "denied";
  approvalId: string;
}

/**
 * Looks up the approval for one exact request and opens a pending one when none is live.
 * An expired record is never reused. A rejected request is not asked again for the cooldown, so a model
 * cannot make a person reject the same request repeatedly; a changed request is a different request.
 */
export async function resolveEmployeeDelegationApproval(env: AuditEnv, request: EmployeeDelegationRequest, now = Date.now()): Promise<EmployeeDelegationApprovalState> {
  const payload = approvalPayload(request);
  const argumentDigest = await sha256Hex(JSON.stringify(payload));
  const executionContextId = delegationApprovalContext(request.conversationId);
  const saved = await findEmployeeActionApproval(env, {
    orgId: request.orgId, employeeId: request.asker.employeeId, employeeVersion: request.asker.employeeVersion, actorId: request.actorId,
    capabilityId: EMPLOYEE_DELEGATION_CAPABILITY_ID, action: EMPLOYEE_DELEGATION_TOOL, argumentDigest,
    resourceId: request.target.employeeId, connectionGeneration: 0, executionContextId, now,
  });
  if (saved?.status === "approved" && saved.decidedBy === request.actorId) return { state: "approved", approvalId: saved.approvalId };
  if (saved?.status === "pending") return { state: "pending", approvalId: saved.approvalId };
  if (saved?.status === "denied" && saved.decidedAt !== undefined && now - saved.decidedAt < EMPLOYEE_DELEGATION_REJECTION_COOLDOWN_MS) return { state: "denied", approvalId: saved.approvalId };
  const opened = await requestEmployeeActionApproval(env, {
    orgId: request.orgId, employeeId: request.asker.employeeId, employeeVersion: request.asker.employeeVersion, actorId: request.actorId,
    executionContextId, connectionId: DELEGATION_CONNECTION_ID, connectionGeneration: 0,
    capability: { kind: "mcp", id: EMPLOYEE_DELEGATION_CAPABILITY_ID }, action: EMPLOYEE_DELEGATION_TOOL,
    resourceId: request.target.employeeId, argumentDigest, payload, policyVersion: DELEGATION_POLICY_VERSION,
    expiresAt: now + EMPLOYEE_DELEGATION_APPROVAL_TTL_MS, now,
  });
  const state = opened.status === "approved" && opened.decidedBy === request.actorId ? "approved" : opened.status === "denied" ? "denied" : "pending";
  return { state, approvalId: opened.approvalId };
}

/** One approval admits one child. The read_request_id rewrite frees the active-payload slot so the same request can be approved again later. */
export async function consumeEmployeeDelegationApproval(env: AuditEnv, input: { orgId: string; approvalId: string; delegationId: string; now?: number }): Promise<boolean> {
  const now = input.now ?? Date.now();
  const result = await env.AGENT_AUDIT.prepare(`UPDATE employee_tool_approvals
    SET consumed_at = ?, consumed_invocation_id = ?, level_at_execution = 'ask', read_request_id = ?
    WHERE org_id = ? AND approval_id = ? AND capability_id = ? AND status = 'approved'
      AND consumed_at IS NULL AND consumed_invocation_id IS NULL AND expires_at > ?`)
    .bind(now, input.delegationId, `consumed:${input.approvalId}`, input.orgId, input.approvalId, EMPLOYEE_DELEGATION_CAPABILITY_ID, now).run();
  return Number(result.meta?.changes ?? 0) === 1;
}
