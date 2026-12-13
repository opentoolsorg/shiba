import { WORKSPACE_BRAND_LOGO_MAX_BYTES, workspaceBehaviourUpdateSchema, type WorkspaceBehaviourResponse } from "@shiba/shared";
import type { Env } from "./env.js";
import { resolveOrgForApiRequest, type ResolvedOrgAuth } from "./org-request-auth.js";
import { requireApplicationJson, requireSameOriginBrowserMutation, resolveUserId } from "./request-auth.js";
import {
  getWorkspaceBehaviour, readWorkspaceBrandLogo, removeWorkspaceBrandLogo, saveWorkspaceBehaviour,
  setWorkspaceBrandLogo, WorkspaceBehaviourError,
} from "./workspace-behaviour-store.js";

const PREFIX = "/api/workspace-behaviour";
const JSON_BODY_LIMIT = 16 * 1024;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Owners/admins of a team workspace and the personal workspace's own operator edit; members and API keys read. */
function canEdit(auth: ResolvedOrgAuth): boolean {
  if (auth.principal) return false;
  return auth.workspace?.role !== "member";
}

async function editorId(request: Request, env: Env, auth: ResolvedOrgAuth): Promise<string> {
  return auth.workspace?.userId ?? (await resolveUserId(request, env)) ?? "operator";
}

async function readCapped(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) throw new WorkspaceBehaviourError("Request body is too large.", 413);
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.byteLength > limit) throw new WorkspaceBehaviourError("Request body is too large.", 413);
      bytes.set(part.value, used);
      used += part.value.byteLength;
    }
  } finally { await reader.cancel().catch(() => {}); }
  return bytes.slice(0, used);
}

function expectedVersionParam(url: URL): number {
  const raw = url.searchParams.get("expectedVersion");
  if (raw === null || !/^\d{1,15}$/.test(raw)) throw new WorkspaceBehaviourError("A current expectedVersion is required.");
  return Number(raw);
}

/**
 * `/api/workspace-behaviour` — workspace instructions, response style and brand
 * kit for the caller's org scope. Every write is same-origin, versioned and
 * limited to owners/admins; settings never carry authority of their own.
 */
export async function handleWorkspaceBehaviour(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== PREFIX && url.pathname !== `${PREFIX}/logo`) return null;
  const auth = await resolveOrgForApiRequest(request, env, { allowMemberWrite: false });
  if (auth instanceof Response) return auth;
  const originError = requireSameOriginBrowserMutation(request);
  if (originError) return originError;
  const editable = canEdit(auth);
  try {
    if (url.pathname === PREFIX) {
      if (request.method === "GET") {
        const response: WorkspaceBehaviourResponse = { settings: await getWorkspaceBehaviour(env, auth.orgId), canEdit: editable };
        return json(response);
      }
      if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
      if (!editable) return json({ error: "Workspace owner or admin permission is required." }, 403);
      const contentError = requireApplicationJson(request);
      if (contentError) return contentError;
      let raw: unknown;
      try { raw = JSON.parse(new TextDecoder().decode(await readCapped(request, JSON_BODY_LIMIT))); }
      catch (error) {
        if (error instanceof WorkspaceBehaviourError) throw error;
        return json({ error: "Request body must be JSON." }, 400);
      }
      const parsed = workspaceBehaviourUpdateSchema.safeParse(raw);
      if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? "Invalid workspace settings." }, 400);
      const settings = await saveWorkspaceBehaviour(env, auth.orgId, parsed.data, await editorId(request, env, auth));
      return json({ settings, canEdit: editable } satisfies WorkspaceBehaviourResponse);
    }
    if (request.method === "GET") {
      const logo = await readWorkspaceBrandLogo(env, auth.orgId);
      if (!logo) return json({ error: "No logo is set." }, 404);
      return new Response(logo.bytes, { headers: {
        "Content-Type": logo.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      } });
    }
    if (request.method !== "PUT" && request.method !== "DELETE") return json({ error: "Method not allowed." }, 405);
    if (!editable) return json({ error: "Workspace owner or admin permission is required." }, 403);
    const expectedVersion = expectedVersionParam(url);
    const userId = await editorId(request, env, auth);
    const settings = request.method === "DELETE"
      ? await removeWorkspaceBrandLogo(env, auth.orgId, expectedVersion, userId)
      : await setWorkspaceBrandLogo(env, auth.orgId, {
        bytes: await readCapped(request, WORKSPACE_BRAND_LOGO_MAX_BYTES + 1),
        declaredType: request.headers.get("content-type"),
        expectedVersion,
      }, userId);
    return json({ settings, canEdit: editable } satisfies WorkspaceBehaviourResponse);
  } catch (error) {
    if (error instanceof WorkspaceBehaviourError) return json({ error: error.message }, error.status);
    throw error;
  }
}
