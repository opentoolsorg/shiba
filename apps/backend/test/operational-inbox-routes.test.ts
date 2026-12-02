import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import worker from "../src/index.js";

const stateByOwner = vi.hoisted(() => new Map<string, { runs: unknown[]; processes: unknown[]; approvals: unknown[] }>());
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async (request: Request) => request.headers.has("X-Test-User"),
  resolveUserId: async (request: Request) => request.headers.get("X-Test-User"),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: async (_binding: unknown, name: string) => ({
    fetch: async (input: Request | string) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      const state = stateByOwner.get(name) ?? { runs: [], processes: [], approvals: [] };
      if (path === "/internal/operational-state") return Response.json({ runs: state.runs, processes: state.processes });
      if (path === "/internal/web-sessions") return Response.json({ sessions: [] });
      if (path === "/api/approvals") return Response.json({ approvals: state.approvals, decided: [], webSessions: [] });
      return Response.json({});
    },
  }),
  routeAgentRequest: async () => null,
}));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/agents/orchestrator.js", () => ({ CodingOrchestrator: class {} }));

function automationsBinding() {
  return {
    idFromName: (name: string) => name,
    get: () => ({ fetch: async () => Response.json({ automations: [] }) }),
  };
}
function environment() { return { CodingOrchestrator: {}, Automations: automationsBinding() } as unknown as Env; }
async function inbox(user?: string, env = environment()) {
  const headers = new Headers();
  if (user) headers.set("X-Test-User", user);
  return worker.fetch(new Request("http://127.0.0.1:1/api/operational-inbox", { headers }), env);
}

describe("operational inbox route", () => {
  beforeEach(() => {
    stateByOwner.clear();
    stateByOwner.set("user-a@example.test", {
      approvals: [{ approvalId: "appr_a", task: "Publish A", createdAt: 10 }],
      runs: [{ runId: "run_a", task: "A run", status: "running", createdAt: 1, updatedAt: 2, sandboxId: "sb_a" }],
      processes: [{ sandboxId: "sb_a", leakedAt: 3, error: "destroy failed" }],
    });
    stateByOwner.set("user-b@example.test", {
      approvals: [{ approvalId: "appr_b", task: "Publish B", createdAt: 10 }],
      runs: [{ runId: "run_b", task: "B run", status: "running", createdAt: 1, updatedAt: 2, sandboxId: "sb_b" }],
      processes: [],
    });
  });

  it("requires an authenticated dashboard identity", async () => {
    expect((await inbox()).status).toBe(401);
    expect((await inbox("user-a@example.test")).status).toBe(200);
  });

  it("aggregates only the caller-owned orchestrator state", async () => {
    const response = await inbox("user-a@example.test");
    expect(response.status).toBe(200);
    const body = await response.json() as { items: Array<{ id: string; refs?: { runId?: string; approvalId?: string } }> };
    expect(body.items.some((item) => item.refs?.approvalId === "appr_a")).toBe(true);
    expect(body.items.some((item) => item.refs?.runId === "run_a")).toBe(true);
    expect(JSON.stringify(body)).not.toContain("appr_b");
    expect(JSON.stringify(body)).not.toContain("run_b");
    expect(JSON.stringify(body)).not.toContain("user-b@example.test");
  });

  it("enriches a leaked process with its owning run link", async () => {
    const response = await inbox("user-a@example.test");
    const body = await response.json() as { items: Array<{ kind: string; refs?: { runId?: string; sandboxId?: string }; target: { runId?: string } }> };
    expect(body.items.find((item) => item.kind === "orphaned-process")).toMatchObject({
      refs: { sandboxId: "sb_a", runId: "run_a" },
      target: { surface: "work", runId: "run_a" },
    });
  });
});
