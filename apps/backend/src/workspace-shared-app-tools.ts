/**
 * Workspace-shared app accounts for an AI employee that answers a person in chat.
 *
 * This file only finds the grants that the person holds and words the outcome.
 * Every request goes through workspace-integration-actions.ts, as the manual
 * page does, so the same checks run again right before the app is called.
 */
import type { Env } from "./env.js";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { capabilityId } from "./employee-tool-policy.js";
import { effectiveEmployeeToolLevel, listEmployeeToolLevels } from "./employee-tool-levels.js";
import { CREDENTIAL_INPUT_UNAVAILABLE, IntegrationActionInputPolicyError } from "./integrations/action-input-policy.js";
import { wrapUntrusted } from "./mailbox-store.js";
import { hashToolArgs } from "./mcp-gateway.js";
import { heldActionKind, isRepeatableAppRead, resolveAppActionRules, type AppActionRules } from "./app-action-rules.js";
import { OUTCOME_UNKNOWN } from "./mcp-integration-tools.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";
import { discoverWorkspaceActions, executeWorkspaceAction, readWorkspaceActionReceipt, requestWorkspaceAction, workspaceActionSourceGuard, type WorkspaceActionBinding, type WorkspaceChatLevel } from "./workspace-integration-actions.js";
import { WorkspaceIntegrationError, ensureWorkspaceIntegrationSchema } from "./workspace-integrations-store.js";
import { resolveWorkspaceNativeGrantTarget, type WorkspaceNativeMember } from "./workspace-native-authority.js";

const TURN_REQUEST_PREFIX = "employee-turn:";
const MAX_ARGUMENT_BYTES = 32_000;
const MAX_APPROVED_CALLS = 5;

export interface SharedApps {
  member: WorkspaceNativeMember;
  employeeId: string;
  employeeVersion: number;
  level: WorkspaceChatLevel;
  rules: AppActionRules;
  /** Trusted runtime history, never supplied by model arguments. */
  executionIds?: readonly string[];
  apps: Array<{ connectionId: string; providerKey: string; discover: boolean; execute: boolean }>;
}
interface SharedAppsInput { orgId: string; employeeId: string; employeeVersion: number; actorId: string }

async function currentNativeMember(env: Env, orgId: string, actorId: string): Promise<WorkspaceNativeMember | null> {
  const workspaceId = teamWorkspaceFromOrgId(orgId);
  const membership = workspaceId ? await getTeamWorkspaceMembership(env, workspaceId, actorId) : null;
  return membership && resolveWorkspaceNativeGrantTarget(env, membership);
}

/** The shared accounts that this person may use through this employee version. A list entry is not a permission: each use checks its grant again. */
export async function resolveSharedApps(env: Env, input: SharedAppsInput & { executionIds?: readonly string[] }): Promise<SharedApps | undefined> {
  const member = await currentNativeMember(env, input.orgId, input.actorId);
  if (!member) return undefined;
  await ensureWorkspaceIntegrationSchema(env);
  const stored = await listEmployeeToolLevels(env, input);
  const levelOf = (tool: string, risk: "read" | "external_write") =>
    effectiveEmployeeToolLevel(tool, risk, stored.find((item) => item.capabilityId === capabilityId(tool))?.level);
  const level = levelOf("integrations.execute", "external_write");
  if (level === "off") return undefined;
  // A shared account has no approval for a search, so only Auto may search.
  const maySearch = levelOf("integrations.search_actions", "read") === "auto";
  const rows = await env.AGENT_AUDIT.prepare(`SELECT c.id,c.provider_key,g.permissions_json FROM workspace_app_grants g
    JOIN workspace_app_connections c ON c.id=g.connection_id AND c.workspace_id=g.workspace_id AND c.version=g.connection_version AND c.state='active'
    WHERE g.workspace_id=? AND g.employee_id=? AND g.employee_version=? AND g.actor_id=? AND g.actor_version=? AND g.state='active' ORDER BY c.provider_key LIMIT 50`)
    .bind(member.workspaceId, input.employeeId, input.employeeVersion, member.userId, member.version).all<{ id: string; provider_key: string; permissions_json: string }>();
  return { member, employeeId: input.employeeId, employeeVersion: input.employeeVersion, level, rules: resolveAppActionRules(stored), executionIds: input.executionIds, apps: rows.results.map((row) => {
    const permissions = JSON.parse(row.permissions_json) as string[];
    return { connectionId: row.id, providerKey: row.provider_key, discover: maySearch && permissions.includes("discover"), execute: permissions.includes("execute") };
  }) };
}

export async function searchSharedApp(env: Env, shared: SharedApps, providerKey: string, query: string) {
  const app = shared.apps.find((item) => item.providerKey === providerKey && item.discover);
  return app ? (await discoverWorkspaceActions(env, shared.member, app.connectionId, shared.employeeId, shared.employeeVersion, query.slice(0, 200))).actions : [];
}

type Receipt = NonNullable<Awaited<ReturnType<typeof readWorkspaceActionReceipt>>>;

/** How a request that reached its end came out, or null while it is still open. A failure and an unknown outcome are always errors. */
function endedOutcome(receipt: Receipt | null, repeated: boolean) {
  if (!receipt) return null;
  const { approvalId, status } = receipt;
  if (status === "executing" || status === "unknown") return { ok: false, isError: true, status: "unknown_outcome", approvalId, ...OUTCOME_UNKNOWN };
  if (status === "failed") {
    return { ok: false, isError: true, status, approvalId, error: receipt.errorCode ?? "workspace_action_provider_failed",
      ...(repeated ? { guidance: "This exact action already failed. Shiba did not send it again. Tell the person, who can ask for it again." } : {}) };
  }
  if (status !== "completed") return null;
  return { ok: true, status, approvalId, ...(repeated ? { message: "This exact action already ran. Shiba did not send it again." } : {}),
    ...("result" in receipt ? { output: wrapUntrusted(JSON.stringify(receipt.result)) } : { resultHidden: "Access to this account changed, so the result is not shown." }) };
}

/** Runs the action on Auto, or asks a manager on Ask. One turn sends one exact write once, also when the turn restarts. */
export async function callSharedApp(env: Env, shared: SharedApps, input: { providerKey: string; actionId: string; arguments: Record<string, unknown>; turnId: string }, signal?: AbortSignal) {
  const app = shared.apps.find((item) => item.providerKey === input.providerKey && item.execute);
  if (!app) return notSent("workspace_connection_grant_missing");
  if (new TextEncoder().encode(JSON.stringify(input.arguments)).length > MAX_ARGUMENT_BYTES) return notSent("workspace_arguments_too_large");
  // On Auto, a kind that the employee's settings hold still waits for a manager.
  const level: WorkspaceChatLevel = heldActionKind(shared.rules, input.providerKey, input.actionId, input.arguments) ? "ask" : shared.level;
  // A clear read may repeat in one turn, so each one is a request of its own. On Ask, its approval still covers one run.
  const repeatable = level === "auto" && isRepeatableAppRead(input.providerKey, input.actionId);
  const requestId = `${TURN_REQUEST_PREFIX}${input.turnId}:${await hashToolArgs({ actionId: input.actionId, arguments: input.arguments })}${repeatable ? `:${crypto.randomUUID()}` : ""}`;
  const receiptBinding = { employeeId: shared.employeeId, employeeVersion: shared.employeeVersion, connectionId: app.connectionId };
  const earlier = endedOutcome(await readWorkspaceActionReceipt(env, shared.member, requestId, receiptBinding), true);
  if (earlier) return earlier;
  let refusal: string | undefined;
  try {
    signal?.throwIfAborted();
    const approvalId = await requestWorkspaceAction(env, shared.member, app.connectionId, { employeeId: shared.employeeId, employeeVersion: shared.employeeVersion,
      actionId: input.actionId, arguments: input.arguments, requestId }, { chatLevel: level,
        chatRequestPrefixes: [...new Set([input.turnId, ...(shared.executionIds ?? [])])].map((id) => `${TURN_REQUEST_PREFIX}${id}:`) });
    const asked = await readWorkspaceActionReceipt(env, shared.member, requestId, receiptBinding);
    if (asked?.status === "approved" || (asked?.autoLevel && asked.status === "pending")) await executeWorkspaceAction(env, shared.member, approvalId, signal, true);
  } catch (error) {
    refusal = error instanceof WorkspaceIntegrationError ? error.code
      : error instanceof IntegrationActionInputPolicyError ? CREDENTIAL_INPUT_UNAVAILABLE : "workspace_integrations_unavailable";
  }
  // The stored receipt, not the error, says if the app was called.
  const receipt = await readWorkspaceActionReceipt(env, shared.member, requestId, receiptBinding);
  const ended = endedOutcome(receipt, false);
  if (ended) return ended;
  if (refusal || !receipt) return notSent(refusal ?? "workspace_action_unavailable");
  if (receipt.status === "pending" && !receipt.expired) {
    return { ok: true, status: "pending_approval", approvalId: receipt.approvalId,
      message: "Nothing was sent. A workspace owner or admin must approve this exact request on the Apps page within 15 minutes. Tell the person that it waits, and ask them to write again after the decision." };
  }
  return notSent(receipt.status === "denied" ? "workspace_action_denied" : "workspace_action_expired");
}

function notSent(error: string) {
  return { ok: false, isError: true, status: "not_sent", error, message: error === "workspace_account_requires_inspection"
    ? "Nothing was sent. Another action on this shared account is still running, or its outcome is unknown. If this continues, an owner or admin must inspect the account."
    : "Nothing was sent." };
}

/** Requests that this turn made and that wait for a workspace owner or admin. */
export async function waitingSharedAppCalls(env: Env, workspaceId: string, turnId: string): Promise<Array<{ id: string; action: string; args: Record<string, unknown> }>> {
  await ensureWorkspaceIntegrationSchema(env);
  const prefix = `${TURN_REQUEST_PREFIX}${turnId}:`;
  const rows = await env.AGENT_AUDIT.prepare(`SELECT id,action_id,arguments_json FROM workspace_app_approvals
    WHERE workspace_id=? AND substr(request_id,1,?)=? AND status='pending' AND expires_at>?
      AND json_extract(binding_json,'$.chatLevel')='ask' ORDER BY created_at LIMIT ${MAX_APPROVED_CALLS}`)
    .bind(workspaceId, prefix.length, prefix, Date.now()).all<{ id: string; action_id: string; arguments_json: string }>();
  return rows.results.map((row) => ({ id: row.id, action: row.action_id, args: JSON.parse(row.arguments_json) as Record<string, unknown> }));
}

/** Requests of this conversation that a manager approved and that did not run yet, as the exact tool call that uses them. */
export async function approvedSharedAppCalls(env: Env, input: SharedAppsInput & { executionIds: string[] }): Promise<Array<{ tool: string; input: Record<string, unknown> }>> {
  const member = await currentNativeMember(env, input.orgId, input.actorId);
  if (!member) return [];
  await ensureWorkspaceIntegrationSchema(env);
  const from = TURN_REQUEST_PREFIX.length + 1;
  const rows = await env.AGENT_AUDIT.prepare(`SELECT action_id,arguments_json,binding_json FROM workspace_app_approvals
    WHERE workspace_id=? AND requester_id=? AND employee_id=? AND employee_version=? AND status='approved' AND expires_at>?
      AND request_id LIKE '${TURN_REQUEST_PREFIX}%' AND substr(request_id,${from},instr(substr(request_id,${from}),':')-1) IN (SELECT value FROM json_each(?))
    ORDER BY created_at LIMIT ${MAX_APPROVED_CALLS}`)
    .bind(member.workspaceId, member.userId, input.employeeId, input.employeeVersion, Date.now(), JSON.stringify(input.executionIds))
    .all<{ action_id: string; arguments_json: string; binding_json: string }>();
  const current = await Promise.all(rows.results.map(async (row) => {
    const source = workspaceActionSourceGuard(JSON.parse(row.binding_json) as WorkspaceActionBinding);
    return env.AGENT_AUDIT.prepare(`SELECT 1 AS current WHERE ${source.sql}`).bind(...source.values).first();
  }));
  return rows.results.flatMap((row, index) => current[index] ? [{ tool: "tool_call", input: { name: row.action_id, args: JSON.parse(row.arguments_json) as unknown } }] : []);
}
