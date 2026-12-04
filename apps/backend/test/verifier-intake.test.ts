import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomAgentRecord } from "@shiba/shared";
import { WorkOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import type { Env } from "../src/env.js";
import { productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), resolveCustom: vi.fn() }));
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

const RESEARCH_PROFILE: CustomAgentRecord = {
  id: "bot-research", orgId: "self-hosted", slug: "research", version: 1, createdAt: 1, updatedAt: 1,
  config: {
    name: "Research", instructions: "Investigate and cite.", harness: "opencode",
    sandboxProvider: "cloudflare", approvalPolicy: "auto_approve",
    roleTemplateId: "research",
    expectedDeliverables: ["out/report.md"],
  },
} as CustomAgentRecord;

const INPUT = {
  repoUrl: "", task: "Investigate the topic", baseBranch: "main", publishPullRequest: false,
  customAgentId: RESEARCH_PROFILE.id,
  workspaceTarget: { type: "ephemeral", workspaceId: "investigation" },
  expectedDeliverables: ["out/report.md"],
};

function fixture() {
  const statement = { bind: (..._values: unknown[]) => statement, run: async () => ({ success: true }), first: async () => null };
  const instance = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    env: { ...productionEnvStubs(), Sandbox: {}, AGENT_AUDIT: { prepare: () => statement } } as unknown as Env,
    name: "default",
    messages: [],
    state: { runs: [] } as OrchestratorState,
    setState(next: OrchestratorState) { setStateLikeProduction(this, next); },
  });
  return {
    instance,
    queue: (extra: Record<string, unknown> = {}) => instance.onRequest(new Request("https://internal/api/runs", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...INPUT, ...extra }),
    })),
    gate: (extra: Record<string, unknown> = {}) => (instance.getTools().delegate_coding_task as unknown as {
      needsApproval(input: unknown, options: { toolCallId: string }): Promise<boolean>;
    }).needsApproval({ ...INPUT, ...extra }, { toolCallId: "verifier-chat" }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolveCustom.mockResolvedValue(RESEARCH_PROFILE);
});

describe("verifierKind intake wiring", () => {
  it("resolves and freezes verifierKind server-side in the http queue lane", async () => {
    const f = fixture();
    expect((await f.queue()).status).toBe(200);
    expect(f.instance.state.pendingApprovals?.[0]).toMatchObject({ verifierKind: "research_source_ledger" });
  });

  it("resolves and freezes verifierKind server-side in the composer chat lane", async () => {
    const f = fixture();
    await expect(f.gate()).resolves.toBe(true);
    expect(f.instance.state.pendingApprovals?.[0]).toMatchObject({ verifierKind: "research_source_ledger" });
  });

  it("ignores a client-injected verifierKind and keeps the server-resolved value", async () => {
    const f = fixture();
    expect((await f.queue({ verifierKind: "operations_receipt_review" })).status).toBe(200);
    expect(f.instance.state.pendingApprovals?.[0]).toMatchObject({ verifierKind: "research_source_ledger" });
  });

  it("carries no verifierKind for a roleless run even when the client injects one", async () => {
    const f = fixture();
    mocks.resolveCustom.mockResolvedValue(null);
    expect((await f.queue({ customAgentId: undefined, verifierKind: "research_source_ledger" })).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0] as Record<string, unknown> | undefined;
    expect(approval).toBeTruthy();
    expect(approval && "verifierKind" in approval).toBe(false);
  });

  it("carries no verifierKind when the employee profile has no role template", async () => {
    const f = fixture();
    mocks.resolveCustom.mockResolvedValue({
      ...RESEARCH_PROFILE,
      config: { ...RESEARCH_PROFILE.config, roleTemplateId: undefined },
    });
    expect((await f.queue()).status).toBe(200);
    const approval = f.instance.state.pendingApprovals?.[0] as Record<string, unknown> | undefined;
    expect(approval).toBeTruthy();
    expect(approval && "verifierKind" in approval).toBe(false);
  });
});
