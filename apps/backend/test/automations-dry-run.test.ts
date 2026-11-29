import { afterEach, describe, expect, it, vi } from "vitest";

const stub = { fetch: vi.fn(async (_request: Request) => Response.json({ approvalId: "approval-1" })) };
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(async () => stub) }));

import { Automations } from "../src/automations-do.js";
import { createAutomation, type Automation } from "../src/automations.js";
import { LOCAL_INTAKE_HEADER } from "@shiba/shared";
import type { Env } from "../src/env.js";

const REPO = "https://github.com/owner/repo";

class FakeStorage {
  readonly data = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> { return structuredClone(this.data.get(key)) as T | undefined; }
  async put(key: string, value: unknown): Promise<void> { this.data.set(key, structuredClone(value)); }
  async list<T>({ prefix }: { prefix: string }): Promise<Map<string, T>> {
    return new Map([...this.data.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, structuredClone(value) as T]));
  }
  async delete(key: string): Promise<boolean> { return this.data.delete(key); }
  async transaction<T>(callback: (transaction: FakeStorage) => Promise<T>): Promise<T> { return callback(this); }
}

afterEach(() => {
  vi.restoreAllMocks();
  stub.fetch.mockClear();
  stub.fetch.mockImplementation(async () => Response.json({ approvalId: "approval-1" }));
});

function makeDo(items: Automation[], env: Record<string, unknown> = {}) {
  const storage = new FakeStorage();
  storage.data.set("state", { items });
  const instance = new Automations(
    { storage } as unknown as DurableObjectState,
    { AUTOMATIONS_ENABLED: "true", SHIBA_SCOPED_DO: "0", ...env } as unknown as Env,
  );
  const send = (path: string, init?: RequestInit) => instance.fetch(new Request(`https://internal${path}`, init));
  const post = (path: string, body?: unknown) => send(path, body === undefined
    ? { method: "POST" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { instance, post, send, storage };
}

const routine = (overrides: Partial<Automation> = {}) =>
  ({ ...createAutomation({ id: "nightly", prompt: "Summarise the repo", repoUrl: REPO, enabled: false, triggers: [{ kind: "schedule", cron: "0 9 * * *" }] }).automation, ...overrides });

describe("routine test run intake", () => {
  it("queues one rehearsal of a paused routine with every write blocked", async () => {
    const { post } = makeDo([routine()]);
    const response = await post("/api/automations/nightly/test-run");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, id: "nightly", approvalId: "approval-1", dryRun: true });

    const request = stub.fetch.mock.calls[0]?.[0] as unknown as Request;
    const body = await request.clone().json() as Record<string, unknown>;
    expect(body).toMatchObject({
      routineRun: { automationId: "nightly", test: true, dryRun: true },
      repoUrl: REPO,
      publishPullRequest: false,
      task: "Summarise the repo",
    });
    expect(request.headers.get(LOCAL_INTAKE_HEADER)).toBe("routine:nightly:test:dry");
  });

  it("rehearses the reviewed skill snapshots the schedule would run", async () => {
    const { post } = makeDo([routine({ skillPins: [{
      id: "weekly-report", version: "3", source: "drive", instructions: "Write the weekly report.",
      sha256: "a".repeat(64), enabled: true,
    }] })]);
    const response = await post("/api/automations/nightly/test-run");
    expect(response.status).toBe(200);
    const body = await (stub.fetch.mock.calls[0]?.[0] as unknown as Request).clone().json() as Record<string, unknown>;
    expect(String(body.task)).toContain("Skill: weekly-report @ 3");
    expect(String(body.task)).toContain("Write the weekly report.");
  });

  it("routes a scoped rehearsal to the routine's own workspace", async () => {
    const { instance, post } = makeDo([routine()], { SHIBA_SCOPED_DO: "1" });
    Object.assign(instance as unknown as { scope: unknown }, {
      scope: { workspaceId: "ws-acme", fetch: (request: Request, local: (r: Request) => Promise<Response>) => local(request) },
    });
    const response = await post("/api/automations/nightly/test-run");
    expect(response.status).toBe(200);
    const body = await (stub.fetch.mock.calls[0]?.[0] as unknown as Request).clone().json() as Record<string, unknown>;
    expect(body.orgId).toBe("ws-acme");
  });

  it("refuses a rehearsal while automations are disabled globally", async () => {
    const { post } = makeDo([routine()], { AUTOMATIONS_ENABLED: "off" });
    const response = await post("/api/automations/nightly/test-run");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Automations are disabled globally." });
    expect(stub.fetch).not.toHaveBeenCalled();
  });

  it("reports an unknown routine instead of queueing anything", async () => {
    const { post } = makeDo([]);
    const response = await post("/api/automations/missing/test-run");
    expect(response.status).toBe(404);
    expect(stub.fetch).not.toHaveBeenCalled();
  });
});

describe("routine test run report", () => {
  it("stores each refused write against the run that attempted it", async () => {
    const { post, storage } = makeDo([routine()]);
    const response = await post("/internal/test-run-blocked", {
      automationId: "nightly", runId: "run-1", kind: "repository_write",
      target: "POST /owner/repo/git-receive-pack", at: 5,
    });
    expect(response.status).toBe(200);
    const state = storage.data.get("state") as { items: Automation[] };
    expect(state.items[0]?.testRunBlocked).toEqual([
      { runId: "run-1", kind: "repository_write", target: "POST /owner/repo/git-receive-pack", at: 5 },
    ]);
  });

  it("rejects a refusal it cannot attribute", async () => {
    const { post, storage } = makeDo([routine()]);
    expect((await post("/internal/test-run-blocked", { automationId: "nightly", runId: "run-1", kind: "delete_everything", target: "x" })).status).toBe(400);
    expect((await post("/internal/test-run-blocked", { automationId: "missing", runId: "run-1", kind: "pull_request", target: "x" })).status).toBe(404);
    expect((storage.data.get("state") as { items: Automation[] }).items[0]?.testRunBlocked).toBeUndefined();
  });

  it("lists refusal reports next to the routine's own run history", async () => {
    const runs = [{ runId: "agent-tool:approval-1", status: "completed", createdAt: 7, routineRun: { automationId: "nightly", test: true, dryRun: true } }];
    const record = routine({ testRunBlocked: [{ runId: "agent-tool:approval-1", kind: "pull_request", target: REPO, at: 8 }] });
    stub.fetch.mockImplementation(async (request: Request) => new URL(request.url).pathname === "/api/runs"
      ? Response.json({ runs })
      : Response.json({ approvalId: "approval-1" }));
    const { send } = makeDo([record]);
    const response = await send("/api/automations/nightly");
    const body = await response.json() as { testRuns?: unknown[] };
    expect(body.testRuns).toEqual([{
      runId: "agent-tool:approval-1", status: "completed", at: 7,
      blocked: [{ runId: "agent-tool:approval-1", kind: "pull_request", target: REPO, at: 8 }],
    }]);
  });
});
