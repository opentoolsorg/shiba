/**
 * T29 — OAuth 2.1 authorization server on /mcp (PLAN.md §18.7).
 *
 * Pins: discovery documents; RFC 7591 public-client registration with
 * redirect-URI validation; authorize → consent → single-use code →
 * S256-checked exchange → rotating refresh; revoked and expired tokens
 * refused; grant issuance rate-limited and audited; the MCP bearer path
 * resolves `sho_` records to the same TokenRecord the registry gates on.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@cloudflare/sandbox", () => ({
  ContainerProxy: class {},
  Sandbox: class {},
  proxyToSandbox: async () => null,
  getSandbox: () => ({ destroy: async () => {} }),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: async () => ({ fetch: async () => new Response("{}", { status: 404 }) }),
  routeAgentRequest: async () => null,
}));
vi.mock("@cloudflare/think", () => ({ Think: class {
  onStart() {}
  getTools() { return {}; }
  onRequest() { return new Response(null, { status: 404 }); }
} }));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({ execute: vi.fn() }) }));
vi.mock("agents/mcp", () => ({
  createMcpHandler: () => ({ fetch: async () => Response.json({ mcp: "served" }), notify: {} }),
}));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));

import worker from "../src/index.js";
import type { Env } from "../src/env.js";
import { createToken } from "../src/agent-tokens.js";
import { handleOAuth, verifyOAuthAccessToken } from "../src/oauth-mcp.js";
import { externalMcpD1 } from "./fixtures/external-mcp-schema.js";

class FakeKV {
  readonly map = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }
  async put(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async list() {
    return { keys: [], list_complete: true, cursor: "", cacheStatus: null };
  }
}

function makeEnv() {
  const kv = new FakeKV();
  const { database: d1, sqlite } = externalMcpD1();
  const counts = new Map<string, number>();
  const env = {
    MCP_RATE_LIMIT: { limit: async () => ({ success: true }) },
    OAUTH_RATE_LIMIT: { limit: async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= 10 };
    } },
    AGENT_TOKENS: kv as unknown as KVNamespace,
    AGENT_AUDIT: d1,
  } as unknown as Env;
  return { env, kv, d1, sqlite };
}

const ORIGIN = "https://worker.example.com";
const OWNER = "owner@example.com";
const REDIRECT = "http://localhost:8787/callback";

async function register(env: Env, redirectUri = REDIRECT) {
  const response = await handleOAuth(
    new Request(`${ORIGIN}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "test-client", redirect_uris: [redirectUri] }),
    }),
    env, null,
  );
  return { response, body: (await response!.json()) as Record<string, unknown> };
}

async function shaB64(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function authorizeParams(clientId: string, challenge: string): URLSearchParams {
  return new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: REDIRECT,
    code_challenge: challenge, code_challenge_method: "S256",
    scope: "runs:read email:read", state: "s1",
  });
}

async function consentToken(env: Env, params: URLSearchParams, owner: string | null = OWNER) {
  // GET mints the single-use token bound to this exact request + owner and
  // renders it into the form's hidden field — POST must present it back.
  const get = await handleOAuth(new Request(`${ORIGIN}/oauth/authorize?${params}`), env, owner);
  const html = await get!.text();
  return { get, consent: /name="consent" value="([^"]+)"/.exec(html)?.[1] };
}

async function authorizePost(env: Env, clientId: string, verifier: string, owner: string | null = OWNER) {
  const params = authorizeParams(clientId, await shaB64(verifier));
  const { consent } = await consentToken(env, params, owner);
  return handleOAuth(
    new Request(`${ORIGIN}/oauth/authorize?${params}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ confirm: "yes", ...(consent !== undefined ? { consent } : {}) }).toString(),
    }),
    env, owner,
  );
}

async function exchange(env: Env, clientId: string, code: string, verifier: string) {
  return handleOAuth(
    new Request(`${ORIGIN}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", client_id: clientId,
        redirect_uri: REDIRECT, code, code_verifier: verifier,
      }).toString(),
    }),
    env, null,
  );
}

async function fullGrant(env: Env) {
  const { body } = await register(env);
  const clientId = body.client_id as string;
  const verifier = "v".repeat(64);
  const auth = await authorizePost(env, clientId, verifier);
  const code = new URL(auth!.headers.get("location")!).searchParams.get("code")!;
  const tokenResponse = await exchange(env, clientId, code, verifier);
  return { clientId, token: (await tokenResponse!.json()) as Record<string, unknown> };
}

describe("discovery", () => {
  it("serves the authorization-server and protected-resource documents", async () => {
    const { env } = makeEnv();
    const as = await handleOAuth(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env, null);
    const meta = (await as!.json()) as Record<string, unknown>;
    expect(meta.issuer).toBe(ORIGIN);
    expect(meta.token_endpoint).toBe(`${ORIGIN}/oauth/token`);
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    const pr = await handleOAuth(new Request(`${ORIGIN}/.well-known/oauth-protected-resource`), env, null);
    expect(((await pr!.json()) as Record<string, unknown>).resource).toBe(`${ORIGIN}/mcp`);
  });
});

describe("register", () => {
  it("mints a public client and echoes the OAuth profile", async () => {
    const { env } = makeEnv();
    const { response, body } = await register(env);
    expect(response!.status).toBe(201);
    expect(body.client_id).toMatch(/^shc_[0-9a-f]+$/);
    expect(body.client_secret).toBeUndefined();
    expect(body.token_endpoint_auth_method).toBe("none");
  });

  it.each(["null", "[]", "5", "{"])("refuses the body %s as client metadata", async (body) => {
    const response = await handleOAuth(new Request(`${ORIGIN}/oauth/register`, { method: "POST", body }), makeEnv().env, null);
    expect(response!.status).toBe(400);
    expect(await response!.json()).toMatchObject({ error: "invalid_client_metadata" });
  });

  it("refuses non-https, non-loopback, and fragment-bearing redirect URIs", async () => {
    const { env } = makeEnv();
    for (const bad of ["http://evil.example.com/cb", "file:///etc/passwd", "https://ok.example.com/cb#frag"]) {
      const { response } = await register(env, bad);
      expect(response!.status).toBe(400);
    }
  });
});

describe("authorize + exchange", () => {
  it("GET renders a consent page; POST confirms → 302 with a code and state", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    const get = await handleOAuth(
      new Request(`${ORIGIN}/oauth/authorize?${new URLSearchParams({
        response_type: "code", client_id: body.client_id as string, redirect_uri: REDIRECT,
        code_challenge: await shaB64("x".repeat(64)), code_challenge_method: "S256", scope: "runs:read",
      })}`),
      env, OWNER,
    );
    expect(get!.headers.get("content-type")).toContain("text/html");
    const post = await authorizePost(env, body.client_id as string, "v".repeat(64));
    expect(post!.status).toBe(302);
    const location = new URL(post!.headers.get("location")!);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get("state")).toBe("s1");
    expect(location.searchParams.get("code")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses consent without an owner identity or an admin:tokens bearer", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    const denied = await authorizePost(env, body.client_id as string, "v".repeat(64), null);
    expect(denied!.status).toBe(403);
    // Admin bearer path: the owner alternative for Access-less deploys.
    const admin = await createToken(env, "ops", ["admin:tokens"]);
    const adminParams = authorizeParams(body.client_id as string, await shaB64("v".repeat(64)));
    const adminGet = await handleOAuth(
      new Request(`${ORIGIN}/oauth/authorize?${adminParams}`, {
        headers: { authorization: `Bearer ${admin.token}` },
      }),
      env, null,
    );
    const consent = /name="consent" value="([^"]+)"/.exec(await adminGet!.text())?.[1];
    const confirmed = await handleOAuth(
      new Request(`${ORIGIN}/oauth/authorize?${adminParams}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${admin.token}` },
        body: new URLSearchParams({ confirm: "yes", ...(consent !== undefined ? { consent } : {}) }).toString(),
      }),
      env, null,
    );
    expect(confirmed!.status).toBe(302);
  });

  it("POST without the minted consent token is refused — the form can't be forged", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    const params = authorizeParams(body.client_id as string, await shaB64("v".repeat(64)));
    // A third-party page can submit the form on a signed-in owner's behalf
    // only if it holds the token — it can't read the rendered hidden field.
    const forged = await handleOAuth(
      new Request(`${ORIGIN}/oauth/authorize?${params}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "confirm=yes",
      }),
      env, OWNER,
    );
    expect(forged!.status).toBe(400);
    const error = (await forged!.json()) as { error: string };
    expect(error.error).toBe("invalid_request");
  });

  it("the consent token is single-use and bound to the request + owner it was minted for", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    const clientId = body.client_id as string;
    const challenge = await shaB64("v".repeat(64));
    const params = authorizeParams(clientId, challenge);
    const post = (p: URLSearchParams, consent: string, owner: string | null = OWNER) =>
      handleOAuth(
        new Request(`${ORIGIN}/oauth/authorize?${p}`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ confirm: "yes", consent }).toString(),
        }),
        env, owner,
      );

    const { consent: token } = await consentToken(env, params);
    if (token === undefined) throw new Error("consent field missing from the rendered form");
    // Right request, right token, right owner → code issued…
    expect((await post(params, token))!.status).toBe(302);
    // …and the same token can't mint a second code.
    expect((await post(params, token))!.status).toBe(400);

    // A token minted for one request cannot approve a different one.
    const { consent: token2 } = await consentToken(env, params);
    if (token2 === undefined) throw new Error("consent field missing from the rendered form");
    const otherParams = authorizeParams(clientId, await shaB64("w".repeat(64)));
    expect((await post(otherParams, token2))!.status).toBe(400);

    // Nor can a different owner spend a token minted to someone else.
    const { consent: token3 } = await consentToken(env, params);
    if (token3 === undefined) throw new Error("consent field missing from the rendered form");
    expect((await post(params, token3, "mallory@example.com"))!.status).toBe(400);
  });

  it("rejects an unregistered redirect_uri and unknown scopes", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    const challenge = await shaB64("x".repeat(64));
    const badUri = await handleOAuth(
      new Request(`${ORIGIN}/oauth/authorize?${new URLSearchParams({
        response_type: "code", client_id: body.client_id as string,
        redirect_uri: "http://localhost:9999/other", code_challenge: challenge,
        code_challenge_method: "S256", scope: "runs:read",
      })}`, { method: "POST", body: "confirm=yes" }),
      env, OWNER,
    );
    expect(badUri!.status).toBe(400);
    const badScope = await handleOAuth(
      new Request(`${ORIGIN}/oauth/authorize?${new URLSearchParams({
        response_type: "code", client_id: body.client_id as string, redirect_uri: REDIRECT,
        code_challenge: challenge, code_challenge_method: "S256", scope: "runs:read admin:god",
      })}`, { method: "POST", body: "confirm=yes" }),
      env, OWNER,
    );
    expect(badScope!.status).toBe(400);
  });

  it("issues a token pair on a valid S256 exchange and refuses replays", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    const clientId = body.client_id as string;
    const verifier = "v".repeat(64);
    const auth = await authorizePost(env, clientId, verifier);
    const code = new URL(auth!.headers.get("location")!).searchParams.get("code")!;

    const badVerifier = await exchange(env, clientId, code, "wrong".padEnd(64, "w"));
    expect(badVerifier!.status).toBe(400); // invalid_grant AND the code is burned

    const auth2 = await authorizePost(env, clientId, verifier);
    const code2 = new URL(auth2!.headers.get("location")!).searchParams.get("code")!;
    const ok = await exchange(env, clientId, code2, verifier);
    const token = (await ok!.json()) as Record<string, unknown>;
    expect(token.access_token).toMatch(/^sho_/);
    expect(token.refresh_token).toMatch(/^shr_/);
    expect(token.token_type).toBe("Bearer");
    // Single-use: the same code cannot exchange twice.
    const replay = await exchange(env, clientId, code2, verifier);
    expect(replay!.status).toBe(400);
  });

  it("resolves an access token to the gated TokenRecord; revoked and static tokens behave", async () => {
    const { env } = makeEnv();
    const { token } = await fullGrant(env);
    const record = await verifyOAuthAccessToken(env, token.access_token as string);
    expect(record?.principal).toContain("oauth:");
    expect(record?.scopes).toEqual(["runs:read", "email:read"]);
    await handleOAuth(new Request(`${ORIGIN}/oauth/revoke`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: token.access_token as string }).toString(),
    }), env, null);
    expect(await verifyOAuthAccessToken(env, token.access_token as string)).toBeNull();
  });

  it("rotates refresh tokens — the presented one is dead after use", async () => {
    const { env } = makeEnv();
    const { token } = await fullGrant(env);
    const refresh = async (rt: string) => handleOAuth(new Request(`${ORIGIN}/oauth/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: rt }).toString(),
    }), env, null);
    const rotated = (await (await refresh(token.refresh_token as string))!.json()) as Record<string, unknown>;
    expect(rotated.access_token).toMatch(/^sho_/);
    expect(rotated.refresh_token).not.toBe(token.refresh_token);
    // The rotated-out refresh is refused, not replayed.
    expect((await refresh(token.refresh_token as string))!.status).toBe(401);
  });

  it("returns 503 on revoke when the credential store read fails", async () => {
    const { env, kv } = makeEnv();
    const { token } = await fullGrant(env);
    const originalGet = kv.get.bind(kv);
    kv.get = async (key: string) => {
      if (String(key).includes("oauth_at_")) throw new Error("kv down");
      return originalGet(key);
    };
    const response = await handleOAuth(new Request(`${ORIGIN}/oauth/revoke`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: token.access_token as string }).toString(),
    }), env, null);
    expect(response!.status).toBe(503);
  });

  it("allows only one concurrent refresh rotation to succeed", async () => {
    const { env } = makeEnv();
    const { token } = await fullGrant(env);
    const refresh = () => handleOAuth(new Request(`${ORIGIN}/oauth/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token as string }).toString(),
    }), env, null);
    const [first, second] = await Promise.all([refresh(), refresh()]);
    const statuses = [first!.status, second!.status].sort();
    expect(statuses.every((status) => status === 200 || status === 400 || status === 401)).toBe(true);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
  });
});

describe("rate limiting + audit", () => {
  it("rate-limits grant issuance and audits the register call", async () => {
    const { env, sqlite } = makeEnv();
    for (let i = 0; i < 10; i++) expect((await register(env)).response!.status).toBe(201);
    const over = await register(env);
    expect(over.response!.status).toBe(429);
    const auditRows = sqlite.prepare("SELECT tool FROM audit_log WHERE tool = 'oauth.register'").all() as { tool: string }[];
    expect(auditRows.length).toBeGreaterThan(0);
  });
});

describe("authorize issuance rate limiting", () => {
  it("uses a dedicated budget independent of MCP traffic and registration", async () => {
    const { env } = makeEnv();
    env.MCP_RATE_LIMIT = { limit: vi.fn(async () => ({ success: false })) } as RateLimit;
    let clientId = "";
    for (let i = 0; i < 10; i++) {
      const { response, body } = await register(env);
      expect(response!.status).toBe(201);
      clientId = body.client_id as string;
    }
    expect((await register(env)).response!.status).toBe(429);
    for (let i = 0; i < 10; i++) {
      expect((await authorizePost(env, clientId, "v".repeat(64)))!.status).toBe(302);
    }
    expect((await authorizePost(env, clientId, "v".repeat(64)))!.status).toBe(429);
    expect(env.MCP_RATE_LIMIT.limit).not.toHaveBeenCalled();
  });
});

describe("rate limiter availability", () => {
  it("denies issuance if the binding is absent or fails", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    delete env.OAUTH_RATE_LIMIT;
    expect((await register(env)).response!.status).toBe(429);
    expect((await authorizePost(env, body.client_id as string, "v".repeat(64)))!.status).toBe(429);
    env.OAUTH_RATE_LIMIT = { limit: async () => { throw new Error("unavailable"); } } as RateLimit;
    expect((await register(env)).response!.status).toBe(429);
    expect((await authorizePost(env, body.client_id as string, "v".repeat(64)))!.status).toBe(429);
  });
});

describe("worker wiring", () => {
  const ctx = { waitUntil: (p: Promise<unknown>) => p } as unknown as ExecutionContext;

  it("a bare /mcp 401 advertises the protected-resource metadata", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(new Request(`${ORIGIN}/mcp`, { method: "POST" }), env, ctx);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("oauth-protected-resource");
  });

  it("redirects a signed-out browser on /oauth/authorize to sign-in with a return path", async () => {
    const { env } = makeEnv();
    const query = "response_type=code&client_id=c1&state=s1";
    const response = await worker.fetch(
      new Request(`${ORIGIN}/oauth/authorize?${query}`, { headers: { accept: "text/html,*/*" } }),
      env, ctx,
    );
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(location.origin).toBe(ORIGIN);
    expect(location.pathname).toBe("/");
    expect(location.searchParams.get("next")).toBe(`/oauth/authorize?${query}`);
  });

  it("keeps the JSON 401 on /oauth/authorize for non-browser callers", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request(`${ORIGIN}/oauth/authorize?client_id=c1`, { headers: { accept: "application/json" } }),
      env, ctx,
    );
    expect(response.status).toBe(401);
    expect(((await response.json()) as Record<string, unknown>).error).toBe("Authentication required.");
  });

  it("serves discovery documents through the worker unauthenticated", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env, ctx,
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as Record<string, unknown>).issuer).toBe(ORIGIN);
  });

  it("an OAuth access token authenticates /mcp like a static token", async () => {
    const { env } = makeEnv();
    const { token } = await fullGrant(env);
    const response = await worker.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" },
      }),
      env, ctx,
    );
    expect(response.status).toBe(200);
  });
});


async function grantWithScope(env: Env, scope: string, existingClientId?: string) {
  const clientId = existingClientId ?? (await register(env)).body.client_id as string;
  const verifier = "v".repeat(64);
  const params = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: REDIRECT,
    code_challenge: await shaB64(verifier), code_challenge_method: "S256",
    scope, state: "tier-state",
  });
  const { consent } = await consentToken(env, params);
  const auth = await handleOAuth(
    new Request(`${ORIGIN}/oauth/authorize?${params}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ confirm: "yes", ...(consent !== undefined ? { consent } : {}) }).toString(),
    }),
    env, OWNER,
  );
  if (auth!.status !== 302) return { clientId, auth, token: null as Record<string, unknown> | null };
  const code = new URL(auth!.headers.get("location")!).searchParams.get("code")!;
  const tokenResponse = await exchange(env, clientId, code, verifier);
  return { clientId, auth, token: (await tokenResponse!.json()) as Record<string, unknown> };
}

describe("product scope tiers", () => {
  it("advertises tier aliases alongside granular scopes", async () => {
    const { env } = makeEnv();
    const response = await handleOAuth(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env, null);
    const metadata = (await response!.json()) as { scopes_supported: string[] };
    expect(metadata.scopes_supported).toEqual(expect.arrayContaining(["read", "read-write", "everything", "runs:read"]));
  });



  it("uses discovered protected-resource scopes as a valid client fallback", async () => {
    const { env } = makeEnv();
    const response = await handleOAuth(new Request(`${ORIGIN}/.well-known/oauth-protected-resource`), env, null);
    const metadata = (await response!.json()) as { scopes_supported: string[] };
    expect(metadata.scopes_supported).not.toEqual(expect.arrayContaining(["read", "read-write", "everything"]));
    const { token } = await grantWithScope(env, metadata.scopes_supported.join(" "));
    expect(typeof token?.access_token).toBe("string");
  });

  it("expands read to read-only granular scopes and labels the grant read", async () => {
    const { env, sqlite } = makeEnv();
    const { token } = await grantWithScope(env, "read");
    expect(typeof token?.access_token).toBe("string");
    expect(String(token?.scope).split(" ").sort()).toEqual([
      "email:read", "gmail:read", "integrations:read", "knowledge:read", "memory:read", "rooms:read", "runs:read",
    ].sort());
    expect(String(token?.scope)).not.toContain("email:draft");
    expect(sqlite.prepare("SELECT access FROM mcp_grants").get()).toEqual({ access: "read" });
  });

  it("expands read-write only to Shiba-owned writes", async () => {
    const { env, sqlite } = makeEnv();
    const { token } = await grantWithScope(env, "read-write");
    const scopes = String(token?.scope).split(" ");
    expect(scopes).toEqual(expect.arrayContaining(["email:draft", "memory:write", "email:read"]));
    expect(scopes).not.toContain("email:send");
    expect(scopes).not.toContain("sandbox:exec");
    expect(scopes).not.toContain("mcp:external");
    expect(sqlite.prepare("SELECT access FROM mcp_grants").get()).toEqual({ access: "write" });
  });

  it("expands everything without administration or public API-key scopes", async () => {
    const { env, sqlite } = makeEnv();
    const { token } = await grantWithScope(env, "everything");
    const scopes = String(token?.scope).split(" ");
    expect(scopes).toEqual(expect.arrayContaining(["email:send", "email:delete", "sandbox:exec", "mcp:external", "integrations:execute"]));
    expect(scopes).not.toContain("admin:tokens");
    expect(scopes).not.toContain("api:read");
    expect(scopes).not.toContain("api:write");
    expect(sqlite.prepare("SELECT access FROM mcp_grants").get()).toEqual({ access: "full" });
  });

  it("refuses mixed or multiple tier aliases instead of guessing intent", async () => {
    const { env } = makeEnv();
    const { body } = await register(env);
    for (const scope of ["read email:read", "read everything"]) {
      const response = await handleOAuth(new Request(`${ORIGIN}/oauth/authorize?${new URLSearchParams({
        response_type: "code", client_id: body.client_id as string, redirect_uri: REDIRECT,
        code_challenge: await shaB64("x".repeat(64)), code_challenge_method: "S256", scope,
      })}`), env, OWNER);
      expect(response!.status).toBe(400);
      expect(((await response!.json()) as { error: string }).error).toBe("invalid_scope");
    }
  });
});


describe("reauthorized grant families", () => {
  it("invalidates broader access and refresh material after a narrower reauthorization", async () => {
    const { env, sqlite } = makeEnv();
    const first = await grantWithScope(env, "everything");
    expect(typeof first.token?.access_token).toBe("string");
    const second = await grantWithScope(env, "read", first.clientId);
    expect(String(second.token?.scope)).not.toContain("sandbox:exec");
    const grant = sqlite.prepare("SELECT access, family_version, refresh_version FROM mcp_grants").get() as { access: string; family_version: number; refresh_version: number };
    expect(grant).toEqual({ access: "read", family_version: 1, refresh_version: 0 });

    const ctx = { waitUntil: (p: Promise<unknown>) => p } as unknown as ExecutionContext;
    const oldMcp = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${first.token?.access_token}`, "content-type": "application/json" },
    }), env, ctx);
    expect(oldMcp.status).toBe(401);
    const newMcp = await worker.fetch(new Request(`${ORIGIN}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${second.token?.access_token}`, "content-type": "application/json" },
    }), env, ctx);
    expect(newMcp.status).toBe(200);

    const oldRefresh = await handleOAuth(new Request(`${ORIGIN}/oauth/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: first.token?.refresh_token as string }).toString(),
    }), env, null);
    expect(oldRefresh!.status).toBe(400);
    expect(((await oldRefresh!.json()) as { error_description?: string }).error_description).toContain("superseded");
  });

  it("a newer narrow consent invalidates an older broad unredeemed authorization code", async () => {
    const { env, sqlite } = makeEnv();
    const first = await grantWithScope(env, "everything");
    const verifier = "v".repeat(64);
    const paramsFor = (scope: string) => new URLSearchParams({
      response_type: "code", client_id: first.clientId, redirect_uri: REDIRECT,
      code_challenge: "", code_challenge_method: "S256", scope, state: "stale",
    });
    // Reuse distinct challenges while keeping the helper's exact consent binding.
    const broadParams = paramsFor("everything");
    broadParams.set("code_challenge", await shaB64(`${verifier}b`));
    const broadConsent = (await consentToken(env, broadParams)).consent;
    const broadAuth = await handleOAuth(new Request(`${ORIGIN}/oauth/authorize?${broadParams}`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ confirm: "yes", ...(broadConsent ? { consent: broadConsent } : {}) }).toString(),
    }), env, OWNER);
    const broadCode = new URL(broadAuth!.headers.get("location")!).searchParams.get("code")!;
    const narrow = await grantWithScope(env, "read", first.clientId);
    expect(narrow.token?.access_token).toBeTypeOf("string");
    const stale = await exchange(env, first.clientId, broadCode, `${verifier}b`);
    expect(stale!.status).toBe(400);
    expect(((await stale!.json()) as { error_description?: string }).error_description).toContain("superseded consent");
    expect(sqlite.prepare("SELECT access, family_version FROM mcp_grants").get()).toEqual({ access: "read", family_version: 2 });
  });

  it("a same-tier reauthorization also rotates the family and updates display authority on upgrade", async () => {
    const { env, sqlite } = makeEnv();
    const first = await grantWithScope(env, "read");
    const second = await grantWithScope(env, "everything", first.clientId);
    expect(String(second.token?.scope)).toContain("sandbox:exec");
    expect(sqlite.prepare("SELECT access, family_version FROM mcp_grants").get()).toEqual({ access: "full", family_version: 1 });
    const third = await grantWithScope(env, "everything", first.clientId);
    expect(typeof third.token?.access_token).toBe("string");
    expect(sqlite.prepare("SELECT access, family_version FROM mcp_grants").get()).toEqual({ access: "full", family_version: 2 });
  });
});
