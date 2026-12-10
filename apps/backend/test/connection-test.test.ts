import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { admitConnectionTest, resetConnectionTestCooldownForTests, testConnectorAccount } from "../src/connection-test.js";
import { createConnectorProvider } from "../src/ports/connector/registry.js";
import { OpenConnectorIntegrationProvider, openConnectorConnectionName } from "../src/integrations/openconnector-provider.js";

const composioEnv = { CONNECTOR_PROVIDER: "composio", COMPOSIO_API_KEY: "fixture-composio-key", COMPOSIO_API_BASE_URL: "http://127.0.0.1" } as Env;
const account = { id: "ca_alice", toolkit: { slug: "github" }, auth_config: { id: "ac_github", auth_scheme: "OAUTH2" }, status: "ACTIVE" };

/** In-memory Composio: serves only the connected-account list and records every call. */
function composio(reply: { items?: unknown[]; status?: number; unreachable?: boolean }) {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (reply.unreachable) throw new TypeError("connect ECONNREFUSED fixture-composio-key");
    if (reply.status) return new Response("private upstream body fixture-composio-key", { status: reply.status });
    if (url.pathname === "/connected_accounts") return Response.json({ items: reply.items ?? [], next_cursor: null });
    throw new Error(`Unexpected Composio request ${url.pathname}`);
  };
  return { provider: createConnectorProvider(composioEnv, { fetchImpl }), calls };
}

const args = { userId: "alice", providerKey: "github", connectionId: "" };

describe("testConnectorAccount", () => {
  beforeAll(async () => {
    const [row] = await composio({ items: [account] }).provider.listConnections({ userId: args.userId });
    args.connectionId = row!.id;
  });

  it("passes an active account using only a read of the connected-account list", async () => {
    const fake = composio({ items: [account] });
    const result = await testConnectorAccount(fake.provider, args, () => 42);
    expect(result).toMatchObject({ ok: true, status: "passed", checkedAt: 42 });
    expect(result.detail).toContain("No action was run");
    expect(fake.calls).toEqual(["GET /connected_accounts"]);
  });

  it("reports an expired sign-in", async () => {
    const result = await testConnectorAccount(composio({ items: [{ ...account, status: "EXPIRED" }] }).provider, args);
    expect(result).toMatchObject({ ok: false, status: "failed", code: "expired_or_revoked" });
    expect(result.detail).toContain("expired");
  });

  it("reports a disabled or revoked authorization", async () => {
    const result = await testConnectorAccount(composio({ items: [{ ...account, is_disabled: true }] }).provider, args);
    expect(result).toMatchObject({ ok: false, code: "expired_or_revoked" });
    expect(result.detail).toContain("revoked");
  });

  it("reports a shared account whose authorization fingerprint changed instead of passing it", async () => {
    const fake = composio({ items: [account] });
    const [row] = await fake.provider.listConnections({ userId: args.userId });
    expect(await testConnectorAccount(fake.provider, { ...args, authorizationFingerprint: row!.authorizationFingerprint! })).toMatchObject({ ok: true });
    expect(await testConnectorAccount(fake.provider, { ...args, authorizationFingerprint: "f".repeat(64) })).toMatchObject({ ok: false, code: "account_changed" });
  });

  it("reports a missing account as not connected", async () => {
    expect(await testConnectorAccount(composio({ items: [] }).provider, args)).toMatchObject({ ok: false, code: "not_connected" });
  });

  it.each(["api_key", "custom_credential"])("does not report an operator-managed %s account as revoked or reconnectable", async (authType) => {
    const row = { id: "operator-row", service: "linear", connectionName: await openConnectorConnectionName(args.userId), configured: true,
      virtual: false, source: "local", status: "active", authType, profile: { displayName: "Operator account" } };
    const provider = new OpenConnectorIntegrationProvider({
      env: { OPEN_CONNECTOR_URL: "https://connector.example.test", OPEN_CONNECTOR_ADMIN_TOKEN: "fixture-admin", OPEN_CONNECTOR_RUNTIME_TOKEN: "fixture-runtime" } as Env,
      fetchImpl: async () => Response.json([row]),
    });
    const [connection] = await provider.listConnections({ userId: args.userId, includeUnavailable: true });
    const result = await testConnectorAccount(provider, { ...args, providerKey: "linear", connectionId: connection!.id });
    expect(result).toMatchObject({ ok: false, status: "unsupported", code: "unsupported" });
    expect(result.detail).toContain("operator enrollment");
    expect(result.detail).not.toContain("revoked");
    expect(result.detail).not.toContain("Reconnect");
  });

  it("is honestly unsupported when connectors are disabled", async () => {
    const provider = createConnectorProvider({ CONNECTOR_PROVIDER: "none" } as Env);
    expect(await testConnectorAccount(provider, args)).toMatchObject({ ok: false, status: "unsupported", code: "unsupported" });
  });

  it("maps upstream rate limiting", async () => {
    expect(await testConnectorAccount(composio({ status: 429 }).provider, args)).toMatchObject({ code: "rate_limited" });
  });

  it("treats a rejected deployment credential as configuration, not as the user's account", async () => {
    expect(await testConnectorAccount(composio({ status: 401 }).provider, args)).toMatchObject({ code: "not_configured" });
  });

  it("reports an unreachable service without echoing upstream errors or secrets", async () => {
    const result = await testConnectorAccount(composio({ unreachable: true }).provider, args);
    expect(result).toMatchObject({ ok: false, code: "unreachable" });
    expect(JSON.stringify(result)).not.toContain("fixture-composio-key");
  });
});

describe("admitConnectionTest", () => {
  beforeEach(() => resetConnectionTestCooldownForTests());

  it("uses the rate-limit binding with a hashed per-connection key", async () => {
    const keys: string[] = [];
    const binding = { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: keys.length < 2 }; } } as unknown as RateLimit;
    expect(await admitConnectionTest({ CONNECTION_TEST_RATE_LIMIT: binding }, "app\0alice\0github")).toBeNull();
    expect(await admitConnectionTest({ CONNECTION_TEST_RATE_LIMIT: binding }, "app\0alice\0github")).toMatchObject({ code: "rate_limited" });
    expect(keys[0]).toMatch(/^connection-test:[a-f0-9]{64}$/);
  });

  it("falls back to an in-isolate per-connection cooldown without the binding", async () => {
    expect(await admitConnectionTest({}, "app\0alice\0github", 1_000)).toBeNull();
    expect(await admitConnectionTest({}, "app\0alice\0github", 2_000)).toMatchObject({ code: "rate_limited" });
    expect(await admitConnectionTest({}, "app\0alice\0slack", 2_000)).toBeNull();
    expect(await admitConnectionTest({}, "app\0alice\0github", 11_000)).toBeNull();
  });
});
