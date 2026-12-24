import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleIntegrationProviderRoutes } from "../src/integrations-provider-routes.js";

vi.mock("../src/gmail-routes.js", () => ({ gmailOwner: async () => "alice" }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
}));

const origin = "https://shiba.example.test";
function setupEnv(overrides: Partial<Env>) {
  return { GATEWAY_ID: "default", ORCHESTRATOR_MODEL: "", CODING_MODEL: "", ...overrides } as Env;
}

describe("connector setup across dashboard routes", () => {
  it.each(["catalog", "connections"])("returns a setup state for %s when no service is configured", async (endpoint) => {
    const response = await handleIntegrationProviderRoutes(new Request(`https://shiba.example.test/api/integrations/provider/${endpoint}`), {} as Env);
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ configured: false });
  });

  it.each([
    { reason: "connectors are off", overrides: { COMPOSIO_API_KEY: "fixture-composio", CONNECTOR_PROVIDER: "none" } },
    { reason: "an old OpenConnector setting is left", overrides: { COMPOSIO_API_KEY: "fixture-composio", CONNECTOR_PROVIDER: "openconnector" } },
    { reason: "the Composio key is missing", overrides: { CONNECTOR_PROVIDER: "composio" } },
  ])("reports setup required when $reason, and calls nothing", async ({ overrides }) => {
    const fetch = vi.fn(() => { throw new Error("Unexpected connector call"); });
    vi.stubGlobal("fetch", fetch);
    const env = setupEnv(overrides);
    for (const endpoint of ["catalog", "connections"]) {
      const response = await handleIntegrationProviderRoutes(new Request(`${origin}/api/integrations/provider/${endpoint}`), env);
      expect(response?.status).toBe(200);
      expect(await response?.json()).toMatchObject({ configured: false });
    }
    const connect = await handleIntegrationProviderRoutes(new Request(`${origin}/api/integrations/provider/connect`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ providerKey: "stripe" }),
    }), env);
    expect(connect?.status).toBe(409);
    expect(await connect?.json()).toMatchObject({ configured: false, code: "setup_required" });
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
