/**
 * Dashboard side of connect-from-chat (see connect-links.ts).
 *
 * POST /api/connect-links/redeem         { token } → which app to connect
 * POST /api/connect-links/:id/complete   after the person's own account is ready
 *
 * Both need a signed-in session of the exact person the link was made for and
 * same-origin intent. Neither starts a sign-in or an action by itself: the
 * dashboard runs its existing connect flow, and completing re-enters the
 * paused call through normal dispatch and approval.
 */
import { connectAppLabel, isTeamWorkspaceId, type ConnectLinkCompleteResponse, type ConnectLinkRedeemResponse } from "@shiba/shared";
import {
  checkCompletableConnectLink, connectFromChatEnabled, finishConnectLink, markConnectLinkCompleted, redeemConnectLink,
  type ConnectLinkRecord,
} from "./connect-links.js";
import type { Env } from "./env.js";
import { gmailOwner } from "./gmail-routes.js";
import { getIntegrationProvider } from "./ports/connector/registry.js";
import { isAuthorizedRequest, resolveUserId } from "./request-auth.js";
import { hasSameOriginIntent } from "./route-utils.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";

const BASE = "/api/connect-links";

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

async function readToken(request: Request): Promise<string | null> {
  try {
    const body = await request.json() as unknown;
    return body && typeof body === "object" && !Array.isArray(body) && typeof (body as { token?: unknown }).token === "string"
      ? (body as { token: string }).token
      : null;
  } catch {
    return null;
  }
}

/** A team workspace link needs current membership; a removed member cannot use an older link. */
async function workspaceAllows(env: Env, link: ConnectLinkRecord, userId: string): Promise<boolean> {
  const workspaceId = link.orgId.replace(/^team:/, "");
  if (!isTeamWorkspaceId(workspaceId)) return true;
  return (await getTeamWorkspaceMembership(env, workspaceId, userId)) !== null;
}

export async function handleConnectLinks(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== BASE && !url.pathname.startsWith(`${BASE}/`)) return null;
  if (!connectFromChatEnabled(env) || !env.AGENT_AUDIT) return json({ ok: false, error: "not_found" }, 404);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!(await isAuthorizedRequest(request, env))) return json({ ok: false, error: "Authentication required." }, 401);
  if (!hasSameOriginIntent(request)) return json({ ok: false, error: "Same-origin request required." }, 403);
  const userId = await resolveUserId(request, env);
  if (!userId) return json({ ok: false, error: "Authentication required." }, 401);

  if (url.pathname === `${BASE}/redeem`) {
    const token = await readToken(request);
    if (!token) return json({ ok: false, error: "invalid_link" }, 400);
    const result = await redeemConnectLink(env, token, userId);
    if (!result.ok) {
      // A link made for someone else is reported the same way as a bad one.
      const status = result.reason === "used" || result.reason === "expired" ? 410 : 404;
      return json({ ok: false, error: result.reason === "wrong_user" ? "invalid_link" : `${result.reason}_link` }, status);
    }
    if (!(await workspaceAllows(env, result.link, userId))) return json({ ok: false, error: "workspace_membership_required" }, 403);
    const body: ConnectLinkRedeemResponse = {
      ok: true, linkId: result.link.id, providerKey: result.link.providerKey, appLabel: connectAppLabel(result.link.providerKey),
      hasPausedCall: result.link.blockId !== undefined, expiresAt: result.link.expiresAt,
    };
    return json(body);
  }

  const match = url.pathname.match(/^\/api\/connect-links\/(ccl_[0-9a-f]{24})\/complete$/);
  const linkId = match?.[1];
  if (!linkId) return json({ ok: false, error: "not_found" }, 404);
  const checked = await checkCompletableConnectLink(env, linkId, userId);
  if (!checked.ok) return json({ ok: false, error: `${checked.reason}_link` }, checked.reason === "not_found" ? 404 : 409);
  const { link } = checked;
  if (!(await workspaceAllows(env, link, userId))) return json({ ok: false, error: "workspace_membership_required" }, 403);
  // Only a fresh read of this person's own accounts confirms the connection;
  // the sign-in popup's completion message is a hint, never proof.
  const owner = await gmailOwner(request, env);
  if (!owner) return json({ ok: false, error: "Authenticated owner required." }, 401);
  let ready = false;
  try {
    const connections = await getIntegrationProvider(env).listConnections({ userId: owner });
    ready = connections.some((connection) => connection.providerKey === link.providerKey && connection.executionReady === true);
  } catch {
    return json({ ok: false, error: "integration_connections_unavailable" }, 503);
  }
  if (!ready) return json({ ok: false, error: "app_connection_missing", providerKey: link.providerKey }, 409);
  if (!(await markConnectLinkCompleted(env, link.id))) return json({ ok: false, error: "completed_link" }, 409);
  const finished = await finishConnectLink(env, link);
  const body: ConnectLinkCompleteResponse = { ok: true, providerKey: link.providerKey, ...finished };
  return json(body);
}
