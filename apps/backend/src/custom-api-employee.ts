/**
 * Custom API operations as employee tools. Each operation is one tool with its
 * own Ask/Auto/Off level in employee_tool_levels. Ask (the default) freezes the
 * exact request in employee_tool_approvals; the call runs only after the person
 * who started the session approves that request in the dashboard, and only
 * once. Auto is available for GET operations only. The credential is read and
 * attached here in the Worker; the model sees the request preview and the
 * wrapped response, never the secret.
 */
import type { CustomApiIntegration, CustomApiOperation, CustomApiRequestPreview } from "@shiba/shared";
import type { Env } from "./env.js";
import { flag } from "./config/flags.js";
import { buildCustomApiRequest, CustomApiRequestError, sendCustomApiRequest } from "./custom-api-http.js";
import { checkArguments } from "./custom-api-schema.js";
import { findCustomApiOperation, listCustomApis, readCustomApiSecret } from "./custom-api-store.js";
import { claimEmployeeActionInvocation, EMPLOYEE_ACTION_IDEMPOTENCY_PREFIX, finishCapabilityInvocation } from "./capability-invocations.js";
import { listEmployeeToolLevels, getStoredEmployeeToolLevel, isEmployeeToolLevel, type EmployeeToolLevel } from "./employee-tool-levels.js";
import { findEmployeeActionApproval, requestEmployeeActionApproval, type EmployeeApprovalRecord } from "./employee-tool-store.js";
import { hashToolArgs } from "./mcp-gateway.js";
import { wrapUntrusted } from "./mailbox-store.js";

const APPROVAL_TTL_MS = 15 * 60_000;
export const CUSTOM_API_APPROVAL_KIND = "custom_api_request";

export function isCustomApiEnabled(env: unknown): boolean {
  return flag(env, "SHIBA_CUSTOM_API") === "1";
}

/** Levels an operation may take: writes never run without a person. */
export function allowedCustomApiLevels(operation: Pick<CustomApiOperation, "method">): EmployeeToolLevel[] {
  return operation.method === "GET" ? ["ask", "auto", "off"] : ["ask", "off"];
}

/** A missing, unknown or no-longer-allowed stored level reads as Ask. */
export function effectiveCustomApiLevel(operation: Pick<CustomApiOperation, "method">, stored: string | undefined): EmployeeToolLevel {
  return isEmployeeToolLevel(stored) && allowedCustomApiLevels(operation).includes(stored) ? stored : "ask";
}

export function customApiPolicyVersion(api: Pick<CustomApiIntegration, "generation">, operation: Pick<CustomApiOperation, "version">): string {
  return `custom-api:${api.generation}:${operation.version}`;
}

export interface CustomApiEmployeeAction {
  tool: string;
  capabilityId: string;
  apiName: string;
  description: string;
  method: CustomApiOperation["method"];
  effect: "read" | "approval_required";
  inputSchema: Record<string, unknown>;
}

/** The operations an employee may see this turn: every operation not set to Off. */
export async function listCustomApiEmployeeActions(env: Env, orgId: string, employeeId: string): Promise<CustomApiEmployeeAction[]> {
  if (!isCustomApiEnabled(env) || !env.AGENT_AUDIT) return [];
  const [apis, levels] = await Promise.all([listCustomApis(env, orgId), listEmployeeToolLevels(env, { orgId, employeeId })]);
  const stored = new Map(levels.map((item) => [item.capabilityId, item.level]));
  return apis.flatMap((api) => api.operations.flatMap((operation): CustomApiEmployeeAction[] => {
    const level = effectiveCustomApiLevel(operation, stored.get(operation.capabilityId));
    if (level === "off") return [];
    return [{
      tool: operation.toolName, capabilityId: operation.capabilityId, apiName: api.name, method: operation.method,
      description: `${api.name}: ${operation.description || `${operation.method} ${operation.pathTemplate}`} (${operation.method} ${operation.pathTemplate})`,
      effect: level === "auto" && operation.method === "GET" ? "read" : "approval_required",
      inputSchema: operation.paramsSchema,
    }];
  }));
}

export interface CustomApiCallContext {
  orgId: string;
  employeeId: string;
  employeeVersion: number;
  actorId: string;
  executionContextId: string;
  fetchImpl?: typeof fetch;
}

export type CustomApiToolResult =
  | { ok: true; status: "succeeded"; result: { status: number; contentType: string; truncated: boolean; body: ReturnType<typeof wrapUntrusted> } }
  | { ok: true; status: "pending_approval"; approvalId: string; approvalSurface: "employee_tool_policy"; request: CustomApiRequestPreview; message: string }
  | { ok: true; status: "replayed"; invocationId: string; invocationStatus: string; message: string }
  | { ok: false; status: "failed"; error: string; message: string };

function failure(error: string, message: string): CustomApiToolResult {
  return { ok: false, status: "failed", error, message };
}

/** Attach the credential in the Worker, send, and wrap the response as untrusted. */
export async function sendCustomApiCall(env: Env, orgId: string, api: CustomApiIntegration, built: ReturnType<typeof buildCustomApiRequest>, fetchImpl?: typeof fetch) {
  const secret = api.authScheme === "none" ? null : await readCustomApiSecret(env, orgId, api.id);
  const response = await sendCustomApiRequest(api, built, secret, fetchImpl);
  return { status: response.status, contentType: response.contentType, truncated: response.truncated, body: wrapUntrusted(response.body) };
}

function errorCode(error: unknown): string {
  return error instanceof CustomApiRequestError ? error.code : "transport_unavailable";
}

function approvalMatches(approval: EmployeeApprovalRecord, api: CustomApiIntegration, operation: CustomApiOperation, preview: CustomApiRequestPreview): boolean {
  const payload = approval.payload;
  return approval.policyVersion === customApiPolicyVersion(api, operation) && approval.connectionId === api.id &&
    approval.accountId === api.id && approval.capability.kind === "connector" && approval.capability.id === operation.capabilityId &&
    approval.decidedBy === approval.actorId && payload.kind === CUSTOM_API_APPROVAL_KIND &&
    JSON.stringify(payload.request) === JSON.stringify(preview);
}

/**
 * Run one custom API tool call for an employee. Current rows are reread on
 * every call, so a changed base URL, credential, operation or level takes
 * effect at once and strands older approvals.
 */
export async function callCustomApiAsEmployee(env: Env, context: CustomApiCallContext, toolName: string, args: Record<string, unknown>): Promise<CustomApiToolResult> {
  if (!isCustomApiEnabled(env) || !env.AGENT_AUDIT) return failure("custom_api_disabled", "Custom APIs are turned off for this workspace.");
  const found = await findCustomApiOperation(env, context.orgId, toolName);
  if (!found) return failure("tool_unavailable", "This custom API tool no longer exists.");
  const { api, operation } = found;
  const level = effectiveCustomApiLevel(operation, await getStoredEmployeeToolLevel(env, {
    orgId: context.orgId, employeeId: context.employeeId, capabilityId: operation.capabilityId,
  }));
  if (level === "off") return failure("tool_off", "This custom API tool is turned off for this employee.");
  const invalid = checkArguments(operation.paramsSchema, args);
  if (invalid) return failure("invalid_arguments", invalid);
  let built: ReturnType<typeof buildCustomApiRequest>;
  try { built = buildCustomApiRequest(api, operation, args); } catch (error) {
    return failure(errorCode(error), error instanceof Error ? error.message : "The request could not be built.");
  }
  if (level === "auto" && operation.method === "GET") {
    try { return { ok: true, status: "succeeded", result: await sendCustomApiCall(env, context.orgId, api, built, context.fetchImpl) }; } catch (error) {
      return failure(errorCode(error), "The API call failed closed; nothing was retried.");
    }
  }
  const argumentDigest = await hashToolArgs(args);
  const policyVersion = customApiPolicyVersion(api, operation);
  const saved = await findEmployeeActionApproval(env, {
    orgId: context.orgId, employeeId: context.employeeId, employeeVersion: context.employeeVersion, actorId: context.actorId,
    capabilityId: operation.capabilityId, action: operation.key, argumentDigest, resourceId: operation.capabilityId,
    connectionGeneration: api.generation, executionContextId: context.executionContextId,
  });
  if (saved?.status !== "approved") {
    const pending = !saved || saved.status === "denied" || saved.status === "expired"
      ? await requestEmployeeActionApproval(env, {
        orgId: context.orgId, employeeId: context.employeeId, employeeVersion: context.employeeVersion, actorId: context.actorId,
        executionContextId: context.executionContextId, connectionId: api.id, connectionGeneration: api.generation,
        capability: { kind: "connector", id: operation.capabilityId }, action: operation.key, resourceId: operation.capabilityId,
        // The account binding keeps chat and Slack from deciding; only the dashboard route does.
        accountId: api.id, argumentDigest,
        payload: { kind: CUSTOM_API_APPROVAL_KIND, apiId: api.id, apiName: api.name, operation: operation.key, tool: operation.toolName, args, request: built.preview },
        policyVersion, expiresAt: Date.now() + APPROVAL_TTL_MS,
      })
      : saved;
    return { ok: true, status: "pending_approval", approvalId: pending.approvalId, approvalSurface: "employee_tool_policy", request: built.preview,
      message: "This API request waits for approval. The person who started this session approves the exact request shown; then call the tool again with the same arguments." };
  }
  if (!approvalMatches(saved, api, operation, built.preview)) return failure("approval_stale", "The API, operation or request changed after approval; nothing was sent.");
  const claim = await claimEmployeeActionInvocation(env, {
    approvalId: saved.approvalId, orgId: context.orgId, principal: context.actorId, tool: operation.toolName,
    argsHash: argumentDigest, idempotencyKey: `${EMPLOYEE_ACTION_IDEMPOTENCY_PREFIX}${saved.approvalId}`,
    employeeLevel: "ask", missingEmployeeLevel: "ask",
  });
  if (claim.kind === "replay") {
    return { ok: true, status: "replayed", invocationId: claim.receipt.invocationId, invocationStatus: claim.receipt.status,
      message: "This approved request already ran once; it is not sent again." };
  }
  if (claim.kind !== "claimed") return failure(`approval_${claim.kind}`, "The approval can no longer be used; nothing was sent.");
  try {
    const result = await sendCustomApiCall(env, context.orgId, api, built, context.fetchImpl);
    await finishCapabilityInvocation(env, { invocationId: claim.receipt.invocationId, status: "succeeded", approvalId: saved.approvalId });
    return { ok: true, status: "succeeded", result };
  } catch (error) {
    const code = errorCode(error);
    const before = code === "destination_not_allowed" || code === "credential_missing";
    await finishCapabilityInvocation(env, { invocationId: claim.receipt.invocationId, status: before ? "failed" : "unknown_outcome",
      approvalId: saved.approvalId, errorCode: code });
    return failure(code, before ? "The request was not sent." : "The API call did not finish; its outcome is unknown and it is not retried.");
  }
}

/** For the approval route: a custom API approval is one this module created. */
export function isCustomApiApproval(record: Pick<EmployeeApprovalRecord, "capability" | "payload">): boolean {
  return record.capability.kind === "connector" && record.capability.id.startsWith("api:custom:") && record.payload.kind === CUSTOM_API_APPROVAL_KIND;
}
