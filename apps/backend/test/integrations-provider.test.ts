import { describe, expect, it, beforeEach } from "vitest";
import {
  getIntegrationProvider,
  resetIntegrationProviderCacheForTests,
} from "../src/integrations/runtime.js";
import { integrationsProviderIdSchema } from "@shiba/shared";
import type { Env } from "../src/env.js";

function env(partial: Partial<Env> = {}): Env {
  return {
    GATEWAY_ID: "default",
    ORCHESTRATOR_MODEL: "m",
    CODING_MODEL: "m",
    RUNTIME: "sandbox",
    WorkOrchestrator: {} as Env["WorkOrchestrator"],
    OpenCodeAgent: {} as Env["OpenCodeAgent"],
    Sandbox: {} as Env["Sandbox"],
    Automations: {} as Env["Automations"],
    Mailbox: {} as Env["Mailbox"],
    Memory: {} as Env["Memory"],
    Waitlist: {} as Env["Waitlist"],
    MEMORY_VECTORS: {} as Env["MEMORY_VECTORS"],
    CONTEXT_VECTORS: {} as Env["CONTEXT_VECTORS"],
    ATTACHMENTS: {} as Env["ATTACHMENTS"],
    AGENT_TOKENS: {} as Env["AGENT_TOKENS"],
    AGENT_AUDIT: {} as Env["AGENT_AUDIT"],
    ASSETS: {} as Env["ASSETS"],
    AI: {} as Env["AI"],
    ModelConfig: {} as Env["ModelConfig"],
    ...partial,
  } as Env;
}

describe("integrations provider factory", () => {
  beforeEach(() => {
    resetIntegrationProviderCacheForTests();
  });

  it("defaults to composio without legacy connector configuration", () => {
    expect(getIntegrationProvider(env()).id).toBe("composio");
  });

  it("initializes the default provider without integration credentials", async () => {
    const provider = getIntegrationProvider(env());
    expect(await provider.health()).toMatchObject({ provider: "composio", status: "unconfigured" });
  });

  it("disables the adapter for unrecognized deployment values", () => {
    expect(getIntegrationProvider(env({ CONNECTOR_PROVIDER: "unknown" })).adapterId).toBe("none");
  });

  it("reuses the provider for the same environment and isolates credential changes", () => {
    const firstEnv = env();
    const first = getIntegrationProvider(firstEnv);
    expect(getIntegrationProvider(firstEnv)).toBe(first);
    expect(getIntegrationProvider(env({ OPEN_CONNECTOR_ADMIN_TOKEN: "key" }))).not.toBe(first);
  });
});

describe("integrations provider contract", () => {
  it("allows the supported connector provider ids", () => {
    expect(integrationsProviderIdSchema.options).toEqual(["openconnector", "composio", "none"]);
    expect(integrationsProviderIdSchema.safeParse("unknown").success).toBe(false);
  });
});
