import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleIntegrationProviderRoutes } from "../src/integrations-provider-routes.js";
import { isPublicRequest } from "../src/public-routes.js";
import { createConnectorProvider } from "../src/ports/connector/registry.js";
import { COMPOSIO_FIXTURE_ENV, composioFixture, composioFixtureAccount, composioFixtureUser } from "./fixtures/composio.js";

const owner = vi.hoisted(() => ({ id: "alice" }));
vi.mock("../src/gmail-routes.js", () => ({ gmailOwner: async () => owner.id }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
}));

describe("integration provider OAuth callback", () => {
  it("allows only the exact GET callback through the public request gate", () => {
    const url = "https://app.example.test/api/integrations/provider/callback";
    expect(isPublicRequest(new Request(url))).toBe(true);
    expect(isPublicRequest(new Request(url, { method: "POST" }))).toBe(false);
    expect(isPublicRequest(new Request(`${url}/extra`))).toBe(false);
    expect(isPublicRequest(new Request("https://app.example.test/api/integrations/provider/connections"))).toBe(false);
  });

  it("never reflects callback query parameters and limits scripts to its nonce", async () => {
    const url = new URL("https://app.example.test/api/integrations/provider/callback");
    url.searchParams.set("x", "</script><script>alert(1)</script>\u2028\u2029");
    url.searchParams.set("connectedAccountId", "secret-account");
    const response = await handleIntegrationProviderRoutes(new Request(url), {} as Env);
    expect(response?.status).toBe(200);
    if (!response) throw new Error("Callback route did not respond.");
    const body = await response.text();
    expect(body).not.toContain("alert(1)");
    expect(body).not.toContain("secret-account");
    expect(body).not.toContain('"query"');
    const nonce = body.match(/<script nonce="([^"]+)"/u)?.[1];
    expect(nonce).toBeTruthy();
    expect(response?.headers.get("content-security-policy")).toContain(`script-src 'nonce-${nonce}'`);
    expect(response?.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
});

describe("integration provider connection test", () => {
  it("tests only the authenticated owner's account, same-origin, and rate limits per connection behind an owner ceiling", async () => {
    const userIds: string[] = [];
    const buckets = new Map<string, number>();
    const rateLimit = {
      limit: async ({ key }: { key: string }) => {
        const count = (buckets.get(key) ?? 0) + 1;
        buckets.set(key, count);
        return { success: count <= 4 };
      },
    } as unknown as RateLimit;
    const testEnv = { CONNECTION_TEST_RATE_LIMIT: rateLimit } as Env;
    const active = { id: "ca_1", toolkit: { slug: "notion" }, auth_config: { id: "ac_1", auth_scheme: "OAUTH2" }, status: "ACTIVE" };
    const provider = createConnectorProvider({ CONNECTOR_PROVIDER: "composio", COMPOSIO_API_KEY: "fixture-key", COMPOSIO_API_BASE_URL: "http://127.0.0.1" } as Env, {
      fetchImpl: async (input) => {
        userIds.push(...new URL(String(input)).searchParams.getAll("user_ids"));
        return Response.json({ items: [active, { ...active, id: "ca_2", status: "EXPIRED" }], next_cursor: null });
      },
    });
    const [activeAccount, expiredAccount] = await provider.listConnections({ userId: "alice", includeUnavailable: true });
    const [otherOwnerAccount] = await provider.listConnections({ userId: "bob" });
    const aliceScope = userIds[0];
    userIds.length = 0;
    const test = (connectionId?: string, origin = "https://app.example.test", providerKey = "notion") => handleIntegrationProviderRoutes(new Request("https://app.example.test/api/integrations/provider/test", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ providerKey, connectionId }),
    }), testEnv, provider);
    expect((await test(activeAccount!.id, "https://evil.example.test"))?.status).toBe(403);
    expect((await test())?.status).toBe(400);
    expect(userIds).toEqual([]);
    const first = await test(activeAccount!.id);
    expect(first?.status).toBe(200);
    expect(await first?.json()).toMatchObject({ ok: true, status: "passed" });
    const expired = await test(expiredAccount!.id);
    expect(expired?.status).toBe(200);
    expect(await expired?.json()).toMatchObject({ ok: false, code: "expired_or_revoked" });
    expect(await (await test(otherOwnerAccount!.id))?.json()).toMatchObject({ ok: false, code: "not_connected" });
    expect(await (await test(activeAccount!.id, undefined, "slack"))?.json()).toMatchObject({ ok: false, code: "not_connected" });
    const second = await test(activeAccount!.id);
    expect(second?.status).toBe(429);
    expect(await second?.json()).toMatchObject({ ok: false, code: "rate_limited" });
    expect(userIds).toEqual(Array(4).fill(aliceScope));
    expect([...buckets.values()].sort((a, b) => a - b)).toEqual([1, 1, 1, 1, 5]);
  });
});

describe("integration provider owner and approval gates", () => {
  const origin = "https://app.example.test", base = `${origin}/api/integrations/provider`;
  const setup = () => {
    const fixture = composioFixture();
    fixture.accounts.push(composioFixtureAccount(composioFixtureUser("user", "alice"), "github", "ca_alice", "Alice"), composioFixtureAccount(composioFixtureUser("user", "bob"), "github", "ca_bob", "Bob"));
    return { ...fixture, provider: createConnectorProvider(COMPOSIO_FIXTURE_ENV as Env, { fetchImpl: fixture.transport as typeof fetch }) };
  };
  const post = (path: string, body: unknown, from = origin) =>
    new Request(`${base}/${path}`, { method: "POST", headers: { origin: from, "content-type": "application/json" }, body: JSON.stringify(body) });
  afterEach(() => { owner.id = "alice"; });

  it("never runs an action for a browser, because an action needs an employee approval", async () => {
    const f = setup(), [account] = await f.provider.listConnections({ userId: "alice" });
    const body = { toolkitSlug: "github", toolSlug: "github.create_issue", arguments: {}, connectionId: account!.id };
    const direct = await handleIntegrationProviderRoutes(post("execute", body), {} as Env, f.provider);
    expect(direct?.status).toBe(403);
    expect(await direct!.json()).toMatchObject({ code: "employee_action_approval_required" });
    const foreign = await handleIntegrationProviderRoutes(post("execute", body, "https://evil.example"), {} as Env, f.provider);
    expect(foreign?.status).toBe(403);
    expect(await foreign!.json()).toMatchObject({ error: "Same-origin request required." });
    expect(f.effects).toEqual([]);
  });

  it("shows only the accounts of the signed-in person, whatever the address names", async () => {
    const f = setup();
    for (const [id, label] of [["alice", "Alice"], ["bob", "Bob"]] as const) {
      owner.id = id;
      const response = await handleIntegrationProviderRoutes(new Request(`${base}/connections?userId=bob`), {} as Env, f.provider);
      const { connections } = await response!.json() as { connections: Array<{ identityLabel: string }> };
      expect(connections.map((connection) => connection.identityLabel)).toEqual([label]);
    }
  });

  it.each(["readiness=live", "collection=everything"])("refuses the unknown catalog filter %s", async (query) => {
    const f = setup();
    expect((await handleIntegrationProviderRoutes(new Request(`${base}/catalog?${query}`), {} as Env, f.provider))?.status).toBe(400);
    expect(f.transport).not.toHaveBeenCalled();
  });

  it("answers 503 for a direct session, which Composio does not support", async () => {
    expect((await handleIntegrationProviderRoutes(post("session", {}), {} as Env, setup().provider))?.status).toBe(503);
  });
});
