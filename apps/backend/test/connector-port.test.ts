import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { connectorProviderContract, type ConnectorContractFactory } from "../src/ports/connector/contract.js";
import { createConnectorProvider } from "../src/ports/connector/registry.js";

const configuredEnv = {
  CONNECTOR_PROVIDER: "openconnector",
  OPEN_CONNECTOR_URL: "https://connector.example.test",
  OPEN_CONNECTOR_ADMIN_TOKEN: "fixture-admin",
  OPEN_CONNECTOR_RUNTIME_TOKEN: "fixture-runtime",
} as Env;

function contractFactory(configured: boolean): ConnectorContractFactory {
  return {
    configured,
    async create(options = {}) {
      const calls: Array<{ path: string; method: string; body: unknown }> = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        const path = new URL(String(input)).pathname;
        const method = init?.method ?? "GET";
        calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (options.status) return new Response("private upstream body", { status: options.status });
        if (path === "/health") return Response.json({ ok: true });
        if (path === "/api/providers") return Response.json([{ service: "github", displayName: "GitHub", authTypes: ["oauth2"] }]);
        if (path === "/api/connections") return Response.json(options.connected ? [
          { id: "alice-account", service: "github", connectionName: "u_2bd806c97f0e00af", configured: true, virtual: false, oauthAuthorizationId: "alice-consent", profile: { displayName: "Alice" } },
          { id: "bob-account", service: "github", connectionName: "u_81b637d8fcd2c6da", configured: true, virtual: false, oauthAuthorizationId: "bob-consent", profile: { displayName: "Bob" } },
        ] : []);
        if (path === "/v1/providers") return Response.json({ success: true, data: [] });
        if (path.endsWith("/setup")) return Response.json({ success: true, data: { service: "github", oauthClient: { configured: true, missingFields: [] } } });
        if (path === "/api/oauth/authorizations") return Response.json({ authorizationUrl: "https://github.example.test/authorize", state: "fixture-state" });
        if (path === "/api/connections/github" && method === "DELETE") return Response.json({ disconnected: true });
        if (path === "/v1/actions/search") return Response.json({ success: true, data: [{ id: "github.get_current_user", service: "github", name: "Current user", inputSchema: { type: "object", properties: {} }, operationType: "read" }] });
        if (path === "/v1/actions/github.get_current_user" && method === "POST") return Response.json({ success: true, data: { login: "alice" } });
        throw new Error(`Unexpected fake gateway request: ${method} ${path}`);
      };
      return { provider: createConnectorProvider(configured ? configuredEnv : { CONNECTOR_PROVIDER: "none" } as Env, { fetchImpl }), calls };
    },
  };
}

connectorProviderContract("OpenConnector", contractFactory(true));

const composioEnv = {
  CONNECTOR_PROVIDER: "composio",
  COMPOSIO_API_KEY: "fixture-composio",
  COMPOSIO_API_BASE_URL: "http://127.0.0.1",
} as Env;
const aliceComposioUser = "u_d6044b5742bbad56229b41f1bfe630c4";
const composioToolkit = { slug: "github", name: "GitHub", auth_schemes: ["OAUTH2"], composio_managed_auth_schemes: ["OAUTH2"], meta: { description: "GitHub" } };
const composioAccount = { id: "ca_alice", toolkit: { slug: "github" }, auth_config: { id: "ac_github", auth_scheme: "OAUTH2" }, status: "ACTIVE", data: { displayName: "Alice" } };

function composioContractFactory(configured: boolean): ConnectorContractFactory {
  return {
    configured,
    async create(options = {}) {
      const calls: Array<{ path: string; method: string; body: unknown }> = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        const path = url.pathname;
        const method = init?.method ?? "GET";
        calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (options.status) return new Response("private upstream body", { status: options.status });
        if (path === "/toolkits") return Response.json({ items: [composioToolkit], next_cursor: null, total_items: 1 });
        if (path === "/toolkits/github") return Response.json(composioToolkit);
        if (path === "/auth_configs") return Response.json({ items: [{ id: "ac_github", auth_scheme: "OAUTH2", is_composio_managed: true, toolkit: { slug: "github" } }] });
        if (path === "/connected_accounts" && method === "GET") {
          const owned = url.searchParams.getAll("user_ids").includes(aliceComposioUser);
          return Response.json({ items: options.connected && owned ? [composioAccount] : [], next_cursor: null });
        }
        if (path === "/connected_accounts/link" && method === "POST") return Response.json({ redirect_url: "https://github.example.test/authorize", link_token: "link-token", connected_account_id: "ca_pending" });
        if (path === "/connected_accounts/ca_alice" && method === "DELETE") return Response.json({});
        if (path === "/tools") return Response.json({ items: [{ slug: "GITHUB_GET_CURRENT_USER", name: "Current user", toolkit: { slug: "github" }, input_parameters: { type: "object", properties: {} } }], next_cursor: null });
        if (path === "/tools/execute/GITHUB_GET_CURRENT_USER" && method === "POST") return Response.json({ successful: true, data: { login: "alice" }, error: null });
        throw new Error(`Unexpected fake Composio request: ${method} ${path}${url.search}`);
      };
      return { provider: createConnectorProvider(configured ? composioEnv : { CONNECTOR_PROVIDER: "none" } as Env, { fetchImpl }), calls };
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
    expect(execution?.body).toMatchObject({ connected_account_id: "ca_alice", user_id: aliceComposioUser, arguments: {}, version: "latest" });
  });
});

connectorProviderContract("none", contractFactory(false));

describe("connector registry", () => {
  it("accepts an injected provider", async () => {
    const { provider } = await contractFactory(false).create();
    expect(createConnectorProvider(configuredEnv, { provider })).toBe(provider);
  });

  it("selects the composio adapter when configured", () => {
    expect(createConnectorProvider(composioEnv).adapterId).toBe("composio");
  });

  it("uses composio as the default adapter", () => {
    expect(createConnectorProvider({ COMPOSIO_API_KEY: "fixture-composio" } as Env).adapterId).toBe("composio");
  });

  it("selects the explicit none adapter even with an OpenConnector binding", () => {
    expect(createConnectorProvider({ ...configuredEnv, CONNECTOR_PROVIDER: "none" }).adapterId).toBe("none");
  });

  it("reports missing OpenConnector setup through the port error", async () => {
    const provider = createConnectorProvider({ CONNECTOR_PROVIDER: "openconnector" } as Env);
    await expect(provider.listConnections({ userId: "alice" })).rejects.toMatchObject({ code: "not_configured" });
  });
});
