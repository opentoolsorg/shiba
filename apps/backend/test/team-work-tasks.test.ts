import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { humanActorId } from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { handleTeamWork, type TeamWorkItemDto } from "../src/team-work-routes.js";
import * as taskStore from "../src/team-work-tasks-store.js";
import { createCustomAgent, setCustomAgentArchived } from "../src/custom-agents-store.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "member@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => state.userId,
}));

const OWNER = "owner@example.test", MEMBER = "member@example.test", OTHER = "other@example.test";
const databases: DatabaseSync[] = [];
afterEach(() => { state.userId = MEMBER; for (const database of databases.splice(0)) database.close(); });

async function fixture(withEvents = false) {
  const { database, sqlite } = customAgentD1(); databases.push(sqlite);
  sqlite.exec(readFileSync(new URL("../migrations/0052_search_fts.sql", import.meta.url), "utf8"));
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const frames: Array<{ kind: string; entityId: string; audience: { userIds: string[] }; payload: { task: Record<string, unknown> } }> = [];
  if (withEvents) env.WorkspaceEvents = { getByName: () => ({ fetch: async (request: Request) => {
    frames.push(await request.json() as typeof frames[number]);
    return Response.json({ ok: true });
  } }) } as unknown as NonNullable<Env["WorkspaceEvents"]>;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Product" }, 1);
  const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email: MEMBER, role: "member" }, 2);
  await acceptTeamWorkspaceInvitation(env, MEMBER, invite.token, 3);
  const send = async (method: string, suffix = "", body?: unknown, headers: Record<string, string> = {}) => {
    const response = await handleTeamWork(new Request(`https://dashboard.test/api/workspaces/${workspace.workspaceId}/work${suffix}`, {
      method, headers: { Origin: "https://dashboard.test", "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    if (!response) throw new Error("Expected the Work route to handle this request.");
    return { status: response.status, body: await response.json() as { task: TeamWorkItemDto; tasks: TeamWorkItemDto[]; reviewerCandidates: Array<{ id: string; name: string }>; error?: string } };
  };
  const create = async (title = "Draft launch notes") => {
    const created = await send("POST", "", { title });
    expect(created.status).toBe(201);
    return created.body.task;
  };
  return { send, create, frames, env, workspaceId: workspace.workspaceId };
}

describe("writable shared Work tasks", () => {
  it("names current workspace members for task live events", async () => {
    const f = await fixture(true);
    const task = await f.create();
    await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } });
    await vi.waitFor(() => expect(f.frames).toHaveLength(2));
    expect(f.frames.map((frame) => frame.kind)).toEqual(["task.created", "task.updated"]);
    for (const frame of f.frames) expect(frame.audience.userIds.sort()).toEqual([MEMBER, OWNER].sort());
    expect(f.frames[0]?.payload.task).toMatchObject({ id: task.id, title: task.title, status: "todo", version: 1 });
    expect(f.frames[1]?.payload.task).toMatchObject({ id: task.id, status: "done", version: 2 });
    for (const frame of f.frames) {
      expect(frame.payload.task).not.toHaveProperty("objective");
      expect(frame.payload.task).not.toHaveProperty("context");
      expect(frame.payload.task).not.toHaveProperty("activity");
    }
    await f.send("POST", `/${task.id}/archive`, {});
    expect(f.frames.at(-1)?.payload.task).toMatchObject({ id: task.id, archived: true, version: 3 });
  });

  it("assigns a workspace human as owner from the same candidate list reviewers use", async () => {
    const f = await fixture();
    const task = await f.create();
    const listed = await f.send("GET");
    expect(listed.body.reviewerCandidates).toContainEqual({ id: humanActorId(MEMBER), name: MEMBER });
    expect(listed.body.reviewerCandidates).toContainEqual({ id: humanActorId(OWNER), name: OWNER });

    const assigned = await f.send("PATCH", `/${task.id}`, { patch: { ownerId: humanActorId(OWNER) } });
    expect(assigned.status).toBe(200);
    expect(assigned.body.task).toMatchObject({ ownerId: humanActorId(OWNER), assigneeActorId: humanActorId(OWNER), assigneeUserId: OWNER, assigneeKind: "human", status: "todo" });
    expect(assigned.body.task.runId).toBeUndefined();
    expect(assigned.body.task.approvalRequired).not.toBe(true);

    const stored = (await f.send("GET")).body.tasks.find((item) => item.id === task.id);
    expect(stored?.ownerId).toBe(humanActorId(OWNER));
  });

  it("keeps committed writes successful when realtime publication fails", async () => {
    const f = await fixture(true);
    f.env.WorkspaceEvents = { getByName: () => ({ fetch: async () => { throw new Error("socket unavailable"); } }) } as unknown as NonNullable<Env["WorkspaceEvents"]>;
    const task = await f.create();
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(200);
    expect((await f.send("GET")).body.tasks[0]?.status).toBe("done");
  });

  it("creates, edits, comments on and archives a task with recorded activity", async () => {
    const f = await fixture();
    const task = await f.create();
    expect(task).toMatchObject({ title: "Draft launch notes", status: "todo", priority: "medium", blocked: false, archived: false });
    expect(task.id).toMatch(/^task_[a-f0-9]{24}$/);
    expect(task.activity).toEqual([expect.objectContaining({ kind: "created", actorId: humanActorId(MEMBER) })]);

    const parent = await f.create("Launch");
    const patched = await f.send("PATCH", `/${task.id}`, { patch: {
      status: "in-progress", ownerId: humanActorId(OWNER), reviewerId: "agent:writer", priority: "high",
      startDate: "2026-11-02", endDate: "2026-11-09", parentId: parent.id, blocked: true,
      objective: "Ship the notes", waitingOn: ["Legal"], context: ["Draft doc"], doneWhen: ["Published"],
    } });
    expect(patched.status).toBe(200);
    expect(patched.body.task).toMatchObject({
      status: "in-progress", ownerId: humanActorId(OWNER), assigneeActorId: humanActorId(OWNER), assigneeKind: "human",
      assigneeUserId: OWNER, reviewerId: "agent:writer", priority: "high", startDate: "2026-11-02", endDate: "2026-11-09",
      parentId: parent.id, blocked: true, objective: "Ship the notes", waitingOn: ["Legal"], context: ["Draft doc"], doneWhen: ["Published"],
    });
    expect(patched.body.task.activity?.filter((entry) => entry.kind === "change")).toHaveLength(12);

    state.userId = OWNER;
    const commented = await f.send("POST", `/${task.id}/comments`, { text: "Looks good" });
    expect(commented.status).toBe(200);
    expect(commented.body.task.activity?.at(-1)).toMatchObject({ kind: "comment", actorId: humanActorId(OWNER), text: "Looks good" });

    const cleared = await f.send("PATCH", `/${task.id}`, { patch: { ownerId: null, parentId: null } });
    expect(cleared.body.task.ownerId).toBeUndefined();
    expect(cleared.body.task.parentId).toBeUndefined();

    let listed = await f.send("GET");
    expect(listed.status).toBe(200);
    expect(listed.body.tasks.map((item) => item.id).sort()).toEqual([task.id, parent.id].sort());
    expect(listed.body.tasks.find((item) => item.id === task.id)).toMatchObject({ status: "in-progress", objective: "Ship the notes" });

    const archived = await f.send("POST", `/${task.id}/archive`, {});
    expect(archived.body.task.archived).toBe(true);
    listed = await f.send("GET");
    expect(listed.body.tasks.map((item) => item.id)).toEqual([parent.id]);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(404);
  });

  it("accepts optional patch fields when creating a task", async () => {
    const f = await fixture();
    const created = await f.send("POST", "", { title: "Review copy", status: "in-review", priority: "urgent", ownerId: "agent:writer", doneWhen: ["Approved"] });
    expect(created.status).toBe(201);
    expect(created.body.task).toMatchObject({ title: "Review copy", status: "in-review", priority: "urgent", assigneeKind: "agent",
      assigneeActorId: "agent:writer", doneWhen: ["Approved"], archived: false });
    expect(created.body.task.activity?.map((entry) => entry.kind)).toEqual(["created", "change", "change", "change", "change"]);
  });

  it("lets the person who got a task from a chat work on it and finish it", async () => {
    const f = await fixture();
    state.userId = OWNER;
    const { body: { task } } = await f.send("POST", "", { title: "Call the hotel", ownerId: humanActorId(MEMBER), objective: "Call the hotel\nAsk for two rooms." });
    expect(task).toMatchObject({ ownerId: humanActorId(MEMBER), assigneeUserId: MEMBER, roomId: "", objective: "Call the hotel\nAsk for two rooms." });
    state.userId = MEMBER;
    expect((await f.send("POST", `/${task.id}/comments`, { text: "Booked" })).status).toBe(200);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).body.task.status).toBe("done");
  });

  it("rejects non-members with 403 on every write and hides the workspace on read", async () => {
    const f = await fixture();
    const task = await f.create();
    state.userId = OTHER;
    expect((await f.send("POST", "", { title: "Intrude" })).status).toBe(403);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(403);
    expect((await f.send("POST", `/${task.id}/comments`, { text: "hi" })).status).toBe(403);
    expect((await f.send("POST", `/${task.id}/archive`, {})).status).toBe(403);
    expect((await f.send("GET")).status).toBe(404);
  });

  it("validates bodies, methods and origin", async () => {
    const f = await fixture();
    const task = await f.create();
    for (const body of [{}, { title: "" }, { title: "x".repeat(201) }, { title: "ok", extra: 1 }, { title: "ok", status: "shipped" },
      { title: "ok", ownerId: humanActorId(OTHER) }, { title: "ok", parentId: `task_${"0".repeat(24)}` },
      { title: "ok", startDate: "2026-11-09", endDate: "2026-11-02" }]) {
      expect((await f.send("POST", "", body)).status).toBe(400);
    }
    expect((await f.send("GET")).body.tasks).toHaveLength(1);
    for (const patch of [{}, { status: "shipped" }, { unknown: 1 }, { startDate: "11/02/2026" }, { ownerId: "nobody" },
      { ownerId: humanActorId(OTHER) }, { parentId: task.id }, { startDate: "2026-11-09", endDate: "2026-11-02" }]) {
      expect((await f.send("PATCH", `/${task.id}`, { patch })).status).toBe(400);
    }
    expect((await f.send("POST", `/${task.id}/comments`, { text: "   " })).status).toBe(400);
    expect((await f.send("PATCH", `/task_${"0".repeat(24)}`, { patch: { status: "done" } })).status).toBe(404);
    expect((await f.send("POST", `/${task.id}`, { patch: { status: "done" } })).status).toBe(405);
    expect((await f.send("POST", "", { title: "x" }, { Origin: "https://evil.test" })).status).toBe(403);
    expect((await f.send("POST", "", { title: "x" }, { "Content-Type": "text/plain" })).status).toBe(415);
  });

  describe("owner conversation projection", () => {
    const hire = (f: Awaited<ReturnType<typeof fixture>>, workspaceId = f.workspaceId, slug = "writer") =>
      createCustomAgent(f.env, `team:${workspaceId}`, slug, { name: "Writer", instructions: "Prepare reviewed work.", harness: "opencode" });
    const listed = async (f: Awaited<ReturnType<typeof fixture>>) => (await f.send("GET")).body.tasks[0];

    it("names the employee only for a viewer with chat access, and projects nothing that starts work", async () => {
      const f = await fixture();
      const profile = await hire(f);
      const created = await f.send("POST", "", { title: "Draft", ownerId: `agent:${profile.id}` });
      expect(created.body.task.ownerConversation).toEqual({ ownerId: `agent:${profile.id}`, employeeId: profile.id });
      expect((await listed(f))?.ownerConversation).toEqual({ ownerId: `agent:${profile.id}`, employeeId: profile.id });
      expect(created.body.task.runId).toBeUndefined();
      expect(created.body.task.approvalRequired).toBeUndefined();
    });

    it("projects only documented task fields and never trusts an owner conversation on a stored row", async () => {
      const f = await fixture();
      const profile = await hire(f);
      const ownerId = `agent:${profile.id}`;
      const { body: { task } } = await f.send("POST", "", { title: "Draft", ownerId });
      const stored = await taskStore.listTeamWorkTasks(f.env, f.workspaceId);
      const rows = {
        tasks: stored.tasks.map((row) => ({
          ...row,
          id: "wrong-task",
          viewerCanApprove: true,
          ownerConversation: { ownerId: "agent:wrong-owner", employeeId: "wrong-employee", extra: "private" },
          privateNote: "not public",
        })),
        truncated: false,
      };
      const list = vi.spyOn(taskStore, "listTeamWorkTasks").mockResolvedValue(rows);
      try {
        const allowed = await listed(f);
        expect(allowed).toMatchObject({ id: task.id, title: task.title, viewerCanApprove: false });
        expect(allowed?.ownerConversation).toEqual({ ownerId, employeeId: profile.id });
        expect(allowed).not.toHaveProperty("privateNote");
        expect(allowed).toHaveProperty("createdBy", humanActorId(MEMBER));

        await setEmployeeAccess(f.env, f.workspaceId, profile.id, OWNER, { principalKind: "everyone", level: "view" });
        expect(await listed(f)).not.toHaveProperty("ownerConversation");
      } finally {
        list.mockRestore();
      }
    });

    it("projects the same field on every task write response", async () => {
      const f = await fixture();
      const profile = await hire(f);
      const owner = `agent:${profile.id}`;
      const expected = { ownerId: owner, employeeId: profile.id };
      const task = (await f.send("POST", "", { title: "Draft", ownerId: owner })).body.task;
      const patched = await f.send("PATCH", `/${task.id}`, { patch: { priority: "high" } });
      expect(patched.body.task.ownerConversation).toEqual(expected);
      const commented = await f.send("POST", `/${task.id}/comments`, { text: "hi" });
      expect(commented.body.task.ownerConversation).toEqual(expected);
      const review = (await f.send("POST", "", { title: "Review", ownerId: owner, reviewerId: humanActorId(MEMBER), status: "in-review" })).body.task;
      const decided = await f.send("POST", `/${review.id}/decision`, { decision: "approve" });
      expect(decided.body.task.ownerConversation).toEqual(expected);
      const archived = await f.send("POST", `/${task.id}/archive`, {});
      expect(archived.body.task.ownerConversation).toEqual(expected);
    });

    it("hides the field on write responses for a view-only member", async () => {
      const f = await fixture();
      const profile = await hire(f);
      const owner = `agent:${profile.id}`;
      await setEmployeeAccess(f.env, f.workspaceId, profile.id, OWNER, { principalKind: "everyone", level: "view" });
      const task = (await f.send("POST", "", { title: "Draft", ownerId: owner })).body.task;
      expect(task.ownerConversation).toBeUndefined();
      expect((await f.send("POST", `/${task.id}/comments`, { text: "hi" })).body.task.ownerConversation).toBeUndefined();
    });

    it("degrades one owner whose access lookup fails instead of failing the list", async () => {
      const f = await fixture();
      const good = await hire(f);
      const flaky = await hire(f, f.workspaceId, "flaky");
      await f.send("POST", "", { title: "Good", ownerId: `agent:${good.id}` });
      await f.send("POST", "", { title: "Flaky", ownerId: "agent:flaky" });
      const prepare = f.env.AGENT_AUDIT!.prepare.bind(f.env.AGENT_AUDIT);
      f.env.AGENT_AUDIT!.prepare = ((sql: string) => {
        const statement = prepare(sql);
        const bind = statement.bind.bind(statement);
        statement.bind = ((...args: unknown[]) => {
          if (JSON.stringify(args).includes(flaky.id) && sql.includes("org_custom_agents")) throw new Error("D1 unavailable");
          return bind(...args);
        }) as typeof statement.bind;
        return statement;
      }) as typeof f.env.AGENT_AUDIT.prepare;
      const listed = await f.send("GET");
      expect(listed.status).toBe(200);
      const byTitle = Object.fromEntries(listed.body.tasks.map((task) => [task.title, task]));
      expect(byTitle.Good?.ownerConversation?.employeeId).toBe(good.id);
      expect(byTitle.Flaky?.ownerConversation).toBeUndefined();
    });

    it("resolves a slug owner to the employee id", async () => {
      const f = await fixture();
      const profile = await hire(f);
      const created = await f.send("POST", "", { title: "Draft", ownerId: "agent:writer" });
      expect(created.body.task.ownerConversation).toEqual({ ownerId: "agent:writer", employeeId: profile.id });
    });

    it("omits the link for a member limited to view access, while an admin still gets it", async () => {
      const f = await fixture();
      const profile = await hire(f);
      await f.send("POST", "", { title: "Draft", ownerId: `agent:${profile.id}` });
      await setEmployeeAccess(f.env, f.workspaceId, profile.id, OWNER, { principalKind: "everyone", level: "view" });
      expect((await listed(f))?.ownerConversation).toBeUndefined();
      await setEmployeeAccess(f.env, f.workspaceId, profile.id, OWNER, { principalKind: "user", principalId: MEMBER, level: "chat" });
      expect((await listed(f))?.ownerConversation?.employeeId).toBe(profile.id);
      await setEmployeeAccess(f.env, f.workspaceId, profile.id, OWNER, { principalKind: "user", principalId: MEMBER, level: "none" });
      expect((await listed(f))?.ownerConversation).toBeUndefined();
      state.userId = OWNER;
      expect((await listed(f))?.ownerConversation?.employeeId).toBe(profile.id);
    });

    it("omits the link for human owners, an unknown employee and an archived employee", async () => {
      const f = await fixture();
      const profile = await hire(f);
      const human = (await f.send("POST", "", { title: "Mine", ownerId: humanActorId(MEMBER) })).body.task;
      expect(human.ownerConversation).toBeUndefined();
      const ghost = (await f.send("POST", "", { title: "Ghost", ownerId: "agent:nobody" })).body.task;
      expect(ghost.ownerConversation).toBeUndefined();
      const owned = (await f.send("POST", "", { title: "Draft", ownerId: `agent:${profile.id}` })).body.task;
      expect(owned.ownerConversation).toBeDefined();
      await setCustomAgentArchived(f.env, `team:${f.workspaceId}`, profile.id, true);
      const after = (await f.send("GET")).body.tasks.find((task) => task.id === owned.id);
      expect(after?.ownerConversation).toBeUndefined();
    });

    it("never resolves an employee of another workspace and hides the list from a non-member", async () => {
      const f = await fixture();
      const elsewhere = await createTeamWorkspace(f.env, OTHER, { name: "Elsewhere" }, 10);
      const foreign = await hire(f, elsewhere.workspaceId, "outsider");
      const created = await f.send("POST", "", { title: "Draft", ownerId: `agent:${foreign.id}` });
      expect(created.body.task.ownerConversation).toBeUndefined();
      expect((await listed(f))?.ownerConversation).toBeUndefined();
      state.userId = OTHER;
      expect((await f.send("GET")).status).toBe(404);
    });
  });
});
