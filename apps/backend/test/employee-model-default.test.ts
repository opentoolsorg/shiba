import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomAgentRecord } from "@shiba/shared";
import { WorkOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import type { Env } from "../src/env.js";
import { productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  resolveCustom: vi.fn(),
  connectedDefault: vi.fn(),
}));
vi.mock("@cloudflare/think", () => ({ Think: class {
  getTools() { return {}; }
  keepAliveWhile<T>(run: () => Promise<T>) { return run(); }
  async schedule() { return {}; }
} }));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({ execute: mocks.execute }) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/custom-agents-resolve.js", async (original) => ({
  ...await original<typeof import("../src/custom-agents-resolve.js")>(),
  resolveCustomAgentForRun: mocks.resolveCustom,
}));
vi.mock("../src/acp-providers.js", async (original) => ({
  ...await original<typeof import("../src/acp-providers.js")>(),
  connectedDefaultForUser: mocks.connectedDefault,
}));

/** Bare-harness employee profile: the template-carried default shape created
 * from the new-bot form — a harness shell with no model or connection pin. */
const BARE_PROFILE: CustomAgentRecord = {
  id: "bot-marketing", orgId: "self-hosted", slug: "marketing", version: 1, createdAt: 1, updatedAt: 1,
  config: {
    name: "Marketing", instructions: "Draft the campaign.", harness: "opencode",
    sandboxProvider: "cloudflare", approvalPolicy: "auto_approve",
    roleTemplateId: "marketing",
    expectedDeliverables: ["out/brief.md"],
  },
} as CustomAgentRecord;

const INPUT = {
  repoUrl: "", task: "Draft the campaign", baseBranch: "main", publishPullRequest: false,
  customAgentId: BARE_PROFILE.id,
  workspaceTarget: { type: "ephemeral", workspaceId: "campaign" },
  expectedDeliverables: ["out/brief.md"],
};

const USER_DEFAULT_CARD = {
  id: "openai",
  harness: "codex",
  defaultModel: "openai/gpt-5.3-codex",
  connection: { phase: "connected", signInKind: "api-key", authMode: "api-key" },
};

function fixture(profile: CustomAgentRecord = BARE_PROFILE, orchestratorName = "user-e2e") {
  const statement = { bind: (..._values: unknown[]) => statement, run: async () => ({ success: true }), first: async () => null };
  const instance = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    env: { ...productionEnvStubs(), Sandbox: {}, AGENT_AUDIT: { prepare: () => statement } } as unknown as Env,
    name: orchestratorName,
    messages: [],
    state: { runs: [] } as OrchestratorState,
    setState(next: OrchestratorState) { setStateLikeProduction(this, next); },
  });
  mocks.resolveCustom.mockResolvedValue(profile);
  return {
    instance,
    queue: (extra: Record<string, unknown> = {}) => instance.onRequest(new Request("https://internal/api/runs", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...INPUT, ...extra }),
    })),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("user BYOK default precedence over bare employee harness", () => {
  it("applies the user default when the employee profile carries only a bare harness", async () => {
    mocks.connectedDefault.mockResolvedValue(USER_DEFAULT_CARD);
    const f = fixture();
    expect((await f.queue()).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0];
    // The frozen route pins the user's default harness+model, not the template shell.
    expect(approval?.route?.harness).toBe("codex");
    expect(approval?.route?.modelId).toBe("openai/gpt-5.3-codex");
  });

  it("falls through to the employee harness when the user has no connected default", async () => {
    mocks.connectedDefault.mockResolvedValue(null);
    const f = fixture();
    expect((await f.queue()).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0];
    expect(approval?.route?.harness).toBe("opencode");
  });

  it("explicit per-call harness wins over the user default", async () => {
    mocks.connectedDefault.mockResolvedValue(USER_DEFAULT_CARD);
    const f = fixture();
    expect((await f.queue({ harness: "opencode" })).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0];
    expect(approval?.route?.harness).toBe("opencode");
    expect(approval?.route?.modelId).not.toBe("openai/gpt-5.3-codex");
  });

  it("employee profile pinning a model keeps its standing choice over the user default", async () => {
    mocks.connectedDefault.mockResolvedValue(USER_DEFAULT_CARD);
    const pinned = {
      ...BARE_PROFILE,
      config: { ...BARE_PROFILE.config, codingModel: "google/gemini-3.5-flash-lite" },
    } as CustomAgentRecord;
    const f = fixture(pinned);
    expect((await f.queue()).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0];
    expect(approval?.route?.harness).toBe("opencode");
    expect(approval?.route?.modelId).toBe("google/gemini-3.5-flash-lite");
  });

  it("employee profile pinning a connection keeps its standing choice over the user default", async () => {
    mocks.connectedDefault.mockResolvedValue(USER_DEFAULT_CARD);
    const pinned = {
      ...BARE_PROFILE,
      config: { ...BARE_PROFILE.config, connectionId: "conn-deliberate" },
    } as CustomAgentRecord;
    const f = fixture(pinned);
    const response = await f.queue();
    // The pinned connection reaches route resolution and is rejected there as
    // unknown — proof the user default did not override the standing choice.
    // (A valid pinned connection would mint an approval carrying it.)
    expect(response.status).toBe(400);
    expect(f.instance.state.pendingApprovals ?? []).toHaveLength(0);
  });

  it("explicit per-task harness wins over an operator role pin", async () => {
    mocks.connectedDefault.mockResolvedValue(null);
    const f = fixture();
    f.instance.env = { ...f.instance.env, ROLE_MODEL_MAP: JSON.stringify({ fixer: { harness: "codex", model: "openai/gpt-5.3-codex" } }) } as Env;
    expect((await f.queue({ role: "fixer", harness: "opencode", customAgentId: undefined })).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0];
    expect(approval?.route?.harness).toBe("opencode");
  });

  it("operator role pin applies when the task carries no explicit choice", async () => {
    mocks.connectedDefault.mockResolvedValue(null);
    const f = fixture();
    f.instance.env = { ...f.instance.env, ROLE_MODEL_MAP: JSON.stringify({ fixer: { harness: "codex", model: "openai/gpt-5.3-codex" } }) } as Env;
    expect((await f.queue({ role: "fixer", customAgentId: undefined })).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0];
    expect(approval?.route?.harness).toBe("codex");
    expect(approval?.route?.modelId).toBe("openai/gpt-5.3-codex");
  });

  it("task harness opencode-acp with custom-endpoint model is not rejected despite a codex role pin", async () => {
    mocks.connectedDefault.mockResolvedValue(null);
    const f = fixture();
    f.instance.env = { ...f.instance.env, ROLE_MODEL_MAP: JSON.stringify({ fixer: { harness: "codex", model: "openai/gpt-5.3-codex" } }) } as Env;
    const response = await f.queue({
      role: "fixer",
      customAgentId: undefined,
      harness: "opencode-acp",
      codingModel: "custom/ep-test/openai/gpt-4o-mini",
    });
    // The custom endpoint itself does not exist in this fixture — resolution
    // may reject it as unknown, but never with the harness-mismatch error that
    // the wrong precedence produced before the fix.
    const body = await response.text();
    expect(body).not.toMatch(/opencode-acp harness/);
  });

  it("explicit per-task model wins over an operator role pin model", async () => {
    mocks.connectedDefault.mockResolvedValue(null);
    const f = fixture();
    f.instance.env = { ...f.instance.env, ROLE_MODEL_MAP: JSON.stringify({ fixer: { harness: "opencode", model: "google/gemini-3.5-flash-lite" } }) } as Env;
    expect((await f.queue({ role: "fixer", customAgentId: undefined, codingModel: "opencode-go/deepseek-v3.2" })).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0];
    expect(approval?.route?.modelId).toBe("opencode-go/deepseek-v3.2");
  });
});
