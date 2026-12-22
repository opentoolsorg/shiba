import { putUserProviderSecret } from "../src/user-provider-keys.js";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { runSetupDoctor } from "../src/setup-doctor.js";
import { readSetupStatus } from "../src/setup-status.js";
import { assertRunPreflight } from "../src/run-preflight.js";
import { resolveCodingRoute } from "../src/model-policy.js";
import type { Connection } from "../src/model-connections.js";
import { kvGet } from "./fixtures/kv-get.js";

function env(overrides: Partial<Env> = {}): Env {
  return {
    GATEWAY_ID: "default",
    INTERNAL_SIGNING_KEY: "ab".repeat(32),
    ORCHESTRATOR_MODEL: "",
    CODING_MODEL: "google/gemini-3.5-flash-lite",
    AI_GATEWAY_TOKEN: "gateway-token",
    AGENT_TOKENS: {
      get: kvGet(() => null),
      put: async () => undefined,
      delete: async () => undefined,
      list: async () => ({ keys: [] }),
    } as unknown as KVNamespace,
    ...overrides,
  } as Env;
}

const readyAnthropic = (id = "conn_a"): Connection => ({
  id,
  owner: "deployment",
  service: "anthropic",
  authMode: "gateway-byok",
  status: "ready",
  displayName: "Anthropic",
  credentialRef: "byok-anthropic",
  createdAt: 1,
  updatedAt: 1,
  lastCheckedAt: 1,
});

describe("runSetupDoctor", () => {
  it("reports a missing internal signing key without exposing secrets", async () => {
    const report = await runSetupDoctor(env({ INTERNAL_SIGNING_KEY: undefined }), { gateway: { token: true, reachable: "yes" } });
    expect(report.findings).toContainEqual(expect.objectContaining({ id: "internal.signing", severity: "error", message: "INTERNAL_SIGNING_KEY not set" }));
    expect(JSON.stringify(report)).not.toContain("gateway-token");
  });
  it("reports malformed email task settings without exposing configured values", async () => {
    const report = await runSetupDoctor(env({
      EMAIL_TASK_SENDERS: "alice@example.com,not-an-address",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "Dev@Example.com": "private-employee-id" }),
      EMAIL_TASK_REPOS: JSON.stringify({ "dev@example.com": "https://evil.example/private/repo" }),
    }), { gateway: { token: true, reachable: "yes" } });

    expect(report.findings).toContainEqual(expect.objectContaining({
      id: "email.task-intake",
      severity: "warn",
      message: expect.stringContaining("not ready locally"),
    }));
    const serialized = JSON.stringify(report);
    for (const value of ["alice@example.com", "dev@example.com", "private-employee-id", "private/repo"]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("reports valid email task settings as locally valid, not externally verified", async () => {
    const report = await runSetupDoctor(env({
      EMAIL_TASK_SENDERS: "alice@example.com",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "dev@example.com": "engineering" }),
    }), { gateway: { token: true, reachable: "yes" } });

    expect(report.findings).toContainEqual(expect.objectContaining({
      id: "email.task-intake",
      severity: "ok",
      message: expect.stringContaining("requires a real-message test"),
    }));
  });

  it("marks gateway-backed roles ok when AI_GATEWAY_TOKEN is set", async () => {
    const status = await readSetupStatus(env(), false);
    const report = await runSetupDoctor(env(), { gateway: status.gateway });
    expect(report.roles.every((r) => r.ok)).toBe(true);
    expect(report.ok).toBe(true);
  });

  it("flags subscription harnesses without succeeded auth", async () => {
    const subEnv = env({
      SHIBA_CODEX_SUBSCRIPTION: "1",
      CODEX_SUBSCRIPTION_AUTH_JSON: "{}",
      ROLE_MODEL_MAP: JSON.stringify({
        reviewer: { harness: "codex-subscription", model: "openai-subscription/gpt-5.3-codex" },
      }),
    });
    const status = await readSetupStatus(subEnv, false);
    const report = await runSetupDoctor(subEnv, { gateway: status.gateway });
    const reviewer = report.roles.find((r) => r.role === "reviewer");
    expect(reviewer?.ok).toBe(false);
    expect(report.ok).toBe(false);
    expect(report.findings.some((f) => f.severity === "error")).toBe(true);
  });
});

describe("assertRunPreflight", () => {
  it("refuses codex-subscription before queue when auth never succeeded", async () => {
    const snapshot = { connections: [], policy: { version: 0, models: {}, updatedAt: 0 }, connectionOrder: [] };
    const route = resolveCodingRoute(snapshot, {
      connectionId: null,
      model: "openai-subscription/gpt-5.3-codex",
      harness: "codex-subscription",
    });
    await expect(
      assertRunPreflight(
        env({ SHIBA_CODEX_SUBSCRIPTION: "1", CODEX_SUBSCRIPTION_AUTH_JSON: "{}" }),
        { harness: "codex-subscription", codingModel: "openai-subscription/gpt-5.3-codex", route },
        snapshot,
      ),
    ).rejects.toThrow(/no authenticated account/);
  });

  it("allows codex-subscription without AI_GATEWAY_TOKEN when the user's ChatGPT plan is connected", async () => {
    const snapshot = { connections: [], policy: { version: 0, models: {}, updatedAt: 0 }, connectionOrder: [] };
    const route = resolveCodingRoute(snapshot, {
      connectionId: null,
      model: "openai-subscription/gpt-5.3-codex",
      harness: "codex-subscription",
    });
    await expect(
      assertRunPreflight(
        env({
          AI_GATEWAY_TOKEN: "",
          MODEL_CREDENTIAL_KEY: "ab".repeat(32),
          ChatGptAuth: {
            idFromName: () => "id",
            get: () => ({
              fetch: async () => Response.json({ connected: true, planUsageEnabled: true }),
            }),
          },
        } as unknown as Partial<Env>),
        {
          harness: "codex-subscription",
          codingModel: "openai-subscription/gpt-5.3-codex",
          route,
          initiatorUserId: "ada@example.com",
        },
        snapshot,
      ),
    ).resolves.toBeUndefined();
  });

  it("allows a local Claude Code run without AI_GATEWAY_TOKEN", async () => {
    const snapshot = { connections: [], policy: { version: 0, models: {}, updatedAt: 0 }, connectionOrder: [] };
    const route = resolveCodingRoute(snapshot, {
      connectionId: null,
      model: "anthropic/claude-sonnet-4-6",
      harness: "claude-code",
    });
    await expect(
      assertRunPreflight(
        env({ AI_GATEWAY_TOKEN: "" }),
        {
          harness: "claude-code",
          codingModel: "anthropic/claude-sonnet-4-6",
          route,
          runtime: "local",
        },
        snapshot,
      ),
    ).resolves.toBeUndefined();
  });

  it("allows BYOK harness queue when verify standin is enabled without AI_GATEWAY_TOKEN", async () => {
    const snapshot = { connections: [], policy: { version: 0, models: {}, updatedAt: 0 }, connectionOrder: [] };
    const route = resolveCodingRoute(snapshot, {
      connectionId: null,
      model: "google/gemini-3.5-flash-lite",
      harness: "opencode",
    });
    await expect(
      assertRunPreflight(
        env({ SHIBA_VERIFY_STANDIN: "1" }),
        { harness: "opencode", codingModel: "google/gemini-3.5-flash-lite", route },
        snapshot,
      ),
    ).resolves.toBeUndefined();
  });

  it("binds the sole ready connection when model/harness match", async () => {
    const connection = readyAnthropic();
    const snapshot = {
      connections: [connection],
      policy: { version: 1, models: {}, updatedAt: 1 },
      connectionOrder: [connection.id],
    };
    const route = resolveCodingRoute(snapshot, {
      connectionId: null,
      model: "anthropic/claude-sonnet-4-6",
      harness: "claude-code",
    });
    expect(route.connectionId).toBe(connection.id);
  });
});


describe("personal API-key preflight", () => {
  const snapshot = { connections: [], policy: { version: 0, models: {}, updatedAt: 0 }, connectionOrder: [] };
  const params = {
    harness: "codex-acp", codingModel: "openai/gpt-5.3-codex", initiatorUserId: "personal-owner",
    route: { purpose: "coding" as const, connectionId: null, modelId: "openai/gpt-5.3-codex", harness: "codex-acp", policyVersion: 0 },
  };

  it("refuses a missing personal key even when deployment gateway credentials exist", async () => {
    await expect(assertRunPreflight(env(), params, snapshot)).rejects.toThrow(/Settings → Providers/);
  });

  it("accepts an encrypted personal key without a deployment gateway credential", async () => {
    const records = new Map<string, string>();
    const configured = env({ AI_GATEWAY_TOKEN: "", MODEL_CREDENTIAL_KEY: "ab".repeat(32),
      AGENT_TOKENS: {
        get: kvGet((key) => records.get(key)),
        put: async (key: string, value: string) => { records.set(key, value); },
      } as unknown as KVNamespace,
    });
    await putUserProviderSecret(configured, "personal-owner", "openai-api", crypto.randomUUID());
    await expect(assertRunPreflight(configured, params, snapshot)).resolves.toBeUndefined();
  });

  it.each([
    ["kimi", "kimi-code/k3.1-pro"],
    ["meta", "meta/muse-spark-1.3"],
    ["deepseek", "deepseek/deepseek-flash"],
    ["zai", "zai/glm-5.3"],
    ["minimax", "minimax/MiniMax-M3"],
    ["qwen", "qwen/qwen3-coder-plus"],
    ["mistral", "mistral/devstral-medium-latest"],
  ] as const)("runs the %s plan lane without AI_GATEWAY_TOKEN once its key is saved", async (kind, model) => {
    const records = new Map<string, string>();
    const configured = env({ AI_GATEWAY_TOKEN: "", MODEL_CREDENTIAL_KEY: "ab".repeat(32),
      AGENT_TOKENS: {
        get: kvGet((key) => records.get(key)),
        put: async (key: string, value: string) => { records.set(key, value); },
      } as unknown as KVNamespace,
    });
    const lane = { ...params, harness: "opencode-acp", codingModel: model,
      route: { ...params.route, modelId: model, harness: "opencode-acp" } };
    await expect(assertRunPreflight(configured, lane, snapshot)).rejects.toThrow(/Settings → Providers/);
    await putUserProviderSecret(configured, "personal-owner", kind, crypto.randomUUID());
    await expect(assertRunPreflight(configured, lane, snapshot)).resolves.toBeUndefined();
  });
});
