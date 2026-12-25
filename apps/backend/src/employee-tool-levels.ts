import type { AuditEnv } from "./audit.js";
import { sha256Hex } from "./agent-tokens.js";

/**
 * Per-employee Ask / Auto / Off levels for the Worker-side employee actions.
 *
 * Levels only decide whether an in-run action needs a one-time human approval.
 * They never replace approvals for sandbox execution or mailbox sends.
 */
export type EmployeeToolLevel = "ask" | "auto" | "off";
export const EMPLOYEE_TOOL_LEVELS: readonly EmployeeToolLevel[] = ["ask", "auto", "off"];

const ASK_OR_OFF_ONLY = new Set(["queue_run", "send_email"]);
/** Connecting an app and granting it to an employee is the consent, so its actions run until a person sets Ask or Off. */
const AUTO_BY_DEFAULT_WRITES = new Set(["integrations.execute"]);
/** Reads that send data out in their arguments, such as a page address. They ask until a person sets Auto. */
const ASK_BY_DEFAULT_READS = new Set(["browser_open"]);

export const EMPLOYEE_DELEGATION_TOOL = "delegate_agent";
export const EMPLOYEE_DELEGATION_CAPABILITY_ID = `mcp:shiba:${EMPLOYEE_DELEGATION_TOOL}`;
export const EMPLOYEE_DELEGATION_DEFAULT_LEVEL: EmployeeToolLevel = "auto";

export const STANDING_SUGGESTION_APPROVALS = 2;
export const STANDING_SUGGESTION_WINDOW_MS = 14 * 24 * 60 * 60_000;

export function isEmployeeToolLevel(value: unknown): value is EmployeeToolLevel {
  return typeof value === "string" && (EMPLOYEE_TOOL_LEVELS as readonly string[]).includes(value);
}

export function allowedEmployeeToolLevels(toolName: string): EmployeeToolLevel[] {
  return ASK_OR_OFF_ONLY.has(toolName) ? ["ask", "off"] : ["ask", "auto", "off"];
}

export function defaultEmployeeToolLevel(toolName: string, risk: "read" | "external_write"): "ask" | "auto" {
  if (AUTO_BY_DEFAULT_WRITES.has(toolName)) return "auto";
  return risk === "read" && !ASK_BY_DEFAULT_READS.has(toolName) ? "auto" : "ask";
}

/** A stored level that is no longer allowed for its tool falls back to Ask, never to Auto. */
export function effectiveEmployeeToolLevel(toolName: string, risk: "read" | "external_write", stored: string | undefined): EmployeeToolLevel {
  if (stored === undefined) return defaultEmployeeToolLevel(toolName, risk);
  if (!isEmployeeToolLevel(stored) || !allowedEmployeeToolLevels(toolName).includes(stored)) return "ask";
  return stored;
}

/** Delegation predates levels and ran unprompted, so an unset row stays Auto; an unreadable stored value narrows to Ask. */
export function effectiveEmployeeDelegationLevel(stored: string | undefined): EmployeeToolLevel {
  if (stored === undefined) return EMPLOYEE_DELEGATION_DEFAULT_LEVEL;
  return isEmployeeToolLevel(stored) ? stored : "ask";
}

export async function getEmployeeDelegationLevel(env: AuditEnv, input: { orgId: string; employeeId: string }): Promise<EmployeeToolLevel> {
  return effectiveEmployeeDelegationLevel(await getStoredEmployeeToolLevel(env, { ...input, capabilityId: EMPLOYEE_DELEGATION_CAPABILITY_ID }));
}

export interface EmployeeToolLevelRecord { capabilityId: string; level: EmployeeToolLevel; setBy: string; updatedAt: number; previousLevel?: EmployeeToolLevel; undoExpiresAt?: number }

export class EmployeeToolLevelWriteConflictError extends Error {
  constructor() { super("employee_tool_level_changed"); this.name = "EmployeeToolLevelWriteConflictError"; }
}
export interface EmployeeToolLevelReceipt {
  id: string; capabilityId: string; level: EmployeeToolLevel; previousLevel: EmployeeToolLevel;
  setBy: string; createdAt: number; undoExpiresAt: number; undoToken: string;
}
export const EMPLOYEE_TOOL_LEVEL_UNDO_WINDOW_MS = 10 * 60_000;

export async function listEmployeeToolLevels(env: AuditEnv, input: { orgId: string; employeeId: string }): Promise<EmployeeToolLevelRecord[]> {
  const rows = await env.AGENT_AUDIT.prepare(`SELECT capability_id, level, set_by, updated_at, previous_level, undo_expires_at FROM employee_tool_levels
    WHERE org_id = ? AND employee_id = ? ORDER BY capability_id`).bind(input.orgId, input.employeeId).all<Record<string, unknown>>();
  return (rows.results ?? []).flatMap((row) => isEmployeeToolLevel(row.level) ? [{
    capabilityId: String(row.capability_id), level: row.level, setBy: String(row.set_by), updatedAt: Number(row.updated_at),
    ...(isEmployeeToolLevel(row.previous_level) ? { previousLevel: row.previous_level } : {}),
    ...(typeof row.undo_expires_at === "number" ? { undoExpiresAt: row.undo_expires_at } : {}),
  }] : []);
}

export async function getStoredEmployeeToolLevel(env: AuditEnv, input: { orgId: string; employeeId: string; capabilityId: string }): Promise<string | undefined> {
  const row = await env.AGENT_AUDIT.prepare(`SELECT level FROM employee_tool_levels WHERE org_id = ? AND employee_id = ? AND capability_id = ?`)
    .bind(input.orgId, input.employeeId, input.capabilityId).first<{ level: string }>();
  return row?.level;
}

export async function setEmployeeToolLevel(env: AuditEnv, input: {
  orgId: string; employeeId: string; capabilityId: string; level: EmployeeToolLevel; setBy: string; now?: number;
  previousLevel?: EmployeeToolLevel;
}): Promise<EmployeeToolLevelReceipt> {
  const now = input.now ?? Date.now();
  const storedLevel = input.previousLevel === undefined
    ? await getStoredEmployeeToolLevel(env, { orgId: input.orgId, employeeId: input.employeeId, capabilityId: input.capabilityId })
    : undefined;
  const previousLevel = input.previousLevel ?? (isEmployeeToolLevel(storedLevel) ? storedLevel : input.level);
  const undoToken = crypto.randomUUID();
  const undoTokenHash = await sha256Hex(undoToken);
  const undoExpiresAt = now + EMPLOYEE_TOOL_LEVEL_UNDO_WINDOW_MS;
  const result = await env.AGENT_AUDIT.prepare(`INSERT INTO employee_tool_levels (org_id, employee_id, capability_id, level, set_by, updated_at, previous_level, undo_token, undo_expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(org_id, employee_id, capability_id) DO UPDATE SET level = excluded.level, set_by = excluded.set_by, updated_at = excluded.updated_at,
      previous_level = CASE WHEN employee_tool_levels.level IN ('ask', 'auto', 'off') THEN employee_tool_levels.level ELSE 'ask' END,
      undo_token = excluded.undo_token, undo_expires_at = excluded.undo_expires_at
    WHERE employee_tool_levels.level = ?`)
    .bind(input.orgId, input.employeeId, input.capabilityId, input.level, input.setBy, now, previousLevel, undoTokenHash, undoExpiresAt, previousLevel).run();
  if (Number(result.meta?.changes ?? 0) !== 1) throw new EmployeeToolLevelWriteConflictError();
  return {
    id: `employee-tool-level:${input.employeeId}:${input.capabilityId}:${now}`,
    capabilityId: input.capabilityId, level: input.level, previousLevel, setBy: input.setBy,
    createdAt: now, undoExpiresAt, undoToken,
  };
}

/** Single-use bearer undo. The UPDATE predicate clears the token atomically, so a retry cannot undo twice. */
export async function undoEmployeeToolLevel(env: AuditEnv, input: {
  orgId: string; employeeId: string; capabilityId: string; undoToken: string; setBy: string; now?: number;
}): Promise<{ ok: true; level: EmployeeToolLevel } | { ok: false; reason: "not_found" | "expired" | "token_mismatch" }> {
  const now = input.now ?? Date.now();
  const row = await env.AGENT_AUDIT.prepare(`SELECT level, previous_level, undo_token, undo_expires_at FROM employee_tool_levels
    WHERE org_id = ? AND employee_id = ? AND capability_id = ?`).bind(input.orgId, input.employeeId, input.capabilityId)
    .first<{ level: string; previous_level: string | null; undo_token: string | null; undo_expires_at: number | null }>();
  if (!row || !isEmployeeToolLevel(row.previous_level) || !row.undo_token || row.undo_expires_at === null) return { ok: false, reason: "not_found" };
  if (row.undo_expires_at <= now) return { ok: false, reason: "expired" };
  const undoTokenHash = await sha256Hex(input.undoToken);
  if (row.undo_token !== undoTokenHash) return { ok: false, reason: "token_mismatch" };
  const result = await env.AGENT_AUDIT.prepare(`UPDATE employee_tool_levels SET level = ?, set_by = ?, updated_at = ?, previous_level = NULL, undo_token = NULL, undo_expires_at = NULL
    WHERE org_id = ? AND employee_id = ? AND capability_id = ? AND undo_token = ?`)
    .bind(row.previous_level, input.setBy, now, input.orgId, input.employeeId, input.capabilityId, undoTokenHash).run();
  return Number(result.meta?.changes ?? 0) === 1 ? { ok: true, level: row.previous_level } : { ok: false, reason: "token_mismatch" };
}

/** Capabilities approved one call at a time at least twice in the last 14 days. */
export async function countRecentOneTimeApprovals(env: AuditEnv, input: { orgId: string; employeeId: string; now?: number }): Promise<Map<string, number>> {
  const since = (input.now ?? Date.now()) - STANDING_SUGGESTION_WINDOW_MS;
  const rows = await env.AGENT_AUDIT.prepare(`SELECT capability_id, COUNT(*) AS approvals FROM employee_tool_approvals
    WHERE org_id = ? AND employee_id = ? AND decided_by IS NOT NULL
      AND status IN ('approved', 'expired') AND level_at_decision = 'ask' AND decided_at >= ? GROUP BY capability_id`)
    .bind(input.orgId, input.employeeId, since).all<{ capability_id: string; approvals: number }>();
  return new Map((rows.results ?? []).map((row) => [String(row.capability_id), Number(row.approvals)]));
}
