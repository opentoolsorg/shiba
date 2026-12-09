import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { humanActorId } from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { handleTeamWork, type TeamWorkItemDto } from "../src/team-work-routes.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "member@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => state.userId,
}));

const OWNER = "owner@example.test", ADMIN = "admin@example.test", MEMBER = "member@example.test", REVIEWER = "reviewer@example.test", OUTSIDER = "outsider@example.test";
const databases: DatabaseSync[] = [];
afterEach(() => { state.userId = MEMBER; for (const database of databases.splice(0)) database.close(); });

async function fixture(withEvents = false) {
  const { database, sqlite } = customAgentD1(); databases.push(sqlite);
  sqlite.exec(readFileSync(new URL("../migrations/0052_search_fts.sql", import.meta.url), "utf8"));
  const touched = new Set<string>();
  const env = new Proxy({ AGENT_AUDIT: database } as unknown as Env, {
    get(target, key) { if (typeof key === "string" && key !== "AGENT_AUDIT") touched.add(key); return Reflect.get(target, key); },
  });
  const frames: unknown[] = [];
  if (withEvents) env.WorkspaceEvents = { getByName: () => ({ fetch: async (request: Request) => {
    frames.push(await request.json());
    return Response.json({ ok: true });
  } }) } as unknown as NonNullable<Env["WorkspaceEvents"]>;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Product" }, 1);
  let at = 2;
  for (const [email, role] of [[ADMIN, "admin"], [MEMBER, "member"], [REVIEWER, "member"]] as const) {
    const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email, role }, at++);
    await acceptTeamWorkspaceInvitation(env, email, invite.token, at++);
  }
  const send = async (method: string, suffix = "", body?: unknown) => {
    const response = await handleTeamWork(new Request(`https://dashboard.test/api/workspaces/${workspace.workspaceId}/work${suffix}`, {
      method, headers: { Origin: "https://dashboard.test", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    if (!response) throw new Error("Expected the Work route to handle this request.");
    return { status: response.status, body: await response.json() as {
      task: TeamWorkItemDto; tasks: TeamWorkItemDto[]; reviewerCandidates: Array<{ id: string; name: string }>; viewerIsAdmin: boolean; error?: string;
    } };
  };
  const as = (userId: string) => { state.userId = userId; };
  const inReview = async (reviewer: string | null = humanActorId(REVIEWER)) => {
    as(MEMBER);
    const created = await send("POST", "", { title: "Draft launch notes", ownerId: humanActorId(MEMBER), status: "in-review", ...(reviewer ? { reviewerId: reviewer } : {}) });
    expect(created.status).toBe(201);
    return created.body.task;
  };
  return { send, as, inReview, touched, workspaceId: workspace.workspaceId, sqlite, env, database, frames };
}

describe("reviewer decisions on workspace tasks", () => {
  it("lets the named reviewer approve and records who approved", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(REVIEWER);
    const approved = await f.send("POST", `/${task.id}/decision`, { decision: "approve" });
    expect(approved.status).toBe(200);
    expect(approved.body.task.status).toBe("done");
    expect(approved.body.task.activity?.at(-1)).toMatchObject({ kind: "change", actorId: humanActorId(REVIEWER), text: "Approved the task" });
    expect((await f.send("GET")).body.tasks.find((item) => item.id === task.id)?.status).toBe("done");
  });

  it("sends a task back to in progress with the reason in the activity log", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(REVIEWER);
    const sent = await f.send("POST", `/${task.id}/decision`, { decision: "send-back", reason: "Missing the pricing section" });
    expect(sent.status).toBe(200);
    expect(sent.body.task.status).toBe("in-progress");
    expect(sent.body.task.activity?.at(-1)).toMatchObject({
      kind: "change", actorId: humanActorId(REVIEWER), text: "Sent the task back: Missing the pricing section",
    });
  });

  it("requires a reason to send a task back", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(REVIEWER);
    for (const body of [{ decision: "send-back" }, { decision: "send-back", reason: "   " }, { decision: "send-back", reason: "x".repeat(2001) },
      { decision: "send-back", reason: "secret\u0000suffix" }, { decision: "send-back", reason: " \u001bUse a normal reason" },
      { decision: "approve", expectedVersion: 0 }, { decision: "approve", reason: "extra" }, { decision: "reject" }, {}]) {
      expect((await f.send("POST", `/${task.id}/decision`, body)).status).toBe(400);
    }
    expect((await f.send("GET")).body.tasks[0]?.status).toBe("in-review");
  });

  it("refuses a member who is not the reviewer with 403 and leaves the task untouched", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(MEMBER);
    for (const body of [{ decision: "approve" }, { decision: "send-back", reason: "Nope" }]) {
      const denied = await f.send("POST", `/${task.id}/decision`, body);
      expect(denied.status).toBe(403);
    }
    const [stored] = (await f.send("GET")).body.tasks;
    expect(stored).toMatchObject({ status: "in-review" });
    expect(stored?.activity?.map((entry) => entry.kind)).not.toContain("comment");
    expect(stored?.activity?.some((entry) => /Approved|Sent the task back/.test(entry.text))).toBe(false);
  });

  it("lets a workspace admin and the owner decide on behalf of the reviewer", async () => {
    const f = await fixture();
    const first = await f.inReview();
    f.as(ADMIN);
    expect((await f.send("POST", `/${first.id}/decision`, { decision: "approve" })).body.task.status).toBe("done");
    const second = await f.inReview();
    f.as(OWNER);
    expect((await f.send("POST", `/${second.id}/decision`, { decision: "send-back", reason: "Redo" })).body.task.status).toBe("in-progress");
  });

  it("returns 404 to a member of another workspace on the decision route", async () => {
    const f = await fixture();
    const task = await f.inReview();
    await createTeamWorkspace(f.env, OUTSIDER, { name: "Other project" }, 20);
    f.as(OUTSIDER);
    expect((await f.send("POST", `/${task.id}/decision`, { decision: "approve" })).status).toBe(404);
    expect((await f.send("POST", `/${task.id}/decision`, { decision: "send-back", reason: "No" })).status).toBe(404);
    expect((await f.send("GET")).status).toBe(404);
    f.as(REVIEWER);
    expect((await f.send("GET")).body.tasks[0]?.status).toBe("in-review");
  });

  it("only decides tasks that are in review and have a reviewer", async () => {
    const f = await fixture();
    f.as(MEMBER);
    const todo = (await f.send("POST", "", { title: "Not yet", reviewerId: humanActorId(REVIEWER) })).body.task;
    const unreviewed = await f.inReview(null);
    f.as(REVIEWER);
    expect((await f.send("POST", `/${todo.id}/decision`, { decision: "approve" })).status).toBe(409);
    f.as(ADMIN);
    expect((await f.send("POST", `/${unreviewed.id}/decision`, { decision: "approve" })).status).toBe(409);
    expect((await f.send("POST", `/task_${"0".repeat(24)}/decision`, { decision: "approve" })).status).toBe(404);
    const done = await f.inReview();
    f.as(REVIEWER);
    await f.send("POST", `/${done.id}/decision`, { decision: "approve" });
    expect((await f.send("POST", `/${done.id}/decision`, { decision: "approve" })).status).toBe(409);
  });

  it("rejects a stale expected task version while accepting the current one", async () => {
    const f = await fixture(true);
    const task = await f.inReview();
    f.as(MEMBER);
    const edited = (await f.send("PATCH", `/${task.id}`, { patch: { title: "Changed during review" } })).body.task;
    const before = f.frames.length;
    f.as(REVIEWER);
    const stale = await f.send("POST", `/${task.id}/decision`, { decision: "approve", expectedVersion: task.version });
    expect(stale.status).toBe(409);
    expect(f.frames).toHaveLength(before);
    const approved = await f.send("POST", `/${task.id}/decision`, { decision: "approve", expectedVersion: edited.version });
    expect(approved.status).toBe(200);
    expect(approved.body.task.status).toBe("done");
    expect(approved.body.task.version).toBeGreaterThan(task.version!);
  });

  it.each([
    [REVIEWER, "removed", "member", "decision"],
    [ADMIN, "active", "member", "decision"],
    [ADMIN, "active", "member", "patch"],
  ] as const)("fences %s when membership becomes %s/%s during a %s write", async (user, status, role, path) => {
    const f = await fixture(true);
    const task = await f.inReview();
    const prepare = f.database.prepare;
    const before = f.frames.length;
    const spy = vi.spyOn(f.database, "prepare").mockImplementation((sql) => {
      if (sql.startsWith("UPDATE team_work_tasks SET")) {
        f.sqlite.prepare("UPDATE team_workspace_memberships SET status=?,role=?,version=version+1 WHERE workspace_id=? AND user_id=?")
          .run(status, role, f.workspaceId, user);
      }
      return prepare(sql);
    });
    f.as(user);
    const denied = path === "decision"
      ? await f.send("POST", `/${task.id}/decision`, { decision: "approve", expectedVersion: task.version })
      : await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } });
    spy.mockRestore();
    expect(denied.status).toBe(409);
    expect(f.frames).toHaveLength(before);
    f.as(OWNER);
    expect((await f.send("GET")).body.tasks[0]).toMatchObject({ status: "in-review", version: task.version, activity: task.activity });
  });

  it("uses only the workspace task store: no run, publication, sandbox or other binding is touched", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.touched.clear();
    f.as(REVIEWER);
    expect((await f.send("POST", `/${task.id}/decision`, { decision: "approve" })).status).toBe(200);
    expect([...f.touched].filter((key) => key !== "WorkspaceEvents")).toEqual([]);
    const tables = (f.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((row) => row.name);
    for (const name of tables.filter((table) => /^(approvals|runs|run_|collaboration_handoffs)/.test(table))) {
      expect((f.sqlite.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get() as { n: number }).n).toBe(0);
    }
  });
});

describe("closing a task from review", () => {
  it("refuses a non-reviewer member who tries to close it by editing the status", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(MEMBER);
    for (const status of ["done", "cancelled"]) {
      expect((await f.send("PATCH", `/${task.id}`, { patch: { status } })).status).toBe(403);
    }
    expect((await f.send("GET")).body.tasks[0]?.status).toBe("in-review");
  });

  it("refuses a non-reviewer who tries to name themselves reviewer or clear the reviewer", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(MEMBER);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { reviewerId: humanActorId(MEMBER), status: "done" } })).status).toBe(403);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { reviewerId: humanActorId(MEMBER) } })).status).toBe(403);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { reviewerId: null } })).status).toBe(403);
    expect((await f.send("GET")).body.tasks[0]?.reviewerId).toBe(humanActorId(REVIEWER));
  });

  it("still lets any member edit other fields and move a reviewed task between open statuses", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(MEMBER);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { priority: "high", objective: "Clarify scope" } })).status).toBe(200);
    for (const status of ["in-progress", "todo", "backlog", "in-review"]) {
      expect((await f.send("PATCH", `/${task.id}`, { patch: { status } })).status).toBe(200);
    }
    expect((await f.send("POST", `/${task.id}/comments`, { text: "Thanks" })).status).toBe(200);
  });

  it("lets the reviewer and an admin close it by editing the status", async () => {
    const f = await fixture();
    const first = await f.inReview();
    f.as(REVIEWER);
    expect((await f.send("PATCH", `/${first.id}`, { patch: { status: "done" } })).status).toBe(200);
    const second = await f.inReview();
    f.as(ADMIN);
    expect((await f.send("PATCH", `/${second.id}`, { patch: { status: "cancelled" } })).status).toBe(200);
  });

  it("keeps tasks without a reviewer editable by every member", async () => {
    const f = await fixture();
    const task = await f.inReview(null);
    f.as(REVIEWER);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(200);
  });

  it("requires an admin to close a task whose reviewer is an employee", async () => {
    const f = await fixture();
    const task = await f.inReview("agent:writer");
    f.as(MEMBER);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(403);
    f.as(ADMIN);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(200);
  });
});

describe("every write path that can set a reviewed task to done", () => {
  it("refuses a non-reviewer from every open status, including skipping review", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(MEMBER);
    for (const status of ["backlog", "todo", "in-progress", "in-review"]) {
      expect((await f.send("PATCH", `/${task.id}`, { patch: { status } })).status).toBe(200);
      const denied = await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } });
      expect(denied.status).toBe(403);
      expect(denied.body.error).toMatch(/reviewer or a workspace admin/);
      expect((await f.send("GET")).body.tasks.find((item) => item.id === task.id)?.status).toBe(status);
    }
  });

  it("refuses naming someone else reviewer and closing in one edit", async () => {
    const f = await fixture();
    f.as(MEMBER);
    const task = (await f.send("POST", "", { title: "Unreviewed" })).body.task;
    expect((await f.send("PATCH", `/${task.id}`, { patch: { reviewerId: humanActorId(REVIEWER), status: "done" } })).status).toBe(403);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { reviewerId: "agent:writer", status: "done" } })).status).toBe(403);
    expect((await f.send("GET")).body.tasks[0]).toMatchObject({ status: "todo" });
    expect((await f.send("GET")).body.tasks[0]?.reviewerId).toBeUndefined();
  });

  it("refuses creating a task that names another reviewer and starts done, and leaves no task behind", async () => {
    const f = await fixture();
    f.as(MEMBER);
    const denied = await f.send("POST", "", { title: "Born done", status: "done", reviewerId: humanActorId(REVIEWER) });
    expect(denied.status).toBe(403);
    expect((await f.send("GET")).body.tasks).toEqual([]);
    expect((await f.send("POST", "", { title: "Born reviewed", status: "in-review", reviewerId: humanActorId(REVIEWER) })).status).toBe(201);
  });

  it("refuses the decision route to a non-reviewer for approve", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(MEMBER);
    expect((await f.send("POST", `/${task.id}/decision`, { decision: "approve" })).status).toBe(403);
  });

  it("keeps the same write paths open to the reviewer, admins and the owner, from any status", async () => {
    const f = await fixture();
    const first = await f.inReview();
    f.as(MEMBER);
    await f.send("PATCH", `/${first.id}`, { patch: { status: "in-progress" } });
    f.as(REVIEWER);
    expect((await f.send("PATCH", `/${first.id}`, { patch: { status: "done" } })).status).toBe(200);
    const second = await f.inReview();
    f.as(MEMBER);
    await f.send("PATCH", `/${second.id}`, { patch: { status: "todo" } });
    f.as(ADMIN);
    expect((await f.send("PATCH", `/${second.id}`, { patch: { status: "done" } })).status).toBe(200);
    f.as(OWNER);
    expect((await f.send("POST", "", { title: "Owner closes", status: "done", reviewerId: humanActorId(REVIEWER) })).status).toBe(201);
  });

  it("refuses assigning yourself and completing in one write but preserves unreviewed completion and no-op saves", async () => {
    const f = await fixture();
    f.as(MEMBER);
    const task = (await f.send("POST", "", { title: "Mine" })).body.task;
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(200);
    const other = (await f.send("POST", "", { title: "Self reviewed" })).body.task;
    const denied = await f.send("PATCH", `/${other.id}`, { patch: { reviewerId: humanActorId(MEMBER), status: "done" } });
    expect(denied.status).toBe(409);
    expect(denied.body.error).toMatch(/assign a reviewer first/i);
    expect((await f.send("POST", "", { title: "Self reviewed", reviewerId: humanActorId(MEMBER), status: "done" })).status).toBe(409);
    expect((await f.send("POST", "", { title: "Self reviewed", reviewerId: humanActorId(MEMBER.toUpperCase()), status: "done" })).status).toBe(409);
    expect((await f.send("GET")).body.tasks.find((item) => item.id === other.id)?.reviewerId).toBeUndefined();
    expect((await f.send("PATCH", `/${other.id}`, { patch: { reviewerId: humanActorId(MEMBER), status: "in-review" } })).status).toBe(200);
    expect((await f.send("POST", `/${other.id}/decision`, { decision: "approve" })).status).toBe(200);
    const reviewed = await f.inReview();
    f.as(REVIEWER);
    await f.send("POST", `/${reviewed.id}/decision`, { decision: "approve" });
    f.as(MEMBER);
    expect((await f.send("PATCH", `/${reviewed.id}`, { patch: { status: "done" } })).status).toBe(200);
  });

  it("tells each viewer whether they are a workspace admin so the UI can hide what the server refuses", async () => {
    const f = await fixture();
    await f.inReview();
    for (const [user, admin] of [[MEMBER, false], [REVIEWER, false], [ADMIN, true], [OWNER, true]] as const) {
      f.as(user);
      const { body } = await f.send("GET");
      expect(body.viewerIsAdmin).toBe(admin);
      expect(body.tasks[0]?.viewerIsAdmin).toBe(admin);
      expect(body.reviewerCandidates.map(({ id }) => id).sort()).toEqual([ADMIN, MEMBER, OWNER, REVIEWER].map(humanActorId).sort());
    }
    f.as(ADMIN);
    expect((await f.send("POST", "", { title: "x" })).body.task.viewerIsAdmin).toBe(true);
  });

  it("clears an assigned human reviewer when an admin explicitly sends null", async () => {
    const f = await fixture();
    const task = await f.inReview();
    f.as(ADMIN);
    const cleared = await f.send("PATCH", `/${task.id}`, { patch: { reviewerId: null } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.task.reviewerId).toBeUndefined();
    f.as(MEMBER);
    expect((await f.send("PATCH", `/${task.id}`, { patch: { status: "done" } })).status).toBe(200);
  });
});
