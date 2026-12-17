import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TokenRecord } from "../src/agent-tokens.js";
import type { Env } from "../src/env.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { dispatchEmployeeToolForPrincipal, handleEmployeeTools } from "../src/employee-tool-routes.js";
import { getEmployeeActionApproval, listEmployeeActionApprovals, replaceEmployeeToolGrants } from "../src/employee-tool-store.js";
import { setEmployeeToolLevel } from "../src/employee-tool-levels.js";
import { createNote, updateNoteMarkdown } from "../src/notes/notes-store.js";
import { archiveTeamWorkTask, commentTeamWorkTask, createTeamWorkTask } from "../src/team-work-tasks-store.js";
import { ORCHESTRATOR_PRINCIPAL } from "../src/codemode-principal.js";
import { createToolRegistry } from "../src/mcp-gateway.js";
import { registerAllMcpTools } from "../src/mcp-tool-registration.js";
import {
  acceptTeamWorkspaceInvitation, changeTeamWorkspaceMember, createTeamWorkspace, createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { assignProjectResource, createProject } from "../src/knowledge/knowledge-projects.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";
const OTHER = "other@example.test";
const NOTES_CAPABILITIES = ["mcp:shiba:notes_list", "mcp:shiba:notes_read", "mcp:shiba:notes_write"];
const TASK_CAPABILITIES = ["mcp:shiba:tasks_list", "mcp:shiba:tasks_create", "mcp:shiba:tasks_update", "mcp:shiba:tasks_comment"];

const state = vi.hoisted(() => ({ userId: "owner@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => state.userId,
}));
const routing = vi.hoisted(() => ({ runs: [] as Request[] }));
vi.mock("agents/routing", () => ({
  getAgentByName: async () => ({ fetch: async (request: Request) => {
    if (new URL(request.url).pathname === "/api/runs" && request.method === "POST") {
      routing.runs.push(request);
      return Response.json({ approvalId: "run-approval" }, { status: 202 });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  } }),
  routeAgentRequest: async () => null,
}));

function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  return {
    async put(key: string, value: Uint8Array) { objects.set(key, typeof value === "string" ? new TextEncoder().encode(value) : value); return { key } as unknown as R2Object; },
    async get(key: string) {
      const bytes = objects.get(key);
      return bytes ? { arrayBuffer: async () => bytes.buffer.slice(0) } as unknown as R2ObjectBody : null;
    },
  };
}

interface FixtureOptions {
  orgId?: string;
  capabilities?: readonly string[];
  actor?: string;
  /** Create a real team workspace owned by OWNER with MEMBER and OTHER invited as members. */
  team?: boolean;
}

async function fixture(options: FixtureOptions = {}) {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database, FILES: memoryBucket(), DASHBOARD_APPROVERS: OWNER, WorkOrchestrator: {} } as unknown as Env;
  let orgId = options.orgId ?? "self-hosted";
  let workspaceId = orgId.startsWith("team:") ? orgId.slice("team:".length) : "self-hosted";
  if (options.team) {
    const workspace = await createTeamWorkspace(env, OWNER, { name: "Product", members: [] } as unknown as { name: string }, 1);
    workspaceId = workspace.workspaceId;
    orgId = `team:${workspaceId}`;
    for (const [index, email] of [MEMBER, OTHER].entries()) {
      const invite = await createTeamWorkspaceInvitation(env, workspaceId, OWNER, { email, role: "member" }, 2 + index);
      await acceptTeamWorkspaceInvitation(env, email, invite.token, 10 + index);
    }
  }
  const capabilities = [...(options.capabilities ?? [...NOTES_CAPABILITIES, ...TASK_CAPABILITIES])];
  const employee = await createCustomAgent(env, orgId, `writer-${Math.random().toString(16).slice(2, 8)}`, {
    name: "Writer", instructions: "Edit notes and tasks", harness: "opencode", toolScopes: capabilities,
  });
  const actor = options.actor ?? MEMBER;
  await replaceEmployeeToolGrants(env, {
    orgId, employeeId: employee.id, employeeVersion: employee.version, actorId: actor, role: "member",
    capabilityIds: capabilities, resourcesByCapability: Object.fromEntries(capabilities.map((id) => [id, ["workspace"]])),
  });
  const principal = (who = actor, scopes: TokenRecord["scopes"] = ["knowledge:read", "knowledge:write", "tasks:read", "tasks:write"]): TokenRecord => ({
    kind: "agent", principal: who, orgId, scopes, created: 1, revoked: false,
  });
  const call = (tool: string, args: Record<string, unknown>, who?: TokenRecord) =>
    dispatchEmployeeToolForPrincipal(env, employee.id, who ?? principal(), tool, args);
  const decide = async (approvalId: string, approved = true) => {
    const previous = state.userId;
    state.userId = OWNER;
    const response = await handleEmployeeTools(new Request(`https://x/api/employee-tools/approvals/${approvalId}`, {
      method: "POST",
      headers: {
        "content-type": "application/json", "CF-Access-Authenticated-User-Email": OWNER,
        ...(orgId.startsWith("team:") ? { "X-Shiba-Workspace": workspaceId } : {}),
      },
      body: JSON.stringify({ employeeId: employee.id, approved }),
    }), env);
    state.userId = previous;
    return response;
  };
  return { env, sqlite, orgId, workspaceId, employee, principal, call, decide };
}

function noteRow(sqlite: ReturnType<typeof customAgentD1>["sqlite"], id: string) {
  return sqlite.prepare("SELECT id, r2_key, sha256, version, title, updated_at FROM notes WHERE id=?").get(id);
}

type ToolBody = { result?: { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ text: string }> }; approvalId?: string; status?: string; error?: string };

describe("employee notes tools", () => {
  beforeEach(() => { state.userId = OWNER; routing.runs.length = 0; });

  it("lists and reads only what the acting member can read, and hides another member's personal note", async () => {
    const f = await fixture({ team: true });
    const shared = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Shared", markdown: "Shared body", createdBy: OWNER });
    const mine = await createNote(f.env, { workspaceId: f.workspaceId, scope: "personal", title: "Mine", markdown: "My body", createdBy: MEMBER });
    const theirs = await createNote(f.env, { workspaceId: f.workspaceId, scope: "personal", title: "Theirs", markdown: "Secret body", createdBy: OTHER });

    const listed = await f.call("notes_list", { scope: "workspace" });
    expect(listed.status).toBe(200);
    const listNotes = ((await listed.json()) as ToolBody).result?.structuredContent?.notes as Array<{ noteId: string }>;
    expect(listNotes.map((note) => note.noteId)).toEqual([shared.id]);

    const personal = await f.call("notes_list", { scope: "personal" });
    const personalNotes = ((await personal.json()) as ToolBody).result?.structuredContent?.notes as Array<{ noteId: string }>;
    expect(personalNotes.map((note) => note.noteId)).toEqual([mine.id]);

    const readMine = (await (await f.call("notes_read", { noteId: mine.id })).json()) as ToolBody;
    expect(readMine.result?.structuredContent?.note).toMatchObject({ markdown: "My body", version: 1 });

    const readTheirs = await f.call("notes_read", { noteId: theirs.id });
    const theirsBody = (await readTheirs.json()) as ToolBody;
    expect(theirsBody.result?.isError).toBe(true);
    expect(JSON.stringify(theirsBody)).not.toContain("Secret body");
  });

  it("writes with the version it read and bumps the version", async () => {
    const f = await fixture();
    const note = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Plan", markdown: "v1", createdBy: MEMBER });

    const pending = await f.call("notes_write", { noteId: note.id, markdown: "v2", expectedVersion: 1 });
    expect(pending.status).toBe(202);
    const { approvalId } = (await pending.json()) as ToolBody;
    expect((await f.decide(String(approvalId)))?.status).toBe(200);

    const written = await f.call("notes_write", { noteId: note.id, markdown: "v2", expectedVersion: 1 });
    expect(written.status).toBe(200);
    const writtenBody = (await written.json()) as ToolBody;
    expect(writtenBody.result?.structuredContent?.note).toMatchObject({ version: 2 });
    expect((f.sqlite.prepare("SELECT version, sha256 FROM notes WHERE id=?").get(note.id) as { version: number }).version).toBe(2);
  });

  it("returns the store's version conflict and leaves the stored note byte-identical", async () => {
    const f = await fixture();
    const note = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Plan", markdown: "v1", createdBy: MEMBER });
    await updateNoteMarkdown(f.env, note.id, { markdown: "v2 by someone else", expectedVersion: 1 });
    // Auto keeps the write out of the ask path so the store's own conflict reaches the caller.
    await setEmployeeToolLevel(f.env, { orgId: f.orgId, employeeId: f.employee.id, capabilityId: "mcp:shiba:notes_write", level: "auto", setBy: OWNER, previousLevel: "ask" });
    const before = noteRow(f.sqlite, note.id);

    const stale = await f.call("notes_write", { noteId: note.id, markdown: "clobber", expectedVersion: 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "note_version_conflict" });
    expect(noteRow(f.sqlite, note.id)).toEqual(before);
  });

  it("keeps the stale-version 409 after an exact-payload approval", async () => {
    const f = await fixture();
    const note = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Plan", markdown: "v1", createdBy: MEMBER });
    const pending = await f.call("notes_write", { noteId: note.id, markdown: "approved body", expectedVersion: 1 });
    expect(pending.status).toBe(202);
    const { approvalId } = (await pending.json()) as ToolBody;
    expect((await f.decide(String(approvalId)))?.status).toBe(200);
    // Another member bumps the version between approval and dispatch.
    await updateNoteMarkdown(f.env, note.id, { markdown: "v2 by someone else", expectedVersion: 1 });
    const before = noteRow(f.sqlite, note.id);

    const stale = await f.call("notes_write", { noteId: note.id, markdown: "approved body", expectedVersion: 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "note_version_conflict" });
    expect(noteRow(f.sqlite, note.id)).toEqual(before);
  });

  it("defaults notes_write to Ask and queues an approval instead of writing", async () => {
    const f = await fixture();
    const note = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Plan", markdown: "v1", createdBy: MEMBER });
    const before = noteRow(f.sqlite, note.id);

    const pending = await f.call("notes_write", { noteId: note.id, markdown: "v2", expectedVersion: 1 });
    expect(pending.status).toBe(202);
    const body = (await pending.json()) as ToolBody;
    expect(body).toMatchObject({ status: "pending_approval", tool: "notes_write" });
    expect(noteRow(f.sqlite, note.id)).toEqual(before);
  });

  it("gives a removed member no workspace note rows on any scope and project combination", async () => {
    const f = await fixture({ team: true });
    const project = await createProject(f.env, f.workspaceId, "Launch", OWNER);
    const shared = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Shared", markdown: "Shared body", createdBy: OWNER });
    const own = await createNote(f.env, { workspaceId: f.workspaceId, scope: "personal", title: "Mine", markdown: "My body", createdBy: MEMBER });
    await assignProjectResource(f.env, { workspaceId: f.workspaceId, resourceKind: "note", resourceId: shared.id, projectId: project.id });
    await assignProjectResource(f.env, { workspaceId: f.workspaceId, resourceKind: "note", resourceId: own.id, projectId: project.id });
    await changeTeamWorkspaceMember(f.env, f.workspaceId, OWNER, MEMBER, { expectedVersion: 1, remove: true });

    // Every combination is refused before any store read: a removed member keeps no
    // note access at all, personal rows included.
    for (const args of [
      { scope: "personal" },
      { scope: "personal", projectId: project.id },
      { scope: "workspace" },
      { scope: "workspace", projectId: project.id },
    ]) {
      const response = await f.call("notes_list", args);
      expect(response.status, JSON.stringify(args)).toBe(403);
      const text = await response.text();
      expect(text).toContain("employee_workspace_membership_required");
      expect(text).not.toContain(own.id);
      expect(text).not.toContain(shared.id);
    }

    for (const noteId of [shared.id, own.id]) {
      const response = await f.call("notes_read", { noteId });
      expect(response.status).toBe(403);
      const text = await response.text();
      expect(text).not.toContain("Shared body");
      expect(text).not.toContain("My body");
    }
  });

  it("refuses a note that belongs to another workspace", async () => {
    const f = await fixture();
    const foreign = await createNote(f.env, { workspaceId: "ws_other_workspace", scope: "workspace", title: "Elsewhere", markdown: "foreign body", createdBy: MEMBER });
    const before = noteRow(f.sqlite, foreign.id);

    const read = (await (await f.call("notes_read", { noteId: foreign.id })).json()) as ToolBody;
    expect(read.result?.isError).toBe(true);
    expect(JSON.stringify(read)).not.toContain("foreign body");

    const write = await f.call("notes_write", { noteId: foreign.id, markdown: "hijack", expectedVersion: 1 });
    const writeBody = (await write.json()) as ToolBody;
    expect(write.status === 202 || writeBody.result?.isError === true).toBe(true);
    expect(noteRow(f.sqlite, foreign.id)).toEqual(before);
  });

  it("refuses a personal note nobody else may write even when asked directly", async () => {
    const f = await fixture();
    const theirs = await createNote(f.env, { workspaceId: f.workspaceId, scope: "personal", title: "Theirs", markdown: "secret", createdBy: OTHER });
    const before = noteRow(f.sqlite, theirs.id);
    const attempt = await f.call("notes_write", { noteId: theirs.id, markdown: "hijack", expectedVersion: 1 });
    const body = (await attempt.json()) as ToolBody;
    expect(attempt.status === 202 || body.result?.isError === true).toBe(true);
    expect(noteRow(f.sqlite, theirs.id)).toEqual(before);
  });
});

describe("employee task tools", () => {
  beforeEach(() => { state.userId = OWNER; routing.runs.length = 0; });

  it("creates, updates and comments at Ask level, changing the task only after approval", async () => {
    const f = await fixture({ team: true, capabilities: TASK_CAPABILITIES });

    const pendingCreate = await f.call("tasks_create", { title: "Draft launch notes", priority: "high" });
    expect(pendingCreate.status).toBe(202);
    const createBody = (await pendingCreate.json()) as ToolBody;
    expect(createBody.status).toBe("pending_approval");
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_work_tasks WHERE workspace_id=?").get(f.workspaceId)).toEqual({ n: 0 });

    expect((await f.decide(String(createBody.approvalId)))?.status).toBe(200);
    const created = await f.call("tasks_create", { title: "Draft launch notes", priority: "high" });
    expect(created.status).toBe(200);
    const task = ((await created.json()) as ToolBody).result?.structuredContent?.task as { taskId: string; title: string; priority: string };
    expect(task).toMatchObject({ title: "Draft launch notes", priority: "high" });

    const pendingUpdate = await f.call("tasks_update", { taskId: task.taskId, patch: { status: "in-progress" } });
    expect(pendingUpdate.status).toBe(202);
    expect((await f.decide(String(((await pendingUpdate.json()) as ToolBody).approvalId)))?.status).toBe(200);
    expect((await f.call("tasks_update", { taskId: task.taskId, patch: { status: "in-progress" } })).status).toBe(200);
    expect(f.sqlite.prepare("SELECT status FROM team_work_tasks WHERE task_id=?").get(task.taskId)).toEqual({ status: "in-progress" });

    const pendingComment = await f.call("tasks_comment", { taskId: task.taskId, text: "Started this." });
    expect(pendingComment.status).toBe(202);
    expect((await f.decide(String(((await pendingComment.json()) as ToolBody).approvalId)))?.status).toBe(200);
    expect((await f.call("tasks_comment", { taskId: task.taskId, text: "Started this." })).status).toBe(200);
    const activity = JSON.parse((f.sqlite.prepare("SELECT activity_json FROM team_work_tasks WHERE task_id=?").get(task.taskId) as { activity_json: string }).activity_json) as Array<{ kind: string; text: string }>;
    expect(activity.at(-1)).toMatchObject({ kind: "comment", text: "Started this." });
    expect(routing.runs).toHaveLength(0);
  });

  it("validates positioned creation before inserting the task", async () => {
    const f = await fixture({ team: true, capabilities: TASK_CAPABILITIES });
    const anchor = await createTeamWorkTask(f.env, f.workspaceId, `human:${MEMBER}`, "Todo anchor");
    const input = { title: "Broken positioned create", status: "backlog", afterId: anchor.taskId };

    const pendingCreate = await f.call("tasks_create", input);
    expect(pendingCreate.status).toBe(202);
    expect((await f.decide(String(((await pendingCreate.json()) as ToolBody).approvalId)))?.status).toBe(200);

    const created = await f.call("tasks_create", input);
    expect(created.status).toBe(200);
    const body = (await created.json()) as ToolBody;
    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toBe("Move neighbour not found in the target column.");
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_work_tasks WHERE workspace_id=?").get(f.workspaceId)).toEqual({ n: 1 });
  });

  it("assigning a task to an employee records the owner and starts nothing", async () => {
    const f = await fixture({ team: true, capabilities: ["mcp:shiba:tasks_update"] });
    const task = await createTeamWorkTask(f.env, f.workspaceId, `human:${MEMBER}`, "Assign me");
    const assignee = await createCustomAgent(f.env, f.orgId, "owner-agent", {
      name: "Owner agent", instructions: "Owns the task", harness: "opencode", toolScopes: [],
    });

    const pending = await f.call("tasks_update", { taskId: task.taskId, patch: { ownerId: `agent:${assignee.id}` } });
    expect(pending.status).toBe(202);
    const { approvalId } = (await pending.json()) as ToolBody;
    expect((await f.decide(String(approvalId)))?.status).toBe(200);

    const assigned = await f.call("tasks_update", { taskId: task.taskId, patch: { ownerId: `agent:${assignee.id}` } });
    expect(assigned.status).toBe(200);
    expect(f.sqlite.prepare("SELECT owner_id FROM team_work_tasks WHERE task_id=?").get(task.taskId)).toEqual({ owner_id: `agent:${assignee.id}` });
    // Assignment records the owner string only: no run, no second approval.
    expect(routing.runs).toHaveLength(0);
    expect(await listEmployeeActionApprovals(f.env, { orgId: f.orgId, status: "approved", limit: 10 })).toHaveLength(1);
    expect(await getEmployeeActionApproval(f.env, { orgId: f.orgId, employeeId: f.employee.id, approvalId: String(approvalId) })).toMatchObject({ action: "tasks_update" });
  });

  it("creates agent proposals with a reason, reviewer and no execution, but never lets the agent approve one", async () => {
    const f = await fixture({ team: true, capabilities: TASK_CAPABILITIES });
    const input = {
      title: "Follow up with waiting customers",
      status: "proposed",
      proposalReason: "Three customers are waiting for a reply.",
      proposalConversationId: "conversation-1",
    };

    const pendingCreate = await f.call("tasks_create", input);
    expect(pendingCreate.status).toBe(202);
    const createBody = (await pendingCreate.json()) as ToolBody;
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_work_tasks WHERE workspace_id=?").get(f.workspaceId)).toEqual({ n: 0 });
    expect((await f.decide(String(createBody.approvalId)))?.status).toBe(200);

    const created = await f.call("tasks_create", input);
    expect(created.status).toBe(200);
    const task = ((await created.json()) as ToolBody).result?.structuredContent?.task as {
      taskId: string; status: string; ownerId: string; reviewerId: string; createdBy: string;
      proposalReason: string; proposalConversationId: string;
    };
    expect(task).toMatchObject({
      status: "proposed",
      ownerId: `agent:${f.employee.id}`,
      reviewerId: `human:${MEMBER}`,
      createdBy: `agent:${f.employee.id}`,
      proposalReason: "Three customers are waiting for a reply.",
      proposalConversationId: "conversation-1",
    });
    expect(routing.runs).toHaveLength(0);

    const approvalAttempt = { taskId: task.taskId, patch: { status: "todo" } };
    const pendingUpdate = await f.call("tasks_update", approvalAttempt);
    expect(pendingUpdate.status).toBe(202);
    expect((await f.decide(String(((await pendingUpdate.json()) as ToolBody).approvalId)))?.status).toBe(200);
    const updated = await f.call("tasks_update", approvalAttempt);
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as ToolBody;
    expect(updatedBody.result?.isError).toBe(true);
    expect(updatedBody.result?.content?.[0]?.text).toBe("Only a person can approve a proposed task.");
    expect(f.sqlite.prepare("SELECT status FROM team_work_tasks WHERE task_id=?").get(task.taskId)).toEqual({ status: "proposed" });
  });

  it("returns archived proposals with dismissal feedback to their proposing agent", async () => {
    const f = await fixture({ team: true, capabilities: ["mcp:shiba:tasks_list"] });
    const actorId = `agent:${f.employee.id}`;
    const proposal = await createTeamWorkTask(f.env, f.workspaceId, actorId, "Follow up with customers", 10, "proposed", { reason: "Customers are waiting." });
    const other = await createTeamWorkTask(f.env, f.workspaceId, "agent:other", "Another proposal", 11, "proposed", { reason: "Not mine." });
    await commentTeamWorkTask(f.env, f.workspaceId, proposal.taskId, `human:${MEMBER}`, "Dismissed: Not this quarter", 12);
    await archiveTeamWorkTask(f.env, f.workspaceId, proposal.taskId, `human:${MEMBER}`, 13);
    await archiveTeamWorkTask(f.env, f.workspaceId, other.taskId, `human:${MEMBER}`, 14);

    const listed = await f.call("tasks_list", {});
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as ToolBody;
    const content = body.result?.structuredContent as {
      tasks: Array<{ taskId: string }>;
      dismissedProposals: Array<{ taskId: string; archived: boolean; activity: Array<{ text: string }> }>;
    };
    expect(content.tasks.some((task) => task.taskId === proposal.taskId)).toBe(false);
    expect(content.dismissedProposals.map((task) => task.taskId)).toEqual([proposal.taskId]);
    expect(content.dismissedProposals[0]?.archived).toBe(true);
    expect(content.dismissedProposals[0]?.activity.map((entry) => entry.text)).toContain("Dismissed: Not this quarter");
  });

  it("refuses a task call from a non-member of the workspace", async () => {
    const f = await fixture({ team: true, actor: MEMBER, capabilities: ["mcp:shiba:tasks_list"] });
    const outsider: TokenRecord = { kind: "agent", principal: "outsider@example.test", orgId: f.orgId, scopes: ["tasks:read"], created: 1, revoked: false };
    await replaceEmployeeToolGrants(f.env, {
      orgId: f.orgId, employeeId: f.employee.id, employeeVersion: f.employee.version, actorId: outsider.principal, role: "member",
      capabilityIds: ["mcp:shiba:tasks_list"], resourcesByCapability: { "mcp:shiba:tasks_list": ["workspace"] },
    });
    const listed = await f.call("tasks_list", {}, outsider);
    expect(listed.status).toBe(403);
    expect(await listed.text()).toContain("employee_workspace_membership_required");
  });

  it("refuses workspace tasks outside a team workspace", async () => {
    const f = await fixture({ capabilities: ["mcp:shiba:tasks_list"] });
    const listed = await f.call("tasks_list", {});
    const body = (await listed.json()) as ToolBody;
    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toContain("team workspace");
  });
});

describe("write tools refuse any caller outside an approved employee dispatch", () => {
  beforeEach(() => { state.userId = OWNER; routing.runs.length = 0; });

  it("keeps the write scopes off the shared orchestrator principal", () => {
    for (const scope of ["knowledge:write", "tasks:read", "tasks:write"]) {
      expect(ORCHESTRATOR_PRINCIPAL.scopes).not.toContain(scope);
    }
  });

  it("refuses a direct registry call from the orchestrator principal and from a bearer token with the scopes", async () => {
    const f = await fixture({ team: true });
    const note = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Plan", markdown: "v1", createdBy: MEMBER });
    const task = await createTeamWorkTask(f.env, f.workspaceId, `human:${MEMBER}`, "Board item");
    const before = noteRow(f.sqlite, note.id);
    const registry = createToolRegistry(f.env);
    registerAllMcpTools(registry, f.env);

    const bearer: TokenRecord = {
      kind: "agent", principal: OWNER, orgId: f.orgId,
      scopes: ["knowledge:read", "knowledge:write", "tasks:read", "tasks:write"], created: 1, revoked: false,
    };
    for (const principal of [ORCHESTRATOR_PRINCIPAL, bearer]) {
      for (const [tool, args] of [
        ["notes_write", { noteId: note.id, markdown: "hijack", expectedVersion: 1 }],
        ["tasks_create", { title: "Hijack" }],
        ["tasks_update", { taskId: task.taskId, patch: { title: "Hijack" } }],
        ["tasks_comment", { taskId: task.taskId, text: "Hijack" }],
      ] as const) {
        const result = await registry.invoke(tool, args, principal);
        expect(result.isError, `${tool} must refuse ${principal.principal}`).toBe(true);
        expect(JSON.stringify(result)).toMatch(/approved employee tool dispatch|missing scope/);
      }
    }
    expect(noteRow(f.sqlite, note.id)).toEqual(before);
    expect(f.sqlite.prepare("SELECT title FROM team_work_tasks WHERE task_id=?").get(task.taskId)).toEqual({ title: "Board item" });
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_work_tasks WHERE workspace_id=?").get(f.workspaceId)).toEqual({ n: 1 });
  });

  it("leaves nothing written when the employee route is called without an approval", async () => {
    const f = await fixture({ team: true });
    const note = await createNote(f.env, { workspaceId: f.workspaceId, scope: "workspace", title: "Plan", markdown: "v1", createdBy: MEMBER });
    const before = noteRow(f.sqlite, note.id);

    const pending = await f.call("notes_write", { noteId: note.id, markdown: "v2", expectedVersion: 1 });
    expect(pending.status).toBe(202);
    const created = await f.call("tasks_create", { title: "Needs approval" });
    expect(created.status).toBe(202);

    expect(noteRow(f.sqlite, note.id)).toEqual(before);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM team_work_tasks WHERE workspace_id=?").get(f.workspaceId)).toEqual({ n: 0 });
  });

  it("gives a removed member nothing for a personal note either", async () => {
    const f = await fixture({ team: true });
    const own = await createNote(f.env, { workspaceId: f.workspaceId, scope: "personal", title: "Mine", markdown: "My body", createdBy: MEMBER });
    await changeTeamWorkspaceMember(f.env, f.workspaceId, OWNER, MEMBER, { expectedVersion: 1, remove: true });
    const before = noteRow(f.sqlite, own.id);

    const read = await f.call("notes_read", { noteId: own.id });
    expect(read.status).toBe(403);
    expect(await read.text()).not.toContain("My body");

    const write = await f.call("notes_write", { noteId: own.id, markdown: "still mine", expectedVersion: 1 });
    expect(write.status).toBe(403);
    expect(noteRow(f.sqlite, own.id)).toEqual(before);
  });
});

describe("notes store still owns version conflicts", () => {
  it("keeps NotesConflictError as the only stale-version signal", async () => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database, FILES: memoryBucket() } as unknown as Env;
    const note = await createNote(env, { workspaceId: "ws_x", scope: "workspace", title: "N", markdown: "a", createdBy: MEMBER });
    await updateNoteMarkdown(env, note.id, { markdown: "b", expectedVersion: 1 });
    await expect(updateNoteMarkdown(env, note.id, { markdown: "c", expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
  });
});
