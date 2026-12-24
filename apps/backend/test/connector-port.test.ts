import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { connectorProviderContract, type ConnectorContractFactory } from "../src/ports/connector/contract.js";
import { createConnectorProvider } from "../src/ports/connector/registry.js";
import { COMPOSIO_FIXTURE_ENV, composioFixture, composioFixtureAccount, composioFixtureUser, type ComposioFixtureAccount } from "./fixtures/composio.js";

const composioEnv = {
  CONNECTOR_PROVIDER: "composio",
  COMPOSIO_API_KEY: "fixture-composio",
  COMPOSIO_API_BASE_URL: "http://127.0.0.1",
} as Env;
const aliceComposioUser = "u_d6044b5742bbad56229b41f1bfe630c4";
const composioToolkit = { slug: "github", name: "GitHub", auth_schemes: ["OAUTH2"], composio_managed_auth_schemes: ["OAUTH2"], meta: { description: "GitHub" } };
const composioToolkitDetail = { slug: "github", name: "GitHub", composio_managed_auth_schemes: ["OAUTH2"], auth_config_details: [{ mode: "OAUTH2" }], meta: { description: "GitHub" } };
const composioAccount = { id: "ca_alice", toolkit: { slug: "github" }, auth_config: { id: "ac_github", auth_scheme: "OAUTH2" }, status: "ACTIVE", data: { displayName: "Alice" } };

function composioContractFactory(configured: boolean): ConnectorContractFactory {
  return {
    configured,
    async create(options = {}) {
      const calls: Array<{ path: string; method: string; body: unknown }> = [];
      let linked = false;
      const fetchImpl: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        const path = url.pathname;
        const method = init?.method ?? "GET";
        calls.push({ path: `${path}${url.search}`, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (options.status) return new Response("private upstream body", { status: options.status });
        if (path === "/toolkits") return Response.json({ items: [composioToolkit], next_cursor: null, total_items: 1 });
        if (path === "/toolkits/github") return Response.json(composioToolkitDetail);
        if (path === "/auth_configs") return Response.json({ items: [{ id: "ac_github", auth_scheme: "OAUTH2", is_composio_managed: true, toolkit: { slug: "github" } }] });
        if (path === "/connected_accounts" && method === "GET") {
          const owned = url.searchParams.getAll("user_ids").includes(aliceComposioUser);
          return Response.json({ items: (options.connected || linked) && owned ? [composioAccount] : [], next_cursor: null });
        }
        if (path === "/connected_accounts/link" && method === "POST") { linked = true; return Response.json({ redirect_url: "https://github.example.test/authorize", link_token: "link-token", expires_at: "2026-12-31T23:59:59Z", connected_account_id: "ca_alice" }); }
        if (path.startsWith("/connected_accounts/ca_alice") && method === "DELETE") return Response.json({ success: true, revoke_job_id: "revoke_job" });
        if (path === "/tools") return Response.json({ items: [{ slug: "GITHUB_GET_CURRENT_USER", name: "Current user", toolkit: { slug: "github" }, input_parameters: { type: "object", properties: {} } }], next_cursor: null });
        if (path === "/tools/execute/GITHUB_GET_CURRENT_USER" && method === "POST") return options.execute?.() ?? Response.json({ successful: true, data: { login: "alice" }, error: null });
        throw new Error(`Unexpected fake Composio request: ${method} ${path}${url.search}`);
      };
      return { provider: createConnectorProvider(configured ? composioEnv : { CONNECTOR_PROVIDER: "none" } as Env, { fetchImpl }), calls,
        expectedExecuteBody: { connected_account_id: "ca_alice", user_id: aliceComposioUser, arguments: {}, version: "latest" },
        expectedDelete: { path: "/connected_accounts/ca_alice?revoke_on_delete=true", body: undefined } };
    },
  };
}

connectorProviderContract("Composio", composioContractFactory(true));

async function sha256Json(parts: string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("Composio connector identity contract", () => {
  it("binds consent fingerprints and execution to the derived user and owned account", async () => {
    const { provider, calls } = await composioContractFactory(true).create({ connected: true });
    const [account] = await provider.listConnections({ userId: "alice" });
    const expected = await sha256Json([aliceComposioUser, "github", "ca_alice", "ac_github"]);
    expect(account).toMatchObject({ id: `cmp_${expected}`, authorizationFingerprint: expected, provider: "composio" });

    expect(await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: account?.id ?? "" })).toMatchObject({ ok: true, status: "completed" });
    const execution = calls.find((call) => call.method === "POST" && call.path.startsWith("/tools/execute/"));
    expect(execution?.body).toEqual({ connected_account_id: "ca_alice", user_id: aliceComposioUser, arguments: {}, version: "latest" });
  });

  it("uses the same consent fingerprint when Connect Link creation is later listed", async () => {
    const { provider } = await composioContractFactory(true).create({ connected: false });
    const begun = await provider.beginConnect({ userId: "alice", providerKey: "github", callbackOrigin: "https://shiba.example.test" });
    expect(begun).toMatchObject({ ok: true, connectionId: expect.stringMatching(/^cmp_[a-f0-9]{64}$/) });
    const [listed] = await provider.listConnections({ userId: "alice" });
    expect(begun.authorizationFingerprint).toBe(listed?.authorizationFingerprint);
    expect(begun.connectionId).toBe(listed?.id);
  });

  it("reads single-toolkit auth capability without auth_schemes", async () => {
    const { provider, calls } = await composioContractFactory(true).create();
    const catalog = await provider.listCatalog({ userId: "alice", services: ["github"], limit: 5 });
    expect(catalog.items[0]).toMatchObject({ providerKey: "github", connectable: true, setupState: "ready", authTypes: ["oauth2"] });
    expect(calls.some((call) => call.path === "/toolkits/github")).toBe(true);
  });

  it("classifies caller cancellation distinctly", async () => {
    const { provider } = await composioContractFactory(true).create({ connected: true });
    const controller = new AbortController();
    controller.abort();
    const result = await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: "unused", signal: controller.signal });
    expect(result).toMatchObject({ ok: false, status: "cancelled", code: "cancelled", error: "Composio action cancelled before dispatch; no external effect was possible.", cancelledBeforeDispatch: true });
  });
});

describe("Composio pagination and revocation edge contracts", () => {
  function paginatedProvider(deleteResult: unknown = { success: true, revoke_job_id: "revoke_job_page2" }, executeHook?: () => void, firstNextCursor = "page-2") {
    const calls: Array<{ path: string; method: string }> = [];
    let linked = false;
    const other = { ...composioAccount, id: "ca_other" };
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input)), path = url.pathname, method = init?.method ?? "GET";
      calls.push({ path: `${path}${url.search}`, method });
      if (path === "/connected_accounts" && method === "GET") {
        const cursor = url.searchParams.get("cursor");
        if (!linked) return Response.json({ items: [], next_cursor: null });
        if (!cursor) return Response.json({ items: [other], next_cursor: firstNextCursor });
        if (cursor === "page-2") return Response.json({ items: [composioAccount], next_cursor: null });
      }
      if (path === "/connected_accounts/link" && method === "POST") { linked = true; return Response.json({ redirect_url: "https://github.example.test/authorize", link_token: "link-token", expires_at: "2026-12-31T23:59:59Z", connected_account_id: "ca_alice" }); }
      if (path === "/auth_configs") return Response.json({ items: [{ id: "ac_github", auth_scheme: "OAUTH2", is_composio_managed: true, toolkit: { slug: "github" } }] });
      if (path.startsWith("/connected_accounts/ca_") && method === "DELETE") return Response.json(deleteResult);
      if (path === "/tools/execute/GITHUB_GET_CURRENT_USER" && method === "POST") { executeHook?.(); if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError"); return Response.json({ successful: true, data: { login: "alice" }, error: null }); }
      throw new Error(`Unexpected paginated fake request: ${method}${path}${url.search}`);
    };
    return { provider: createConnectorProvider(composioEnv, { fetchImpl }), calls, setLinked: () => { linked = true; } };
  }

  it("follows connected-account cursors so a page-two account reconciles consent and executes", async () => {
    const { provider, calls, setLinked } = paginatedProvider();
    const begun = await provider.beginConnect({ userId: "alice", providerKey: "github", callbackOrigin: "https://shiba.example.test" });
    expect(begun.ok).toBe(true);
    setLinked();
    const rows = await provider.listConnections({ userId: "alice" });
    const listed = rows.find((row) => row.id === begun.connectionId);
    expect(listed).toBeTruthy();
    expect(listed?.authorizationFingerprint).toBe(begun.authorizationFingerprint);
    const executed = await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: listed?.id ?? "" });
    expect(executed).toMatchObject({ ok: true, status: "completed" });
    expect(calls.some((call) => call.path.includes("cursor=page-2"))).toBe(true);
    expect(calls.find((call) => call.path.startsWith("/tools/execute/"))).toBeTruthy();
  });

  it("rejects an empty connection pagination cursor instead of treating it as terminal", async () => {
    const { provider, setLinked } = paginatedProvider(undefined, undefined, "");
    setLinked();
    await expect(provider.listConnections({ userId: "alice" })).rejects.toMatchObject({ message: expect.stringContaining("malformed empty connection pagination cursor") });
  });

  it("disconnects accounts beyond page one", async () => {
    const { provider, calls, setLinked } = paginatedProvider();
    setLinked();
    await expect(provider.disconnect({ userId: "alice", providerKey: "github", callbackOrigin: "https://shiba.example.test" })).rejects.toMatchObject({ code: "revocation_pending", message: expect.stringContaining("revoke_job_page2") });
    expect(calls.filter((call) => call.method === "DELETE").length).toBe(2);
  });

  it("treats successful deletion without a revocation job as unconfirmed", async () => {
    const { provider, setLinked } = paginatedProvider({ success: true });
    setLinked();
    await expect(provider.disconnect({ userId: "alice", providerKey: "github", callbackOrigin: "https://shiba.example.test" })).rejects.toMatchObject({ code: "revocation_pending", message: expect.stringContaining("could not be confirmed") });
  });

  it("classifies cancellation after dispatch as outcome-unknown", async () => {
    const controller = new AbortController();
    const { provider, setLinked } = paginatedProvider(undefined, () => controller.abort());
    setLinked();
    const rows = await provider.listConnections({ userId: "alice" });
    const account = rows.find((row) => row.providerKey === "github" && row.identityLabel === "Alice");
    const result = await provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.get_current_user", arguments: {}, approvedConnectionId: account?.id ?? "", signal: controller.signal });
    expect(result).toMatchObject({ ok: false, status: "cancelled", code: "outcome_unknown", error: "Composio action cancelled after dispatch; outcome is unknown.", cancelledBeforeDispatch: false });
  });
});

connectorProviderContract("none", composioContractFactory(false));

describe("connector registry", () => {
  it("accepts an injected provider", async () => {
    const { provider } = await composioContractFactory(false).create();
    expect(createConnectorProvider(composioEnv, { provider })).toBe(provider);
  });

  it("selects the composio adapter when configured", () => {
    expect(createConnectorProvider(composioEnv).adapterId).toBe("composio");
  });

  it("selects composio when no adapter is named", () => {
    expect(createConnectorProvider({ COMPOSIO_API_KEY: "fixture-composio" } as Env).adapterId).toBe("composio");
  });

  it.each(["none", "openconnector", "unknown"])("turns connectors off for %s, even with a Composio key", async (name) => {
    const provider = createConnectorProvider({ ...composioEnv, CONNECTOR_PROVIDER: name });
    expect(provider.adapterId).toBe("none");
    await expect(provider.listConnections({ userId: "alice" })).rejects.toMatchObject({ code: "not_configured" });
  });
});

describe("Composio account ownership", () => {
  const alice = composioFixtureUser("user", "alice"), bob = composioFixtureUser("user", "bob");
  const setup = (...accounts: ComposioFixtureAccount[]) => {
    const fixture = composioFixture();
    fixture.accounts.push(...accounts);
    return { ...fixture, provider: createConnectorProvider(COMPOSIO_FIXTURE_ENV as Env, { fetchImpl: fixture.transport as typeof fetch }) };
  };

  it("runs an action only on the exact approved account", async () => {
    const f = setup(composioFixtureAccount(alice, "github", "ca_alice", "Alice"), composioFixtureAccount(bob, "github", "ca_bob", "Bob"));
    const [mine] = await f.provider.listConnections({ userId: "alice" }), [foreign] = await f.provider.listConnections({ userId: "bob" });
    const run = (approvedConnectionId: string) => f.provider.executeTool({ userId: "alice", toolkitSlug: "github", toolSlug: "github.create_issue", arguments: { title: "x" }, approvedConnectionId });
    expect(await run(foreign!.id)).toMatchObject({ ok: false });
    // A new consent for the same app and person is another account.
    f.accounts[0]!.id = "ca_new_consent";
    expect(await run(mine!.id)).toMatchObject({ ok: false, error: expect.stringContaining("consent generation") });
    expect(f.effects).toEqual([]);
  });

  it.each([["ACTIVE", 0], ["EXPIRED", 1]] as const)("starts a second sign-in only to replace an account that no longer works: %s", async (status, links) => {
    const f = setup(composioFixtureAccount(alice, "github", "ca_alice", "Alice", status));
    const connect = { userId: "alice", providerKey: "github", callbackOrigin: "https://shiba.test" };
    expect(await f.provider.beginConnect(connect)).toMatchObject({ ok: false, error: expect.stringContaining("Disconnect") });
    expect((await f.provider.beginConnect({ ...connect, replaceUnavailable: true })).ok).toBe(links === 1);
    expect(f.transport.mock.calls.filter(([url]) => String(url).includes("/connected_accounts/link"))).toHaveLength(links);
  });

  it("disconnects only the requested app", async () => {
    const f = setup(composioFixtureAccount(alice, "github", "ca_github", "Alice"), composioFixtureAccount(alice, "slack", "ca_slack", "Alice"));
    // Composio confirms a revocation later, so the first call always reports it as pending.
    await expect(f.provider.disconnect({ userId: "alice", providerKey: "github", callbackOrigin: "https://shiba.test" })).rejects.toMatchObject({ code: "revocation_pending" });
    expect(f.accounts.map((account) => account.id)).toEqual(["ca_slack"]);
  });
});
