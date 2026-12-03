/**
 * Dashboard API for custom OpenAI-compatible endpoint connections.
 * Same origin/CSRF guards as /api/providers: same-origin mutation,
 * cross-site dashboard rejection, JSON-only writes. The key a user pastes
 * is encrypted into the per-user vault lane at connect; list never returns
 * key material; delete removes both the record and the secret.
 */
import { type CustomEndpointsSnapshot, isCustomEndpointId } from "@shiba/shared";
import {
  createCustomEndpoint,
  deleteCustomEndpoint,
  listCustomEndpoints,
} from "./custom-endpoints.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "./dashboard-mutation.js";
import type { Env } from "./env.js";
import {
  rejectCrossSiteDashboardMutation,
  requireJsonContentType,
  resolveRequestIdentity,
} from "./request-auth.js";
import { methodNotAllowed } from "./route-utils.js";
import { InputError } from "./security.js";

const ALLOWED_CREATE_KEYS = new Set(["label", "baseurl", "key", "defaultmodel"]);

async function userFor(request: Request, env: Env): Promise<string> {
  const { userId } = await resolveRequestIdentity(request, env);
  return userId !== null && userId.trim() !== "" ? userId.trim() : "default";
}

async function readCreateBody(
  request: Request,
): Promise<{ label: string; baseURL: string; key: string; defaultModel?: string }> {
  const text = await request.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new InputError("Request body is not valid JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new InputError("Request body must be a JSON object.");
  }
  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_CREATE_KEYS.has(key.toLowerCase())) {
      throw new InputError(
        `Unknown field ${JSON.stringify(key)} — expected label, baseURL, key, and optionally defaultModel.`,
      );
    }
  }
  if (
    typeof record.label !== "string" ||
    typeof record.baseURL !== "string" ||
    typeof record.key !== "string"
  ) {
    throw new InputError("label, baseURL, and key are required strings.");
  }
  if (record.defaultModel !== undefined && typeof record.defaultModel !== "string") {
    throw new InputError("defaultModel must be a string when present.");
  }
  return {
    label: record.label,
    baseURL: record.baseURL,
    key: record.key,
    ...(typeof record.defaultModel === "string" ? { defaultModel: record.defaultModel } : {}),
  };
}

function jsonError(error: unknown): Response {
  if (error instanceof InputError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  const message = error instanceof Error ? error.message : "Custom endpoint request failed.";
  // Validation failures from the store are user input problems, not server faults.
  const status = /base URL|model id|Paste the key|Name the endpoint|not configured|not ready/.test(
    message,
  )
    ? 400
    : 500;
  return Response.json({ error: message }, { status });
}

function snapshotResponse(endpoints: CustomEndpointsSnapshot["endpoints"], status = 200): Response {
  const body: CustomEndpointsSnapshot = { endpoints };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handleCustomEndpoints(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (
    url.pathname !== "/api/custom-endpoints" &&
    !url.pathname.startsWith("/api/custom-endpoints/")
  ) {
    return null;
  }
  try {
    const userId = await userFor(request, env);
    if (url.pathname === "/api/custom-endpoints") {
      if (request.method === "GET") {
        return snapshotResponse(await listCustomEndpoints(env, userId));
      }
      if (request.method !== "POST") return methodNotAllowed();
      const originBlock = rejectCrossOriginMutation(request);
      if (originBlock) return originBlock;
      const csrf = rejectCrossSiteDashboardMutation(request);
      if (csrf) return csrf;
      const jsonBlock = rejectNonJsonMutation(request);
      if (jsonBlock) return jsonBlock;
      const jsonOnly = requireJsonContentType(request);
      if (jsonOnly) return jsonOnly;
      const input = await readCreateBody(request);
      const record = await createCustomEndpoint(env, userId, input);
      return Response.json(
        { endpoint: record },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    }
    const match = /^\/api\/custom-endpoints\/([A-Za-z0-9_]+)$/.exec(url.pathname);
    if (match === null || !isCustomEndpointId(match[1])) {
      return Response.json({ error: "Not found." }, { status: 404 });
    }
    if (request.method !== "DELETE") return methodNotAllowed();
    const originBlock = rejectCrossOriginMutation(request);
    if (originBlock) return originBlock;
    const csrf = rejectCrossSiteDashboardMutation(request);
    if (csrf) return csrf;
    // Ownership is the per-user key namespace: a foreign or missing id deletes nothing.
    await deleteCustomEndpoint(env, userId, match[1] as string);
    return snapshotResponse(await listCustomEndpoints(env, userId));
  } catch (error) {
    return jsonError(error);
  }
}
