import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { testGitHubCredential } from "../src/github-auth.js";

const PAT = "github_pat_fixture_secret";

/** In-memory GitHub REST: records each request and answers with the given response. */
function github(reply: () => Response) {
  const calls: { method: string; path: string; authorization: string | null }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", path: new URL(String(input)).pathname, authorization: new Headers(init?.headers).get("authorization") });
    return reply();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

async function appPrivateKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`;
}

describe("testGitHubCredential", () => {
  it("checks a PAT with one read-only GET /user and returns no identity or secret", async () => {
    const fake = github(() => Response.json({ login: "operator-login" }));
    const result = await testGitHubCredential({ GITHUB_TOKEN: PAT } as Env, fake.fetchImpl);
    expect(result).toMatchObject({ ok: true, status: "passed" });
    expect(fake.calls).toEqual([{ method: "GET", path: "/user", authorization: `Bearer ${PAT}` }]);
    expect(JSON.stringify(result)).not.toMatch(/operator-login|github_pat/);
  });

  it("reads the App installation with the App JWT, never minting an installation token", async () => {
    const fake = github(() => Response.json({ id: 7, suspended_at: null }));
    const env = { GITHUB_APP_ID: "123", GITHUB_APP_PRIVATE_KEY: await appPrivateKey(), GITHUB_APP_INSTALLATION_ID: "7" } as Env;
    expect(await testGitHubCredential(env, fake.fetchImpl)).toMatchObject({ ok: true, status: "passed" });
    expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual(["GET /app/installations/7"]);
  });

  it("reports a suspended App installation", async () => {
    const fake = github(() => Response.json({ id: 7, suspended_at: "2026-01-01T00:00:00Z" }));
    const env = { GITHUB_APP_ID: "123", GITHUB_APP_PRIVATE_KEY: await appPrivateKey(), GITHUB_APP_INSTALLATION_ID: "7" } as Env;
    expect(await testGitHubCredential(env, fake.fetchImpl)).toMatchObject({ ok: false, code: "expired_or_revoked" });
  });

  it("is unsupported for per-repository App installations only", async () => {
    const fake = github(() => { throw new Error("no request expected"); });
    const env = { GITHUB_APP_ID: "123", GITHUB_APP_PRIVATE_KEY: "unused", GITHUB_APP_REPO_INSTALLATIONS: '{"o/r":7}' } as Env;
    expect(await testGitHubCredential(env, fake.fetchImpl)).toMatchObject({ ok: false, status: "unsupported" });
    expect(fake.calls).toEqual([]);
  });

  it("reports an unreadable App private key as configuration", async () => {
    const env = { GITHUB_APP_ID: "123", GITHUB_APP_PRIVATE_KEY: "not a key", GITHUB_APP_INSTALLATION_ID: "7" } as Env;
    expect(await testGitHubCredential(env, github(() => new Response(null)).fetchImpl)).toMatchObject({ code: "not_configured" });
  });

  it("reports no credential as not configured", async () => {
    expect(await testGitHubCredential({} as Env, github(() => new Response(null)).fetchImpl)).toMatchObject({ code: "not_configured" });
  });

  it.each([
    [new Response("bad", { status: 401 }), "expired_or_revoked"],
    [new Response("limit", { status: 403, headers: { "x-ratelimit-remaining": "0" } }), "rate_limited"],
    [new Response("forbidden", { status: 403 }), "missing_scope"],
    [new Response("missing", { status: 404 }), "not_connected"],
    [new Response("down", { status: 502 }), "unreachable"],
  ])("maps GitHub HTTP failures to a plain-language reason (%#)", async (response, code) => {
    expect(await testGitHubCredential({ GITHUB_TOKEN: PAT } as Env, github(() => response).fetchImpl)).toMatchObject({ ok: false, code });
  });

  it("reports a network failure as unreachable without echoing it", async () => {
    const fake = github(() => { throw new Error(PAT); });
    const result = await testGitHubCredential({ GITHUB_TOKEN: PAT } as Env, fake.fetchImpl);
    expect(result).toMatchObject({ code: "unreachable" });
    expect(JSON.stringify(result)).not.toContain(PAT);
  });
});
