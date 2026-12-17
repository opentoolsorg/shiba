import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleTeamWork, type TeamWorkItemDto } from "../src/team-work-routes.js";
import { createTeamWorkTask } from "../src/team-work-tasks-store.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { applyAllMigrations } from "./fixtures/all-migrations.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "member@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => state.userId,
}));

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";
const databases: DatabaseSync[] = [];
afterEach(() => {
  state.userId = MEMBER;
  for (const database of databases.splice(0)) database.close();
});

async function fixture() {
  const { database, sqlite } = customAgentD1();
  databases.push(sqlite);
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Product" }, 1);
  const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email: MEMBER, role: "member" }, 2);
  await acceptTeamWorkspaceInvitation(env, MEMBER, invite.token, 3);
  const send = async (method: string, suffix = "", body?: unknown) => {
    const response = await handleTeamWork(new Request(`https://dashboard.test/api/workspaces/${workspace.workspaceId}/work${suffix}`, {
      method,
      headers: { Origin: "https://dashboard.test", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    if (!response) throw new Error("Expected the Work route to handle this request.");
    return { status: response.status, body: await response.json() as { task: TeamWorkItemDto; tasks: TeamWorkItemDto[]; error?: string } };
  };
  const create = async (title: string) => {
    const created = await send("POST", "", { title });
    expect(created.status).toBe(201);
    return created.body.task;
  };
  return { send, create, env, workspaceId: workspace.workspaceId };
}

describe("lane 5 workspace work ordering and dependencies", () => {
  it("preserves legacy rows and backfills rank during the lane migration", () => {
    const { sqlite } = customAgentD1({ bare: true });
    try {
      applyAllMigrations(sqlite, 103);
      sqlite.exec(`INSERT INTO team_work_tasks
        (tenant_id,workspace_id,task_id,title,status,priority,created_by,version,created_at,updated_at)
        VALUES ('self-hosted','workspace-1','task-preserved','Preserved','todo','medium','human:owner',1,123,124)`);
      applyAllMigrations(sqlite);
      const row = sqlite.prepare(`SELECT task_id,status,rank,proposal_reason,proposal_conversation_id,room_id
        FROM team_work_tasks WHERE task_id='task-preserved'`).get();
      expect(row).toEqual({
        task_id: "task-preserved",
        status: "todo",
        rank: 123,
        proposal_reason: null,
        proposal_conversation_id: null,
        room_id: null,
      });
      expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='team_work_tasks_rank'").get()).toEqual({ name: "team_work_tasks_rank" });
      expect(() => sqlite.exec(`INSERT INTO team_work_tasks
        (tenant_id,workspace_id,task_id,title,status,priority,created_by,version,created_at,updated_at)
        VALUES ('self-hosted','workspace-1','task-invalid','Invalid','legacy','medium','human:owner',1,1,1)`)).toThrow();
    } finally { sqlite.close(); }
  });

  it("persists rank and computes positions from target-column neighbours", async () => {
    const f = await fixture();
    const first = await f.create("First");
    const second = await f.create("Second");
    expect(first.rank).toBeGreaterThan(0);
    expect(second.rank).toBeGreaterThan(first.rank ?? 0);

    const moved = await f.send("PATCH", `/${second.id}`, { patch: { status: "in-progress" } });
    expect(moved.status).toBe(200);
    expect(moved.body.task.rank).toBeGreaterThan(0);

    const appended = await f.send("PATCH", `/${first.id}`, { patch: { status: "in-progress" } });
    expect(appended.status).toBe(200);
    expect(appended.body.task.rank).toBeGreaterThan(moved.body.task.rank ?? 0);

    const beforeSecond = await f.send("PATCH", `/${first.id}`, { patch: { status: "in-progress", beforeId: second.id } });
    expect(beforeSecond.status).toBe(200);
    expect(beforeSecond.body.task.rank).toBeLessThan(moved.body.task.rank ?? 0);

    const listed = await f.send("GET");
    expect(listed.body.tasks.find((task) => task.id === first.id)?.rank).toBe(beforeSecond.body.task.rank);
  });

  it("rejects move neighbours outside the target column without changing the task", async () => {
    const f = await fixture();
    const todo = await f.create("Todo");
    const progress = await f.create("Progress");
    expect((await f.send("PATCH", `/${progress.id}`, { patch: { status: "in-progress" } })).status).toBe(200);

    const bad = await f.send("PATCH", `/${todo.id}`, { patch: { status: "in-progress", afterId: progress.id } });
    expect(bad.status).toBe(200);

    const wrongColumn = await f.send("PATCH", `/${todo.id}`, { patch: { status: "todo", afterId: progress.id } });
    expect(wrongColumn.status).toBe(400);
    expect(wrongColumn.body.error).toBe("Move neighbour not found in the target column.");

    const missing = `task_${"0".repeat(24)}`;
    expect((await f.send("PATCH", `/${todo.id}`, { patch: { beforeId: missing } })).status).toBe(400);
    expect((await f.send("GET")).body.tasks.find((task) => task.id === todo.id)?.status).toBe("in-progress");
  });

  it("accepts task dependencies, keeps external notes free-form, and rejects loops", async () => {
    const f = await fixture();
    const blocker = await f.create("Blocker");
    const dependent = await f.create("Dependent");

    const linked = await f.send("PATCH", `/${dependent.id}`, { patch: { waitingOn: [blocker.id, "Legal review"] } });
    expect(linked.status).toBe(200);
    expect(linked.body.task.waitingOn).toEqual([blocker.id, "Legal review"]);

    const loop = await f.send("PATCH", `/${blocker.id}`, { patch: { waitingOn: [dependent.id] } });
    expect(loop.status).toBe(400);
    expect(loop.body.error).toBe("Dependencies cannot form a loop.");

    expect((await f.send("PATCH", `/${dependent.id}`, { patch: { waitingOn: [dependent.id] } })).status).toBe(400);
    expect((await f.send("PATCH", `/${dependent.id}`, { patch: { waitingOn: [`task_${"0".repeat(24)}`] } })).status).toBe(400);
    expect((await f.send("GET")).body.tasks.find((task) => task.id === dependent.id)?.waitingOn).toEqual([blocker.id, "Legal review"]);
  });

  it("rejects a stale expectedVersion before applying a task patch", async () => {
    const f = await fixture();
    const task = await f.create("Dated task");
    const renamed = await f.send("PATCH", `/${task.id}`, { patch: { title: "Renamed" }, expectedVersion: task.version });
    expect(renamed.status).toBe(200);
    expect(renamed.body.task.version).toBe((task.version ?? 1) + 1);

    const stale = await f.send("PATCH", `/${task.id}`, {
      patch: { startDate: "2026-01-05", endDate: "2026-01-06" },
      expectedVersion: task.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("Task changed since you opened it; review the latest version and retry.");
    expect((await f.send("GET")).body.tasks.find((row) => row.id === task.id)?.startDate).toBeUndefined();

    const current = await f.send("PATCH", `/${task.id}`, {
      patch: { startDate: "2026-01-05", endDate: "2026-01-06" },
      expectedVersion: renamed.body.task.version,
    });
    expect(current.status).toBe(200);
    expect(current.body.task.startDate).toBe("2026-01-05");
  });

  it("keeps carried archived blockers valid without allowing new archived dependencies", async () => {
    const f = await fixture();
    const blocker = await f.create("Old blocker");
    const dependent = await f.create("Dependent");
    const freshBlocker = await f.create("Fresh blocker");
    expect((await f.send("PATCH", `/${dependent.id}`, { patch: { waitingOn: [blocker.id] } })).status).toBe(200);
    expect((await f.send("POST", `/${blocker.id}/archive`, {})).status).toBe(200);

    const edited = await f.send("PATCH", `/${dependent.id}`, { patch: { waitingOn: [blocker.id, freshBlocker.id] } });
    expect(edited.status).toBe(200);
    expect(edited.body.task.waitingOn).toEqual([blocker.id, freshBlocker.id]);

    const unrelated = await f.create("Unrelated");
    const rejected = await f.send("PATCH", `/${unrelated.id}`, { patch: { waitingOn: [blocker.id] } });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toBe("Dependency task not found.");
  });

  it("appends review decisions in their destination columns", async () => {
    const f = await fixture();
    const reviewer = `human:${MEMBER}`;
    const moveTo = async (id: string, status: string, extra: Record<string, unknown> = {}) => {
      const response = await f.send("PATCH", `/${id}`, { patch: { status, ...extra } });
      expect(response.status).toBe(200);
      return response.body.task;
    };
    const firstDone = await f.create("First done");
    const secondDone = await f.create("Second done");
    await moveTo(firstDone.id, "done");
    const doneTail = await moveTo(secondDone.id, "done");
    const approved = await f.create("Approved review");
    await moveTo(approved.id, "in-review", { reviewerId: reviewer });

    const approvedDecision = await f.send("POST", `/${approved.id}/decision`, { decision: "approve" });
    expect(approvedDecision.status).toBe(200);
    expect(approvedDecision.body.task.status).toBe("done");
    expect(approvedDecision.body.task.rank).toBeGreaterThan(doneTail.rank ?? 0);

    const active = await f.create("Active work");
    const activeTail = await moveTo(active.id, "in-progress");
    const sentBack = await f.create("Sent-back review");
    await moveTo(sentBack.id, "in-review", { reviewerId: reviewer });
    const sendBackDecision = await f.send("POST", `/${sentBack.id}/decision`, { decision: "send-back", reason: "Needs another pass" });
    expect(sendBackDecision.status).toBe(200);
    expect(sendBackDecision.body.task.status).toBe("in-progress");
    expect(sendBackDecision.body.task.rank).toBeGreaterThan(activeTail.rank ?? 0);
  });

  it("keeps proposed tasks agent-created while a person can approve one into Todo", async () => {
    const f = await fixture();
    const rejectedCreate = await f.send("POST", "", { title: "Human proposal", status: "proposed" });
    expect(rejectedCreate.status).toBe(400);
    expect((await f.send("GET")).body.tasks).toHaveLength(0);

    const proposed = await createTeamWorkTask(f.env, f.workspaceId, "agent:writer", "Agent proposal", 10, "proposed", { reason: "Three customers are waiting.", conversationId: "conversation-1" });
    expect(proposed).toMatchObject({
      status: "proposed", createdBy: "agent:writer",
      proposalReason: "Three customers are waiting.", proposalConversationId: "conversation-1",
    });
    expect(proposed.activity[0]?.text).toBe("Proposed the task");

    const approved = await f.send("PATCH", `/${proposed.taskId}`, { patch: { status: "todo" } });
    expect(approved.status).toBe(200);
    expect(approved.body.task).toMatchObject({
      status: "todo", proposalReason: "Three customers are waiting.", proposalConversationId: "conversation-1",
    });

    const normal = await f.create("Normal task");
    const rejectedPatch = await f.send("PATCH", `/${normal.id}`, { patch: { status: "proposed" } });
    expect(rejectedPatch.status).toBe(400);
    expect(rejectedPatch.body.error).toBe("A task can be proposed only when it is created.");
    expect((await f.send("GET")).body.tasks.find((task) => task.id === normal.id)?.status).toBe("todo");
  });

  it("validates dependencies before create so a rejected create leaves no partial task", async () => {
    const f = await fixture();
    const missing = `task_${"0".repeat(24)}`;
    const created = await f.send("POST", "", { title: "Broken", waitingOn: [missing] });
    expect(created.status).toBe(400);
    expect((await f.send("GET")).body.tasks).toHaveLength(0);
  });

  it("validates create neighbours before insert so a rejected positioned create leaves no partial task", async () => {
    const f = await fixture();
    const anchor = await f.create("Todo anchor");
    const created = await f.send("POST", "", { title: "Broken", status: "backlog", afterId: anchor.id });
    expect(created.status).toBe(400);
    expect(created.body.error).toBe("Move neighbour not found in the target column.");
    const tasks = (await f.send("GET")).body.tasks;
    expect(tasks.map((task) => task.title)).toEqual(["Todo anchor"]);
  });
});
