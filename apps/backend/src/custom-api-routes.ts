/**
 * Dashboard API for custom REST API integrations, under /api/custom-apis.
 * Workspace owners and admins add, edit, import, test and remove APIs and set
 * each operation's level per employee; members may list them. Same CSRF guards
 * as /api/custom-endpoints. API keys (v1 bearer principals) are refused: the
 * credential is managed only from a signed-in dashboard session, and no
 * response ever carries it.
 */
import { CUSTOM_API_LIMITS, isCustomApiId, type CustomApiLevelRow, type CustomApiSnapshot } from "@shiba/shared";
import { getCustomAgentById } from "./custom-agents-store.js";
import { allowedCustomApiLevels, effectiveCustomApiLevel, isCustomApiEnabled, sendCustomApiCall } from "./custom-api-employee.js";
import { buildCustomApiRequest, CustomApiRequestError } from "./custom-api-http.js";
import { importOpenApiDocument } from "./custom-api-openapi.js";
import { checkArguments } from "./custom-api-schema.js";
import { createCustomApi, deleteCustomApi, getCustomApi, isCustomApiCapabilityId, listCustomApis, updateCustomApi } from "./custom-api-store.js";
import { sha256Hex } from "./agent-tokens.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "./dashboard-mutation.js";
import type { Env } from "./env.js";
import { EmployeeToolLevelWriteConflictError, getStoredEmployeeToolLevel, isEmployeeToolLevel, listEmployeeToolLevels, setEmployeeToolLevel } from "./employee-tool-levels.js";
import { employeeAccessDenial, resolveEmployeeAccess } from "./governance/employee-access.js";
import { resolveOrgForApiRequest, type ResolvedOrgAuth } from "./org-request-auth.js";
import { rejectCrossSiteDashboardMutation, requireJsonContentType, resolveUserId } from "./request-auth.js";
import { methodNotAllowed } from "./route-utils.js";
import { InputError } from "./security.js";
import { v1Forbidden } from "./v1-auth.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = CUSTOM_API_LIMITS.maxImportBytes + 64 * 1024;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function errorResponse(error: unknown): Response {
  if (error instanceof InputError) return json({ error: error.message }, 400);
  if (error instanceof CustomApiRequestError) return json({ error: error.message, code: error.code }, 400);
  if (error instanceof EmployeeToolLevelWriteConflictError) return json({ error: "The level changed in another tab. Reload and try again." }, 409);
  if (error instanceof Error && /MODEL_CREDENTIAL_KEY/.test(error.message)) return json({ error: "Credential storage is not configured on this deployment." }, 503);
  return json({ error: "Custom API request failed." }, 500);
}

function mutationBlock(request: Request): Response | null {
  return rejectCrossOriginMutation(request) ?? rejectCrossSiteDashboardMutation(request) ??
    (request.method === "DELETE" ? null : rejectNonJsonMutation(request) ?? requireJsonContentType(request));
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) throw new InputError("The request body is too large.");
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new InputError("Request body is not valid JSON."); }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new InputError("Request body must be a JSON object.");
  return body as Record<string, unknown>;
}

function canManage(auth: ResolvedOrgAuth): boolean {
  return !auth.workspace || auth.workspace.role === "owner" || auth.workspace.role === "admin";
}

/** Digest of what the admin saw, so the confirm runs exactly that request. */
async function previewDigest(generation: number, version: string, preview: unknown): Promise<string> {
  return sha256Hex(JSON.stringify({ generation, version, preview }));
}

async function handleTest(env: Env, orgId: string, apiId: string, body: Record<string, unknown>): Promise<Response> {
  const api = await getCustomApi(env, orgId, apiId);
  if (!api) return json({ error: "Not found." }, 404);
  const operation = api.operations.find((item) => item.id === body.operationId);
  if (!operation) return json({ error: "Choose one of this API's operations." }, 400);
  if (operation.method !== "GET") return json({ error: "Only GET operations can be tested from here." }, 400);
  const args = body.args === undefined ? {} : body.args;
  if (typeof args !== "object" || args === null || Array.isArray(args)) return json({ error: "args must be an object." }, 400);
  const invalid = checkArguments(operation.paramsSchema, args);
  if (invalid) return json({ error: invalid }, 400);
  const built = buildCustomApiRequest(api, operation, args as Record<string, unknown>);
  const digest = await previewDigest(api.generation, operation.version, built.preview);
  if (body.confirm === undefined) return json({ status: "preview", request: built.preview, confirm: digest });
  // The admin's confirm of this exact preview is the approval for this one GET.
  if (body.confirm !== digest) return json({ error: "The request changed since you reviewed it. Review it again." }, 409);
  try {
    return json({ status: "succeeded", request: built.preview, result: await sendCustomApiCall(env, orgId, api, built) });
  } catch (error) {
    const code = error instanceof CustomApiRequestError ? error.code : "transport_unavailable";
    return json({ status: "failed", request: built.preview, error: code }, 502);
  }
}

async function levelRows(env: Env, orgId: string, employeeId: string): Promise<CustomApiLevelRow[]> {
  const [apis, stored] = await Promise.all([listCustomApis(env, orgId), listEmployeeToolLevels(env, { orgId, employeeId })]);
  const levels = new Map(stored.map((item) => [item.capabilityId, item.level]));
  return apis.flatMap((api) => api.operations.map((operation): CustomApiLevelRow => ({
    apiId: api.id, operationId: operation.id, capabilityId: operation.capabilityId, toolName: operation.toolName,
    level: effectiveCustomApiLevel(operation, levels.get(operation.capabilityId)), allowedLevels: allowedCustomApiLevels(operation), defaultLevel: "ask",
  })));
}

async function handleLevels(request: Request, env: Env, auth: ResolvedOrgAuth, userId: string): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const employeeId = url.searchParams.get("employeeId") ?? "";
    if (!employeeId || !await getCustomAgentById(env, auth.orgId, employeeId)) return json({ error: "Not found." }, 404);
    if (auth.workspace) {
      const denied = employeeAccessDenial(await resolveEmployeeAccess(env, auth.workspace.workspaceId, employeeId, userId), "view");
      if (denied) return denied;
    }
    return json({ employeeId, levels: await levelRows(env, auth.orgId, employeeId) });
  }
  if (request.method !== "PUT") return methodNotAllowed();
  const blocked = mutationBlock(request);
  if (blocked) return blocked;
  const body = await readBody(request);
  const employeeId = typeof body.employeeId === "string" ? body.employeeId : "";
  if (!employeeId || !await getCustomAgentById(env, auth.orgId, employeeId)) return json({ error: "Not found." }, 404);
  if (auth.workspace) {
    const denied = employeeAccessDenial(await resolveEmployeeAccess(env, auth.workspace.workspaceId, employeeId, userId), "manage");
    if (denied) return denied;
  }
  if (typeof body.capabilityId !== "string" || !isCustomApiCapabilityId(body.capabilityId) || !isEmployeeToolLevel(body.level)) {
    return json({ error: "capabilityId and level (ask, auto or off) are required." }, 400);
  }
  const rows = await levelRows(env, auth.orgId, employeeId);
  const row = rows.find((item) => item.capabilityId === body.capabilityId);
  if (!row) return json({ error: "Not found." }, 404);
  if (!row.allowedLevels.includes(body.level)) return json({ error: "Only GET operations can run on Auto." }, 400);
  const stored = await getStoredEmployeeToolLevel(env, { orgId: auth.orgId, employeeId, capabilityId: row.capabilityId });
  await setEmployeeToolLevel(env, { orgId: auth.orgId, employeeId, capabilityId: row.capabilityId, level: body.level, setBy: userId,
    ...(isEmployeeToolLevel(stored) ? { previousLevel: stored } : {}) });
  return json({ employeeId, levels: await levelRows(env, auth.orgId, employeeId) });
}

export async function handleCustomApis(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/custom-apis" && !url.pathname.startsWith("/api/custom-apis/")) return null;
  if (!isCustomApiEnabled(env)) {
    return url.pathname === "/api/custom-apis" && request.method === "GET"
      ? json({ enabled: false, canManage: false, apis: [] } satisfies CustomApiSnapshot)
      : json({ error: "Custom APIs are turned off on this deployment." }, 404);
  }
  if (!env.AGENT_AUDIT) return json({ error: "Workspace storage is unavailable." }, 503);
  try {
    const auth = await resolveOrgForApiRequest(request, env);
    if (auth instanceof Response) return auth;
    if (auth.principal) return v1Forbidden();
    const userId = (await resolveUserId(request, env))?.trim() || "default";
    if (url.pathname === "/api/custom-apis/levels") return await handleLevels(request, env, auth, userId);
    if (url.pathname === "/api/custom-apis") {
      if (request.method === "GET") return json({ enabled: true, canManage: canManage(auth), apis: await listCustomApis(env, auth.orgId) } satisfies CustomApiSnapshot);
      if (request.method !== "POST") return methodNotAllowed();
      const blocked = mutationBlock(request);
      if (blocked) return blocked;
      const body = await readBody(request);
      const api = await createCustomApi(env, { orgId: auth.orgId, actorId: userId, name: body.name, baseUrl: body.baseUrl,
        authScheme: body.authScheme, authConfig: body.authConfig, credential: body.credential, operations: body.operations });
      return json({ api }, 201);
    }
    if (url.pathname === "/api/custom-apis/import") {
      if (request.method !== "POST") return methodNotAllowed();
      const blocked = mutationBlock(request);
      if (blocked) return blocked;
      const body = await readBody(request);
      // Import only proposes operations; nothing is saved until the admin saves the API.
      return json(importOpenApiDocument(body.document));
    }
    const match = /^\/api\/custom-apis\/([a-z0-9_]+)(\/test)?$/.exec(url.pathname);
    if (!match || !isCustomApiId(match[1])) return json({ error: "Not found." }, 404);
    const apiId = match[1] as string;
    if (match[2]) {
      if (request.method !== "POST") return methodNotAllowed();
      const blocked = mutationBlock(request);
      if (blocked) return blocked;
      return await handleTest(env, auth.orgId, apiId, await readBody(request));
    }
    if (request.method === "GET") {
      const api = await getCustomApi(env, auth.orgId, apiId);
      return api ? json({ api }) : json({ error: "Not found." }, 404);
    }
    if (request.method === "PATCH") {
      const blocked = mutationBlock(request);
      if (blocked) return blocked;
      const body = await readBody(request);
      const api = await updateCustomApi(env, { orgId: auth.orgId, actorId: userId, id: apiId,
        ...("name" in body ? { name: body.name } : {}), ...("baseUrl" in body ? { baseUrl: body.baseUrl } : {}),
        ...("authScheme" in body ? { authScheme: body.authScheme } : {}), ...("authConfig" in body ? { authConfig: body.authConfig } : {}),
        ...("credential" in body ? { credential: body.credential } : {}), ...("operations" in body ? { operations: body.operations } : {}) });
      return api ? json({ api }) : json({ error: "Not found." }, 404);
    }
    if (request.method === "DELETE") {
      const blocked = mutationBlock(request);
      if (blocked) return blocked;
      return await deleteCustomApi(env, auth.orgId, apiId) ? json({ ok: true }) : json({ error: "Not found." }, 404);
    }
    return methodNotAllowed();
  } catch (error) {
    return errorResponse(error);
  }
}
