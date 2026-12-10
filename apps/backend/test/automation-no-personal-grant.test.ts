import { describe, expect, it, vi } from "vitest";

vi.mock("agents/routing", () => ({ getAgentByName: vi.fn() }));
vi.mock("../src/slack-routes.js", () => ({ ORCHESTRATOR_NAME: "default" }));

import { Automations, type OrchestratorStub } from "../src/automations-do.js";
import { createAutomation } from "../src/automations.js";
import type { Env } from "../src/env.js";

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

const NOW = Date.UTC(2026, 9, 28, 10, 0);

describe("a scheduled automation never reaches a personal grant", () => {
  it("queues one frozen approval with no personal-execution, local-runtime, machine, harness or account fields, and decides nothing", async () => {
    const scheduled = createAutomation({
      id: "nightly", prompt: "Prepare a draft", repoUrl: "https://github.com/owner/repo",
      triggers: [{ kind: "schedule", cron: "0 3 * * *", timezone: "America/Los_Angeles" }],
    }).automation;
    const storage = new FakeStorage();
    storage.data.set("state", { items: [scheduled] });
    const env = { AUTOMATIONS_ENABLED: "true", AI: {}, ORCHESTRATOR_MODEL: "@cf/test/model" } as unknown as Env;
    const automation = new Automations({ storage } as unknown as DurableObjectState, env);
    const requests: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = [];
    const orchestrator: OrchestratorStub = {
      fetch: vi.fn(async (request: Request) => {
        const url = new URL(request.url);
        const text = request.method === "GET" ? "" : await request.clone().text();
        requests.push({ method: request.method, path: url.pathname, body: text ? JSON.parse(text) as Record<string, unknown> : null });
        if (request.method === "GET" && url.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [] });
        if (request.method === "GET" && url.pathname === "/api/runs") return Response.json({ runs: [] });
        return Response.json({ approvalId: "pending-approval" });
      }),
    };
    expect(await automation.tick(orchestrator, NOW)).toEqual({ fired: 1 });
    const queued = requests.filter((entry) => entry.method === "POST");
    expect(queued.map((entry) => entry.path)).toEqual(["/api/runs"]);
    const body = queued[0]?.body ?? {};
    for (const field of ["personalExecution", "runtime", "targetMachineId", "harness", "authAccount", "connectionId", "collaborationHandoffId"]) {
      expect(body).not.toHaveProperty(field);
    }
    expect(requests.some((entry) => /\/approvals\/.+\/(decide|approve)/.test(entry.path))).toBe(false);
  });
});
