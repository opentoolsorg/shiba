/**
 * Per-surface request auth: Cloudflare Access identity, the exact
 * signature-authenticated callback paths, and the bearer-surface
 * exemptions (/mcp, automation webhooks). Extracted from index.ts — the
 * split keeps each surface's own gate, per PLAN.md §18.0.
 */
import { SLACK_EMPLOYEE_EVENTS_PATH, SLACK_EMPLOYEE_INTERACT_PATH } from "./slack-employee-manifest.js";
import { parseAutomationWebhookPath } from "./automations.js";
import {
  isBetterAuthConfigured,
  isBetterAuthPath,
  resolveBetterAuthUserId,
} from "./better-auth.js";
import { verifyDeviceIdentityHeaders } from "./device-identity.js";
import type { Env } from "./env.js";
import { isLocalRuntimePath } from "./local-routes.js";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackRequest(request: Request): boolean {
  const { hostname } = new URL(request.url);
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith(".localhost");
}

/** Reject cross-site browser mutations against the dashboard API (CSRF). */
export function rejectCrossSiteDashboardMutation(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") {
    return null;
  }
  const origin = request.headers.get("Origin");
  const url = new URL(request.url);
  if (origin !== null && origin !== url.origin) {
    return Response.json({ error: "Same-origin request required." }, { status: 403 });
  }
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return Response.json({ error: "Same-origin request required." }, { status: 403 });
  }
  return null;
}

export function requireJsonContentType(request: Request): Response | null {
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  return null;
}

export function isAccessConfigured(env: Env): boolean {
  return Boolean(env.REQUIRE_ACCESS || env.ACCESS_AUD);
}

export function getUserId(request: Request): string | null {
  const email = request.headers.get("CF-Access-Authenticated-User-Email");
  if (!email || email.trim() === "") {
    return null;
  }
  return email.trim();
}

// Only these exact callbacks use signatures instead of an Access identity.
export const SIGNATURE_AUTHENTICATED = [
  "/api/slack/events",
  "/api/slack/sync/events",
  "/api/slack/command",
  "/api/slack/interact",
  "/api/telegram/webhook",
  "/api/discord/interactions",
  "/api/teams/messages",
  "/api/teams/sync/notifications",
  "/api/github/webhook",
  "/api/linear/webhook",
  // Sentry issue alerts self-authenticate with the shared secret — the
  // handler verifies the hook signature / token before anything queues.
  "/api/sentry/webhook",
  // Stripe billing events: the handler verifies Stripe-Signature (HMAC) first.
  "/api/billing/stripe/webhook",
  "/api/trigger",
];

export function isAutomationWebhookPath(pathname: string): boolean {
  return parseAutomationWebhookPath(pathname) !== null || /^\/api\/hooks\/[^/]+\/?$/.test(pathname);
}

export function isMcpPath(pathname: string): boolean {
  return pathname === "/mcp" || pathname.startsWith("/mcp/");
}

export function isV1ApiPath(pathname: string): boolean {
  return pathname === "/api/v1" || pathname.startsWith("/api/v1/");
}

// OAuth discovery/metadata/registration/token endpoints are anonymous by
// protocol — a client cannot hold an Access identity before these run.
export function isOAuthPath(pathname: string): boolean {
  return (
    pathname === "/.well-known/oauth-authorization-server" ||
    pathname === "/.well-known/oauth-protected-resource" ||
    pathname === "/oauth/register" ||
    pathname === "/oauth/token" ||
    pathname === "/oauth/revoke"
  );
}

export function isAuthenticated(
  request: Request,
  env: Env,
  options: { includeSurfaceExemptions?: boolean } = {},
): boolean {
  const includeSurfaceExemptions = options.includeSurfaceExemptions !== false;
  const { pathname } = new URL(request.url);
  if (includeSurfaceExemptions && SIGNATURE_AUTHENTICATED.includes(pathname)) return true;
  if (includeSurfaceExemptions && isAutomationWebhookPath(pathname)) return true;
  // An AI employee's own Slack app: the handler checks that app's signature.
  if (includeSurfaceExemptions && (SLACK_EMPLOYEE_EVENTS_PATH.test(pathname) || SLACK_EMPLOYEE_INTERACT_PATH.test(pathname))) return true;
  // `/mcp` runs on bearer tokens, not Access identity — the handler itself
  // verifies before any MCP traffic is served.
  if (includeSurfaceExemptions && isMcpPath(pathname)) return true;
  // `/api/v1` is the machine/mobile API surface. Like `/mcp`, its handler
  // verifies dashboard sessions, scoped API keys, OAuth tokens, or paired-device
  // JWTs in-Worker before any route runs; Cloudflare Access cannot host these clients.
  if (includeSurfaceExemptions && isV1ApiPath(pathname)) return true;
  if (includeSurfaceExemptions && isOAuthPath(pathname)) return true;
  // `/api/local` self-authenticates with a bearer token — same shape as
  // /mcp, exempt from the Access gate.
  if (includeSurfaceExemptions && isLocalRuntimePath(pathname)) return true;
  // `/api/agent-host` self-authenticates with a signed device credential.
  // `/api/agent-hosts` (plural) remains the dashboard-operator surface below.
  if (includeSurfaceExemptions && pathname.startsWith("/api/agent-host/")) return true;
  // Anonymous previews may expose only the static shell and its assets.
  // This flag never grants API identity, private data, or execution authority.
  if (includeSurfaceExemptions && env.OPEN_DASHBOARD === "1" && (request.method === "GET" || request.method === "HEAD") &&
      (pathname === "/" || pathname === "/app" || pathname.startsWith("/app/") || pathname.startsWith("/assets/"))) return true;
  // `/api/auth/*` self-authenticates: sign-in/sign-up/session verbs are how
  // a caller proves identity in the first place. The subscription-connect
  // paths under /api/auth are NOT exempted here — they stay gated below.
  if (includeSurfaceExemptions && isBetterAuthPath(pathname) && isBetterAuthConfigured(env)) return true;
  // With no identity system configured, only local development hosts bypass.
  if (!isAccessConfigured(env) && !isBetterAuthConfigured(env)) {
    return isLoopbackRequest(request);
  }
  // Access deployments trust the (edge/JWT-verified) identity header.
  if (isAccessConfigured(env)) return getUserId(request) !== null;
  // better-auth mode needs the async session check — see isAuthorizedRequest.
  return false;
}


/**
 * Full async gate: the synchronous {@link isAuthenticated} check plus the
 * better-auth cookie-session verification when the lane is configured.
 * index.ts's gate and every route module's own recheck should await this;
 * `isAuthenticated` alone only answers "identity proven so far".
 */
export async function isAuthorizedRequest(
  request: Request,
  env: Env,
  options: { includeSurfaceExemptions?: boolean } = {},
): Promise<boolean> {
  return (
    (await verifyDeviceIdentityHeaders(request, env)) !== null ||
    isAuthenticated(request, env, options) ||
    (await resolveBetterAuthUserId(request, env)) !== null
  );
}

/**
 * Async identity resolution for the dashboard surfaces: the verified
 * Access email when Access is configured, the better-auth session email
 * for the built-in lane, else the raw header (loopback dev) or null.
 */
export function requireSameOriginBrowserMutation(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") {
    return null;
  }
  if (request.headers.has("authorization")) return null;
  const url = new URL(request.url);
  if (request.headers.get("Origin") !== url.origin || request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return Response.json(
      { error: "Same-origin request required." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  return null;
}

/** Reject simple HTML form posts that smuggle JSON through text/plain bodies. */
export function requireApplicationJson(request: Request): Response | null {
  const type = (request.headers.get("Content-Type") ?? "").toLowerCase();
  if (!type.startsWith("application/json")) {
    return Response.json(
      { error: "Content-Type must be application/json." },
      { status: 415, headers: { "Cache-Control": "no-store" } },
    );
  }
  return null;
}

export async function resolveUserId(
  request: Request,
  env: Env,
): Promise<string | null> {
  const deviceIdentity = await verifyDeviceIdentityHeaders(request, env);
  if (deviceIdentity) return deviceIdentity.userId;
  if (isAccessConfigured(env)) {
    return getUserId(request) ?? (await resolveBetterAuthUserId(request, env));
  }
  if (isBetterAuthConfigured(env)) {
    return resolveBetterAuthUserId(request, env);
  }
  return isLoopbackRequest(request) ? getUserId(request) : null;
}

/** Resolve the route gate and dashboard owner from the same session result. */
export async function resolveRequestIdentity(
  request: Request,
  env: Env,
): Promise<{ userId: string | null; authorized: boolean }> {
  const userId = await resolveUserId(request, env);
  return { userId, authorized: userId !== null || isAuthenticated(request, env) };
}
