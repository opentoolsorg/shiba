import { describe, expect, it, vi } from "vitest";
import {
  apiKeyAllowsHttpMethod,
  authorizeV1Request,
  requireV1Read,
  requireV1Write,
  V1RateLimitError,
  type V1Principal,
} from "../src/v1-auth.js";
import { createApiKey, revokeApiKeyById } from "../src/agent-tokens.js";
import type { Env } from "../src/env.js";

function kvMemory(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => { store.set(key, value); },
    delete: async (key: string) => { store.delete(key); },
    list: async () => ({ keys: [...store.keys()].map((name) => ({ name })), list_complete: true, cacheStatus: null }),
    getWithMetadata: async () => ({ value: null, metadata: null, cacheStatus: null }),
  } as unknown as KVNamespace;
}

describe("api key scopes", () => {
  it("allows read keys on GET and blocks POST", () => {
    const principal: V1Principal = {
      principal: "bot",
      orgId: "self-hosted",
      scopes: ["api:read"],
      apiKey: { principal: "bot", scopes: ["api:read"], created: 0, revoked: false, kind: "api_key", keyId: "k" },
    };
    expect(requireV1Read(principal)).toBe(true);
    expect(requireV1Write(principal)).toBe(false);
    expect(apiKeyAllowsHttpMethod(principal, "GET")).toBe(true);
    expect(apiKeyAllowsHttpMethod(principal, "POST")).toBe(false);
  });


  it("canonicalizes mixed-case dashboard email identity without changing API-key principals", async () => {
    const env = { AGENT_TOKENS: kvMemory() } as unknown as Env;
    const session = await authorizeV1Request(new Request("http://localhost/api/v1/capabilities", {
      headers: { "CF-Access-Authenticated-User-Email": " Owner@Example.Test " },
    }), env);
    expect(session?.principal).toBe("owner@example.test");

    const minted = await createApiKey(env, { label: "case", principal: "Owner@Example.Test", scopes: ["api:read"] });
    const key = await authorizeV1Request(new Request("https://example.test/api/v1/capabilities", {
      headers: { authorization: `Bearer ${minted.token}` },
    }), env);
    expect(key?.principal).toBe("Owner@Example.Test");
  });

  it("returns null for a revoked bearer", async () => {
    const env = { AGENT_TOKENS: kvMemory() } as unknown as Env;
    const minted = await createApiKey(env, { label: "t", principal: "t", scopes: ["api:read"] });
    await revokeApiKeyById(env, "self-hosted", minted.keyId);
    const req = new Request("https://example.test/api/v1/runs", {
      headers: { authorization: `Bearer ${minted.token}` },
    });
    expect(await authorizeV1Request(req, env)).toBeNull();
  });

  it("limits each key by the Cloudflare limiter, not by KV, which refuses a second write in one second", async () => {
    const kv = kvMemory(), written = new Set<string>(), counts = new Map<string, number>();
    const env = {
      AGENT_TOKENS: { ...kv, put: async (key: string, value: string) => {
        if (written.has(key)) throw new Error("KV PUT failed: 429 Too Many Requests");
        written.add(key);
        await kv.put(key, value);
      } },
      API_KEY_RATE_LIMIT: { limit: async ({ key }: { key: string }) => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return { success: counts.get(key)! <= 3 };
      } },
    } as unknown as Env;
    const first = await createApiKey(env, { label: "a", principal: "a", scopes: ["api:read"] });
    const second = await createApiKey(env, { label: "b", principal: "b", scopes: ["api:read"] });
    const ask = (token: string) => authorizeV1Request(new Request("https://example.test/api/v1/runs", {
      headers: { authorization: `Bearer ${token}` },
    }), env);
    for (let i = 0; i < 3; i++) expect((await ask(first.token))?.principal).toBe("a");
    await expect(ask(first.token)).rejects.toBeInstanceOf(V1RateLimitError);
    expect((await ask(second.token))?.principal).toBe("b");
  });
});