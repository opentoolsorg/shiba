import { describe, expect, it, vi } from "vitest";
import type { ChatResponseResult } from "@cloudflare/think";
import { WorkOrchestrator, type OrchestratorState } from "../src/agents/orchestrator.js";
import { productionEnvStubs, setStateLikeProduction } from "./orchestrator-host.js";

vi.mock("@cloudflare/think", () => ({ Think: class {} }));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({}) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));

function host(state: Partial<OrchestratorState> = {}) {
  const held: Promise<unknown>[] = [];
  const runTurn = vi.fn(async () => ({}));
  const instance: WorkOrchestrator = Object.assign(Object.create(WorkOrchestrator.prototype) as WorkOrchestrator, {
    name: "session:private", env: productionEnvStubs(),
    state: { runs: [], ...state } as OrchestratorState,
    messages: [{ id: "request-1", role: "user", parts: [{ type: "text", text: "Do the work" }] }],
    ctx: { waitUntil(promise: Promise<unknown>) { held.push(promise); } },
    runTurn,
    setState(next: OrchestratorState) { setStateLikeProduction(this, next); },
  });
  return { instance, runTurn, held };
}

const openPlan = [{ step: "Finish tests", status: "pending" as const }];
const response = (): ChatResponseResult => ({ requestId: "turn-1", continuation: false, status: "completed",
  message: { id: "answer-1", role: "assistant", parts: [{ type: "text", text: "Shall I continue?" }] } });

describe("personal Claude and Codex lanes get no automatic follow-up", () => {
  it("queues a continuation on an ordinary host, so the personal case below is a real contrast", async () => {
    const { instance, runTurn, held } = host({ planContinuation: { requestId: "request-1", messageIds: [], count: 0, plan: openPlan } });
    instance.onChatResponse(response());
    await Promise.all(held);
    expect(runTurn).toHaveBeenCalledTimes(1);
  });

  it("queues no continuation turn on a host that accepts only a personal execution grant", async () => {
    const { instance, runTurn, held } = host({ personalExecutionOnly: true, planContinuation: { requestId: "request-1", messageIds: [], count: 0, plan: openPlan } });
    instance.onChatResponse(response());
    instance.onChatResponse(response());
    await Promise.all(held);
    expect(runTurn).not.toHaveBeenCalled();
    expect(instance.state.events ?? []).toEqual([]);
  });

  it("offers a personal host no model, tools or coordinator prompt to follow up with", () => {
    const { instance } = host({ personalExecutionOnly: true });
    expect(() => instance.getModel()).toThrow("Personal local tasks do not authorize deployment model inference.");
    expect(instance.getTools()).toEqual({});
    expect(instance.getSystemPrompt()).toBe("Personal local tasks use only the approved native client on its owner computer.");
  });
});
