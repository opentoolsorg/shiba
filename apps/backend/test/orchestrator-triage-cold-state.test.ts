import { describe, expect, it, vi } from "vitest";

vi.mock("@cloudflare/think", () => ({ Think: class {
  schedule() { return Promise.resolve({}); }
} }));
vi.mock("agents/agent-tools", () => ({ agentTool: vi.fn() }));
vi.mock("ai", () => ({ tool: vi.fn() }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));

import { WorkOrchestrator } from "../src/agents/orchestrator.js";
import { productionEnvStubs } from "./orchestrator-host.js";

function coldOrchestrator(): any {
  const instance: any = Object.create(WorkOrchestrator.prototype);
  instance.state = undefined;
  instance.env = productionEnvStubs();
  return instance;
}

describe("review finding triage on a thread with no stored state", () => {
  it("answers 400 invalid_request instead of throwing when the thread has no review rounds", async () => {
    const response = await coldOrchestrator().onRequestInner(
      new Request("https://orchestrator/api/runs/thr_doesnotexist/review/findings/f1/triage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ triage: { status: "dismissed" } }),
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: "invalid_request" });
  });
});
