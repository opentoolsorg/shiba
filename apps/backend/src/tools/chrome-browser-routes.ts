import { chromeBrowserInputSchema, chromeBrowserResultPostSchema, chromeBrowserStartPostSchema, verifyStandinEnabled, type ChromeBrowserCommandStatusResponse } from "@shiba/shared";
import { getAgentByName } from "agents/routing";
import type { Env } from "../env.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "../dashboard-mutation.js";
import { isLoopbackRequest, resolveRequestIdentity } from "../request-auth.js";
import { isRestrictedTeamMember } from "../team-member-auth.js";
import { buildSessionAgentName, DEFAULT_SESSION_ID, isValidSessionId, validateSessionRecordIntegrity, type WebSessionRecord } from "../web-sessions.js";
import { browserCommand, BrowserSessionError, chromeBrowserKey } from "./browser-sessions.js";
import { ChromeBrowserToolError, executeChromeBrowserCommand } from "./chrome-browser.js";

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function privateThread(request: Request, env: Env): Promise<{ actor: string; name: string } | Response> {
  if (request.headers.has("authorization")) return json({ error: "A signed-in human session is required." }, 403);
  const identity = await resolveRequestIdentity(request, env);
  const actor = identity.authorized ? identity.userId : null;
  if (!actor) return json({ error: "A signed-in human is required." }, 401);
  const url = new URL(request.url);
  if (url.searchParams.getAll("workspaceId").length > 0 || request.headers.has("X-Shiba-Workspace") || await isRestrictedTeamMember(request, env)) {
    return json({ error: "Chrome browser control requires a private dashboard thread." }, 403);
  }
  const params = url.searchParams.getAll("session");
  const id = params[0] ?? DEFAULT_SESSION_ID;
  if (params.length > 1 || !isValidSessionId(id)) return json({ error: "Session not found." }, 404);
  const name = buildSessionAgentName(actor, id);
  if (id !== DEFAULT_SESSION_ID) {
    let session: WebSessionRecord | undefined;
    try {
      const stub = await getAgentByName(env.WorkOrchestrator, actor);
      const check = await stub.fetch(`https://internal/internal/web-sessions/${encodeURIComponent(id)}`);
      if (check.ok) session = (await check.json<{ session?: WebSessionRecord }>()).session;
      else if (check.status !== 404) return json({ error: "Thread registry is unavailable." }, 503);
    } catch {
      return json({ error: "Thread registry is unavailable." }, 503);
    }
    if (!session || validateSessionRecordIntegrity(session, actor) !== null || session.id !== id || session.agentName !== name || session.deletingAt ||
        session.metadata?.teamWorkspaceId || String(session.metadata?.orgId ?? "").startsWith("team:")) {
      return json({ error: "Session not found." }, 404);
    }
  }
  return { actor, name };
}

/**
 * Dashboard-owned bridge surface for the Chrome extension. The extension never
 * calls this API and never receives cookies or bearer tokens; the signed-in
 * dashboard tab mediates commands and results same-origin.
 */
export async function handleChromeBrowserBridge(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/chrome-browser/pending" && url.pathname !== "/api/chrome-browser/command" && url.pathname !== "/api/chrome-browser/result" && url.pathname !== "/api/chrome-browser/stop" && url.pathname !== "/api/chrome-browser/start" && url.pathname !== "/api/chrome-browser/verify-command") return null;
  if (url.pathname === "/api/chrome-browser/verify-command" && (!verifyStandinEnabled(env) || !isLoopbackRequest(request))) return json({ error: "Not found." }, 404);
  const thread = await privateThread(request, env);
  if (thread instanceof Response) return thread;
  const key = chromeBrowserKey(thread.name);
  try {
    if (url.pathname === "/api/chrome-browser/pending") {
      if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
      return json(await browserCommand(env, key, { kind: "chrome-poll", actor: thread.actor, runId: thread.name }));
    }
    if (url.pathname === "/api/chrome-browser/command") {
      if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
      const commandId = url.searchParams.get("id") ?? "";
      if (!/^[a-f0-9]{32}$/.test(commandId)) return json({ error: "Invalid Chrome browser command id." }, 400);
      const { status } = await browserCommand<ChromeBrowserCommandStatusResponse>(env, key, { kind: "chrome-status", actor: thread.actor, runId: thread.name, commandId });
      return json({ status } satisfies ChromeBrowserCommandStatusResponse);
    }
    const refusal = rejectCrossOriginMutation(request) ?? rejectNonJsonMutation(request);
    if (refusal) return refusal;
    if (url.pathname === "/api/chrome-browser/result") {
      if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
      const parsed = chromeBrowserResultPostSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return json({ error: "Invalid Chrome browser result." }, 400);
      return json(await browserCommand(env, key, {
        kind: "chrome-result", actor: thread.actor, runId: thread.name,
        commandId: parsed.data.commandId, result: parsed.data.result,
      }));
    }
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    if (url.pathname.endsWith("/start")) {
      const parsed = chromeBrowserStartPostSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return json({ error: "A one-time extension reconnect nonce is required." }, 400);
      return json(await browserCommand(env, key, { kind: "chrome-start", actor: thread.actor, runId: thread.name, reconnectNonce: parsed.data.reconnectNonce }));
    }
    if (url.pathname.endsWith("/verify-command")) {
      const body = await request.json().catch(() => null) as { input?: unknown } | null;
      const parsed = chromeBrowserInputSchema.safeParse(body?.input);
      if (!parsed.success) return json({ error: "Invalid Chrome browser verification command." }, 400);
      return json({ result: await executeChromeBrowserCommand(env, thread.name, thread.actor, parsed.data) });
    }
    return json(await browserCommand(env, key, { kind: "chrome-stop", actor: thread.actor, runId: thread.name }));
  } catch (error) {
    if (error instanceof ChromeBrowserToolError) return json({ error: error.message }, 400);
    return json({ error: error instanceof BrowserSessionError ? error.message : "Chrome browser bridge is unavailable." }, 409);
  }
}
