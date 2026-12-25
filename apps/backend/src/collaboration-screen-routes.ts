import { LOCAL_INTAKE_HEADER } from "@shiba/shared";
import { canControlRoomComputer, type CollaborationLiveScopeResolver, liveFailure, openRoomRun } from "./collaboration-live-routes.js";
import { signInternalRequest } from "./edge-identity.js";
import type { Env } from "./env.js";
import { isAuthorizedRequest, requireApplicationJson, requireSameOriginBrowserMutation } from "./request-auth.js";
import { readScreenRequest, ROOM_SCREEN_INTAKE_PREFIX } from "./screen-control.js";
import { resolveTeamCollaborationScope } from "./team-collaboration-scope.js";

const ROUTE = /^\/api\/collaboration\/rooms\/(room_[a-f0-9]{24})\/handoffs\/([A-Za-z0-9_-]{1,100})\/screen(\/stream)?$/;
const RECHECK_MS = 3_000;

/** Ends the live picture for a person who loses access while they watch. */
function whileAllowed(body: ReadableStream<Uint8Array>, allowed: () => Promise<boolean>): ReadableStream<Uint8Array> {
  let checkAt = Date.now() + RECHECK_MS;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      if (Date.now() >= checkAt) {
        if (!await allowed().catch(() => false)) return controller.terminate();
        checkAt = Date.now() + RECHECK_MS;
      }
      controller.enqueue(chunk);
    },
  }));
}

/** The shared computer of one room task: every reader can watch, and one member at a time can control it. */
export async function handleCollaborationScreen(
  request: Request, env: Env, resolveScope: CollaborationLiveScopeResolver = resolveTeamCollaborationScope,
): Promise<Response | null> {
  const url = new URL(request.url);
  const match = ROUTE.exec(url.pathname);
  if (!match) return null;
  const [, roomId, handoffId, stream] = match as unknown as [string, string, string, string | undefined];
  if (request.headers.has("authorization") || !await isAuthorizedRequest(request, env)) return liveFailure(401);
  if (request.method !== (stream ? "GET" : "POST")) return liveFailure(405);
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") return liveFailure(403);
  const refused = stream ? null : requireSameOriginBrowserMutation(request) ?? requireApplicationJson(request);
  if (refused) return refused;
  const input = stream ? null : await readScreenRequest(request);
  if (!stream && !input) return Response.json({ error: "Expected a bounded JSON request." }, { status: 400 });
  if (!env.AGENT_AUDIT || !env.WorkOrchestrator) return liveFailure(503);
  try {
    const opened = await openRoomRun(request, env, roomId, handoffId, resolveScope);
    if (!opened) return liveFailure();
    const watches = stream !== undefined || (input?.action as { type?: unknown } | undefined)?.type === "shot";
    if (!watches && !await canControlRoomComputer(env, opened.scope, roomId)) return liveFailure(403);
    const forwarded = new Request(`https://internal/api/runs/${encodeURIComponent(opened.run.runId)}/screen${stream ?? ""}`, {
      method: request.method,
      headers: { [LOCAL_INTAKE_HEADER]: ROOM_SCREEN_INTAKE_PREFIX + opened.scope.userId, ...(input ? { "Content-Type": "application/json" } : {}) },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
    await signInternalRequest(forwarded, env);
    const response = await opened.owner.fetch(forwarded);
    const allowed = async () => await opened.recheck() !== null;
    // The answer took time. A person who lost access meanwhile must not get a picture.
    let permitted = false;
    try { permitted = await allowed(); } finally { if (!permitted) await response.body?.cancel(); }
    if (!permitted) return liveFailure();
    return stream && response.ok && response.body ? new Response(whileAllowed(response.body, allowed), response) : response;
  } catch {
    return liveFailure(503);
  }
}
