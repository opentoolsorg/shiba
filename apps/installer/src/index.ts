import { InstallerCrypto } from "./crypto.ts";
import { InstallerError, sanitizedErrorRecord, UserInputError } from "./errors.ts";
import { InstallerSession } from "./installer-do.ts";
import type {
  DurableObjectNamespaceLike,
  ExecutionContextLike,
  InstallerEnv,
} from "./worker-types.ts";

export { InstallerSession };

const SESSION_COOKIE = "shiba_installer_session";
const DEFAULT_SESSION_TTL_SECONDS = 12 * 60 * 60;

function json(value: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  return securityHeaders(new Response(JSON.stringify(value), { status, headers: responseHeaders }));
}

function securityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  );
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function parseCookies(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return cookies;
}

function sessionTtl(env: InstallerEnv): number {
  const parsed = Number(env.INSTALLER_SESSION_TTL_SECONDS);
  if (Number.isInteger(parsed) && parsed >= 300 && parsed <= 24 * 60 * 60) return parsed;
  return DEFAULT_SESSION_TTL_SECONDS;
}

async function mintSessionCookie(env: InstallerEnv, sessionId: string): Promise<string> {
  if (!env.INSTALLER_TOKEN_KEY)
    throw new InstallerError("session_key_missing", "INSTALLER_TOKEN_KEY is not configured");
  const expiresAt = Math.floor(Date.now() / 1000) + sessionTtl(env);
  const payload = `${sessionId}.${expiresAt}`;
  const signature = await new InstallerCrypto(env.INSTALLER_TOKEN_KEY).sign(payload);
  return `v1.${payload}.${signature}`;
}

async function verifySessionCookie(
  env: InstallerEnv,
  value: string | undefined,
): Promise<string | null> {
  if (!value || !env.INSTALLER_TOKEN_KEY) return null;
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const sessionId = parts[1] ?? "";
  const expiresAtText = parts[2] ?? "";
  const signature = parts[3] ?? "";
  if (!signature || !/^[A-Za-z0-9-]{16,80}$/u.test(sessionId) || !/^\d+$/u.test(expiresAtText))
    return null;
  const expiresAt = Number(expiresAtText);
  if (!Number.isSafeInteger(expiresAt) || expiresAt * 1000 <= Date.now()) return null;
  const payload = `${sessionId}.${expiresAtText}`;
  const valid = await new InstallerCrypto(env.INSTALLER_TOKEN_KEY).verifySignature(
    payload,
    signature,
  );
  return valid ? sessionId : null;
}

function cookieHeader(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

function clearCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function requireNamespace(env: InstallerEnv): DurableObjectNamespaceLike {
  if (!env.INSTALLER_SESSIONS)
    throw new InstallerError(
      "session_namespace_missing",
      "INSTALLER_SESSIONS Durable Object binding is not configured",
    );
  return env.INSTALLER_SESSIONS;
}

function sessionStub(env: InstallerEnv, sessionId: string) {
  const namespace = requireNamespace(env);
  return namespace.get(namespace.idFromName(`installer-session:${sessionId}`));
}

async function authenticatedSession(
  request: Request,
  env: InstallerEnv,
): Promise<{ sessionId: string; stub: ReturnType<typeof sessionStub> } | null> {
  const sessionId = await verifySessionCookie(
    env,
    parseCookies(request.headers.get("cookie")).get(SESSION_COOKIE),
  );
  if (!sessionId) return null;
  return { sessionId, stub: sessionStub(env, sessionId) };
}

function csrfHeaders(request: Request): Headers {
  const headers = new Headers({ "Content-Type": "application/json" });
  const csrf = request.headers.get("x-installer-csrf");
  if (csrf) headers.set("x-installer-csrf", csrf);
  return headers;
}

async function forwardJson(
  request: Request,
  env: InstallerEnv,
  path: string,
  body: unknown = {},
  method = "POST",
): Promise<Response> {
  const session = await authenticatedSession(request, env);
  if (!session) return json({ error: { message: "installer session is missing or expired" } }, 401);
  const response = await session.stub.fetch(`https://do${path}`, {
    method,
    headers: csrfHeaders(request),
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
  return securityHeaders(response);
}

async function createSession(env: InstallerEnv): Promise<Response> {
  if (!env.INSTALLER_TOKEN_KEY) {
    return json(
      { error: { message: "INSTALLER_TOKEN_KEY is not configured on the installer Worker" } },
      500,
    );
  }
  const sessionId = crypto.randomUUID();
  const response = await sessionStub(env, sessionId).fetch("https://do/internal/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId }),
  });
  if (!response.ok) return securityHeaders(response);
  const cookie = await mintSessionCookie(env, sessionId);
  const headers = new Headers(response.headers);
  headers.set("Set-Cookie", cookieHeader(cookie, sessionTtl(env)));
  return securityHeaders(
    new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    }),
  );
}

async function readRequestJson(request: Request): Promise<Record<string, unknown>> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > 16 * 1024) throw new UserInputError("request body is too large");
  const text = await request.text();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("not object");
    return parsed as Record<string, unknown>;
  } catch {
    throw new UserInputError("request body must be a JSON object");
  }
}

async function handleApi(request: Request, env: InstallerEnv, url: URL): Promise<Response> {
  if (url.pathname === "/api/session" && request.method === "POST") {
    const existing = await authenticatedSession(request, env);
    if (existing) return forwardJson(request, env, "/internal/status", {}, "GET");
    return createSession(env);
  }
  if (url.pathname === "/api/session" && request.method === "GET") {
    const existing = await authenticatedSession(request, env);
    if (!existing) {
      return json({ session: null }, 200, { "Set-Cookie": clearCookieHeader() });
    }
    return forwardJson(request, env, "/internal/status", {}, "GET");
  }
  if (url.pathname === "/api/config" && request.method === "POST") {
    return forwardJson(request, env, "/internal/config", await readRequestJson(request));
  }
  if (url.pathname === "/api/oauth/start" && request.method === "POST") {
    return forwardJson(request, env, "/internal/oauth/start", { origin: url.origin });
  }
  if (url.pathname === "/api/accounts" && request.method === "GET") {
    return forwardJson(request, env, "/internal/accounts", {}, "GET");
  }
  if ((url.pathname === "/api/run" || url.pathname === "/api/retry") && request.method === "POST") {
    const body = await readRequestJson(request);
    return forwardJson(request, env, "/internal/run", { wait: body.wait === true });
  }
  if (url.pathname === "/api/disconnect" && request.method === "POST") {
    return forwardJson(request, env, "/internal/disconnect");
  }
  if (url.pathname === "/api/start-over" && request.method === "POST") {
    return forwardJson(request, env, "/internal/start-over");
  }
  return json({ error: { message: "not found" } }, 404);
}

async function handleOAuthCallback(
  request: Request,
  env: InstallerEnv,
  url: URL,
): Promise<Response> {
  const session = await authenticatedSession(request, env);
  const redirect = (path: string) =>
    securityHeaders(
      new Response(null, {
        status: 303,
        headers: { Location: path, "Cache-Control": "no-store" },
      }),
    );
  if (!session) return redirect("/?oauth_error=session");
  const body = {
    code: url.searchParams.get("code") ?? "",
    state: url.searchParams.get("state") ?? "",
    error: url.searchParams.get("error") ?? undefined,
    error_description: url.searchParams.get("error_description") ?? undefined,
    origin: url.origin,
  };
  const response = await session.stub.fetch("https://do/internal/oauth/callback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) return redirect("/?oauth_error=1");
  return redirect("/?connected=1");
}

export default {
  async fetch(request: Request, env: InstallerEnv, _ctx: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/oauth/callback" && request.method === "GET") {
        return await handleOAuthCallback(request, env, url);
      }
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, env, url);
      }
      if (!env.ASSETS) {
        return json({ error: { message: "static asset binding is not configured" } }, 500);
      }
      return securityHeaders(await env.ASSETS.fetch(request));
    } catch (error) {
      return json(
        { error: sanitizedErrorRecord(error) },
        error instanceof UserInputError ? 400 : 500,
      );
    }
  },
};
