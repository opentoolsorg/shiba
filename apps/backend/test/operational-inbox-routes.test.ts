import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import worker from "../src/index.js";

const stateByOwner = vi.hoisted(() => new Map<string, { runs: unknown[]; processes: unknown[]; approvals: unknown[] }>());
const sessionsByOwner = vi.hoisted(() => new Map<string, Array<{ id: string; userId: string }>>());
const failingOrchestrators = vi.hoisted(() => new Set<string>());
const failingSessionOwners = vi.hoisted(() => new Set<string>());
const collaborationState = vi.hoisted(() => ({
  rooms: [] as Array<{ roomId: string; title: string }>,
  handoffs: [] as Array<Record<string, unknown>>,
  failRooms: false,
  failHandoffs: false,
}));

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
      if (path === "/internal/operational-state") {
        if (failingOrchestrators.has(name)) return Response.json({ error: "down" }, { status: 503 });
        return Response.json({ runs: state.runs, processes: state.processes });
      }
      if (path === "/internal/web-sessions") {
        if (failingSessionOwners.has(name)) return Response.json({ error: "down" }, { status: 503 });
        return Response.json({ sessions: sessionsByOwner.get(name) ?? [] });
      }
      if (path === "/api/approvals") return Response.json({ approvals: state.approvals, decided: [], webSessions: [] });
      return Response.json({});
    },
  }),
  routeAgentRequest: async () => null,
}));
vi.mock("../src/collaboration-store.js", async (original) => {
  const actual = await original<typeof import("../src/collaboration-store.js")>();
  return {
    ...actual,
    listCollaborationRooms: async () => {
      if (collaborationState.failRooms) throw new Error("rooms unavailable");
      return collaborationState.rooms.map((room) => ({ ...room, tenantId: "self-hosted", workspaceId: "default", visibility: "private", createdByUserId: "user", createdAt: 1 }));
    },
    listCollaborationMemberships: async () => [],
    listCollaborationHandoffs: async () => {
      if (collaborationState.failHandoffs) throw new Error("handoffs unavailable");
      return collaborationState.handoffs;
    },
  };
});
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/agents/orchestrator.js", () => ({ CodingOrchestrator: class {} }));

function automationsBinding(response = Response.json({ automations: [] })) {
  return {
    idFromName: (name: string) => name,
    get: () => ({ fetch: async () => response.clone() }),
  };
}
function environment(automationsResponse?: Response) {
  return { CodingOrchestrator: {}, Automations: automationsBinding(automationsResponse) } as unknown as Env;
}
async function inbox(user?: string, env = environment()) {
  const headers = new Headers();
  if (user) headers.set("X-Test-User", user);
  return worker.fetch(new Request("http://127.0.0.1:1/api/operational-inbox", { headers }), env);
}
function sessionId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

describe("operational inbox route", () => {
  beforeEach(() => {
    stateByOwner.clear();
    sessionsByOwner.clear();
    failingOrchestrators.clear();
    failingSessionOwners.clear();
    collaborationState.rooms = [];
    collaborationState.handoffs = [];
    collaborationState.failRooms = false;
    collaborationState.failHandoffs = false;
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

  it("uses the exact resolved owner casing for orchestrator and session lookup", async () => {
    const owner = "User-Mixed@Example.Test";
    stateByOwner.set(owner, {
      approvals: [],
      runs: [{ runId: "run_mixed", task: "Mixed case", status: "unknown", createdAt: 1, updatedAt: 2, sandboxId: "sb_mixed" }],
      processes: [],
    });
    const response = await inbox(owner);
    const body = await response.json() as { items: Array<{ refs?: { runId?: string; sessionId?: string } }> };
    expect(body.items.some((item) => item.refs?.runId === "run_mixed")).toBe(true);
  });

  it("carries the owning web session id on run rows", async () => {
    const owner = "sessions@example.test";
    const id = sessionId(1);
    stateByOwner.set(owner, { approvals: [], runs: [], processes: [] });
    sessionsByOwner.set(owner, [{ id, userId: owner }]);
    stateByOwner.set(`web:${owner}:${id}`, {
      approvals: [],
      runs: [{ runId: "run_session", task: "Session run", status: "unknown", createdAt: 1, updatedAt: 2, sandboxId: "sb_session" }],
      processes: [],
    });
    const response = await inbox(owner);
    const body = await response.json() as { items: Array<{ refs?: { runId?: string; sessionId?: string }; target: { sessionId?: string } }> };
    const row = body.items.find((item) => item.refs?.runId === "run_session");
    expect(row?.refs?.sessionId).toBe(id);
    expect(row?.target.sessionId).toBe(id);
  });

  it("marks source failures instead of presenting an empty source as complete", async () => {
    failingOrchestrators.add("user-a@example.test");
    const response = await inbox("user-a@example.test", environment(Response.json({ error: "down" }, { status: 503 })));
    expect(response.status).toBe(200);
    const body = await response.json() as { incomplete?: boolean; incompleteSources?: string[]; items: unknown[] };
    expect(body.incomplete).toBe(true);
    expect(body.incompleteSources).toEqual(expect.arrayContaining(["automations", "orchestrators"]));
  });

  it("marks orchestrator session discovery failures as incomplete", async () => {
    failingSessionOwners.add("user-a@example.test");
    const response = await inbox("user-a@example.test");
    const body = await response.json() as { incomplete?: boolean; incompleteSources?: string[] };
    expect(body.incomplete).toBe(true);
    expect(body.incompleteSources).toContain("orchestrators");
  });

  it("sets the truncation flag when the orchestrator cap omits registries", async () => {
    const owner = "many-sessions@example.test";
    const ids = Array.from({ length: 7 }, (_, index) => sessionId(index + 1));
    stateByOwner.set(owner, { approvals: [], runs: [], processes: [] });
    sessionsByOwner.set(owner, ids.map((id) => ({ id, userId: owner })));
    const response = await inbox(owner);
    const body = await response.json() as { truncated?: boolean };
    expect(body.truncated).toBe(true);
  });

  it("sets the truncation flag when the room cap omits handoff coverage", async () => {
    collaborationState.rooms = Array.from({ length: 21 }, (_, index) => ({ roomId: `room_${index}`, title: `Room ${index}` }));
    const env = environment();
    env.AGENT_AUDIT = {} as Env["AGENT_AUDIT"];
    const response = await inbox("user-a@example.test", env);
    const body = await response.json() as { truncated?: boolean };
    expect(body.truncated).toBe(true);
  });

  it("marks handoff read failures as incomplete delegation coverage", async () => {
    collaborationState.rooms = [{ roomId: "room_1", title: "Room 1" }];
    collaborationState.failHandoffs = true;
    const env = environment();
    env.AGENT_AUDIT = {} as Env["AGENT_AUDIT"];
    const response = await inbox("user-a@example.test", env);
    const body = await response.json() as { incomplete?: boolean; incompleteSources?: string[] };
    expect(body.incomplete).toBe(true);
    expect(body.incompleteSources).toContain("delegations");
  });

  it("enriches a leaked process with its owning run link", async () => {
    const response = await inbox("user-a@example.test");
    const body = await response.json() as { items: Array<{ kind: string; refs?: { runId?: string; sandboxId?: string; sessionId?: string }; target: { runId?: string; sessionId?: string } }> };
    expect(body.items.find((item) => item.kind === "orphaned-process")).toMatchObject({
      refs: { sandboxId: "sb_a", runId: "run_a", sessionId: "default" },
      target: { surface: "work", runId: "run_a", sessionId: "default" },
    });
  });
});
