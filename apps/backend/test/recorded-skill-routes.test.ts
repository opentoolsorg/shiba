import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleRecordedSkillDraft } from "../src/recorded-skill-routes.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const mocks = vi.hoisted(() => ({
  orchestratorFetch: vi.fn(),
  readRunEvents: vi.fn(),
  roomNames: [] as string[],
}));

vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(async () => ({ fetch: mocks.orchestratorFetch })),
  routeAgentRequest: vi.fn(async () => null),
}));

const completedRun = {
  runId: "run-complete",
  sandboxId: "sandbox-1",
  repoUrl: "",
  task: "Record the account workflow",
  baseBranch: "main",
  publishPullRequest: false,
  generation: 1,
  status: "completed",
  createdAt: 1,
  updatedAt: 2,
};

function claudeTool(name: string, input: Record<string, unknown>): string {
  return JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
}

function replay(lines: string[]) {
  return {
    runId: "run-complete",
    after: 0,
    oldest: 1,
    latest: lines.length,
    nextCursor: lines.length,
    hasMore: false,
    gap: false,
    frames: lines.map((line, index) => ({
      type: "run:event",
      sequence: index + 1,
      eventId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      runId: "run-complete",
      createdAt: index + 1,
      event: { kind: "terminal", stream: "stdout", data: `${line}\n` },
    })),
  };
}

function env(lines: string[]) {
  const d1 = customAgentD1();
  mocks.readRunEvents.mockImplementation(async (_identity: unknown, after: number) => ({ ...replay(lines), after }));
  return {
    bindings: {
      REQUIRE_ACCESS: true,
      AGENT_AUDIT: d1.database,
      CodingOrchestrator: {},
      ConversationRoom: {
        getByName: (name: string) => {
          mocks.roomNames.push(name);
          return { readRunEvents: mocks.readRunEvents };
        },
      },
    } as unknown as Env,
    sqlite: d1.sqlite,
  };
}

function request(body: unknown, runId = "run-complete", origin = "https://shiba.test") {
  return new Request(`https://shiba.test/api/runs/${encodeURIComponent(runId)}/skill-draft`, {
    method: "POST",
    headers: {
      "CF-Access-Authenticated-User-Email": "owner@example.test",
      "content-type": "application/json",
      ...(origin ? { origin } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.roomNames.length = 0;
  mocks.orchestratorFetch.mockImplementation(async (input: Request | string) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.pathname === "/api/runs/run-complete") return Response.json({ run: completedRun });
    return Response.json({ error: "Run not found." }, { status: 404 });
  });
});

describe("recorded skill draft route", () => {
  it("previews a completed run without saving and compiles redacted parameterized steps", async () => {
    const { bindings, sqlite } = env([
      claudeTool("browser_open", { url: "https://example.test/login" }),
      claudeTool("browser_type", { selector: "input[type=password]", text: "not-stored-password" }),
    ]);
    const response = await handleRecordedSkillDraft(request({}), bindings);
    expect(response?.status).toBe(200);
    const body = await response?.json() as { ok: boolean; draft: { instructions: string; actions: unknown[]; parameters: Array<{ sensitive: boolean }> } };
    expect(body.ok).toBe(true);
    expect(body.draft.actions).toHaveLength(2);
    expect(body.draft.instructions).not.toContain("not-stored-password");
    expect(body.draft.parameters.some((parameter) => !parameter.sensitive)).toBe(true);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM skills").get()).toMatchObject({ count: 0 });
    expect(mocks.roomNames[0]).toBe(JSON.stringify(["owner@example.test", "default"]));
  });

  it("saves only a draft requiring the normal review and activation lifecycle", async () => {
    const { bindings, sqlite } = env([claudeTool("browser_snapshot", {})]);
    const response = await handleRecordedSkillDraft(request({ save: true, name: "Account workflow" }), bindings);
    expect(response?.status).toBe(201);
    const body = await response?.json() as { skill: { id: string; status: string; name: string } };
    expect(body.skill).toMatchObject({ status: "draft", name: "Account workflow" });
    expect(sqlite.prepare("SELECT status, active_version, reviewed_version FROM skills WHERE id = ?").get(body.skill.id))
      .toMatchObject({ status: "draft", active_version: null, reviewed_version: null });
  });

  it("scrubs credential-shaped text from human-edited instructions before durable storage", async () => {
    const secret = "ghp_a123456789012345";
    const { bindings, sqlite } = env([claudeTool("browser_snapshot", {})]);
    const response = await handleRecordedSkillDraft(request({
      save: true,
      name: "Edited workflow",
      instructions: `Use this token ${secret} and password hunter2`,
    }), bindings);
    expect(response?.status).toBe(201);
    const body = await response?.json() as { skill: { id: string; instructions: string } };
    expect(body.skill.instructions).not.toContain(secret);
    expect(body.skill.instructions).not.toContain("hunter2");
    const stored = sqlite.prepare("SELECT instructions FROM skill_versions WHERE skill_id = ?").get(body.skill.id) as { instructions: string };
    expect(stored.instructions).not.toContain(secret);
    expect(stored.instructions).not.toContain("hunter2");
  });

  it("refuses incomplete runs and cross-site posts", async () => {
    mocks.orchestratorFetch.mockImplementation(async () => Response.json({ run: { ...completedRun, status: "running" } }));
    const { bindings } = env([]);
    expect((await handleRecordedSkillDraft(request({}), bindings))?.status).toBe(409);
    expect((await handleRecordedSkillDraft(request({}, "run-complete", "https://evil.test"), bindings))?.status).toBe(403);
  });

  it("refuses to save an empty draft when no structured actions were retained", async () => {
    const { bindings, sqlite } = env([]);
    const response = await handleRecordedSkillDraft(request({ save: true }), bindings);
    expect(response?.status).toBe(409);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM skills").get()).toMatchObject({ count: 0 });
  });

  it("does not leak another run or missing recordings into a skill", async () => {
    const { bindings } = env([]);
    expect((await handleRecordedSkillDraft(request({}, "run-other"), bindings))?.status).toBe(404);
  });
});
