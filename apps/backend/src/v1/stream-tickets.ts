import { isDeviceActive } from "../device-auth.js";
import type { Env } from "../env.js";
import type { V1Principal } from "../v1-auth.js";
import type { V1Context } from "./context.js";

const TTL_SECONDS = 60;
const SCOPES = ["api:read"] as V1Principal["scopes"];

function key(ticket: string): string {
  return `stream_ticket_${ticket}`;
}

function randomTicket(): string {
  const raw = crypto.getRandomValues(new Uint8Array(24));
  return `st_${btoa(String.fromCharCode(...raw))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")}`;
}

/** Ticket-authenticate only the exact stream URL. Tickets are short-lived URL capabilities for WebView attachment. */
export async function principalForStreamTicket(
  request: Request,
  env: Env,
): Promise<V1Principal | null> {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/v1\/threads\/([^/]+)\/stream$/);
  const tickets = url.searchParams.getAll("ticket");
  const ticket = tickets.length === 1 ? tickets[0]! : "";
  if (!match || !ticket || ticket.length > 96 || !env.AGENT_TOKENS) return null;
  let threadId = "";
  try {
    threadId = decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
  const raw = await env.AGENT_TOKENS.get(key(ticket), { type: "text" });
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      userId?: unknown;
      threadId?: unknown;
      expiresAt?: unknown;
      deviceId?: unknown;
    };
    if (
      parsed.threadId !== threadId ||
      typeof parsed.userId !== "string" ||
      (parsed.deviceId !== undefined && typeof parsed.deviceId !== "string") ||
      typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt <= Date.now()
    )
      return null;
    // The device can be revoked after it got the ticket.
    if (typeof parsed.deviceId === "string" && !(await isDeviceActive(env, parsed.deviceId)))
      return null;
    return {
      principal: parsed.userId,
      orgId: "self-hosted",
      scopes: SCOPES,
      ...(typeof parsed.deviceId === "string" ? { device: { deviceId: parsed.deviceId } } : {}),
    };
  } catch {
    return null;
  }
}

export async function handleStreamTicketsV1(ctx: V1Context): Promise<Response | null> {
  const match = ctx.url.pathname.match(/^\/api\/v1\/threads\/([^/]+)\/stream-tickets$/);
  if (!match) return null;
  if (ctx.request.method !== "POST")
    return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  if (!ctx.env.AGENT_TOKENS)
    return Response.json({ ok: false, error: "stream_ticket_store_unavailable" }, { status: 503 });
  let threadId = "";
  try {
    threadId = decodeURIComponent(match[1]!);
  } catch {
    return Response.json({ ok: false, error: "invalid_thread" }, { status: 400 });
  }
  // Minting is cheap, but it is still authority: prove the caller can resolve
  // the exact run-backed thread before creating a URL capability for it.
  const existing = await ctx.forward("GET", `/api/runs/${encodeURIComponent(threadId)}`);
  if (!existing.ok) {
    return Response.json({ ok: false, error: "stream_ticket_thread_not_found" }, { status: 404 });
  }
  const ticket = randomTicket();
  const expiresAt = Date.now() + TTL_SECONDS * 1000;
  await ctx.env.AGENT_TOKENS.put(
    key(ticket),
    JSON.stringify({
      userId: ctx.principal.principal,
      threadId,
      expiresAt,
      ...(ctx.principal.device ? { deviceId: ctx.principal.device.deviceId } : {}),
    }),
    { expirationTtl: TTL_SECONDS + 5 },
  );
  const streamUrl = new URL(`/api/v1/threads/${encodeURIComponent(threadId)}/stream`, ctx.url);
  streamUrl.searchParams.set("ticket", ticket);
  return Response.json(
    { ok: true, ticket, streamUrl: streamUrl.toString(), expiresAt },
    { headers: { "cache-control": "no-store" } },
  );
}
