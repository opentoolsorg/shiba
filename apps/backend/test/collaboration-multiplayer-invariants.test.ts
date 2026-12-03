import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addCollaborationMember,
  COLLAB_TENANT_ID,
  COLLAB_WORKSPACE_ID,
  collaborationEmployeeOrgId,
  createCollaborationRoom,
  ensureCollaborationSchema,
  type CollaborationScope,
} from "../src/collaboration-store.js";
import { collaborationExecutorIdentity } from "../src/collaboration-executor.js";
import { resolveTeamHandoffRunScope } from "../src/collaboration-run-scope.js";
import { routeUnaddressedMessage, setWorkspacePrimaryBot } from "../src/collaboration-router.js";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { EmployeeRuntimeStore, assertMemoryScopeReadable, type SqlRow } from "../src/employee-runtime-store.js";
import type { Env } from "../src/env.js";
import {
  acceptTeamWorkspaceInvitation,
  createTeamWorkspace,
  createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";

const authState = vi.hoisted(() => ({ userId: "owner@example.test" }));
const queuedRuns = vi.hoisted(() => [] as Array<{
  commandId: string;
  task: string;
  executorAgentName?: string;
  customAgentId: string;
  profileVersion: number;
}>);

vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: true, userId: authState.userId }),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => authState.userId),
}));
vi.mock("../src/runs-routes.js", () => ({
  queueCollaborationRun: vi.fn(async (_request: Request, _env: Env, input: {
    commandId: string;
    task: string;
    executorAgentName?: string;
    customAgentId: string;
    profileVersion: number;
  }) => {
    queuedRuns.push({ ...input });
    return Response.json({ approvalId: `approval-${input.commandId}`, task: input.task });
  }),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(async () => ({
    fetch: async () => Response.json({ approvals: [], decided: [] }),
  })),
}));

beforeEach(() => {
  authState.userId = OWNER;
  queuedRuns.length = 0;
});

async function routerRoom() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  await ensureCollaborationSchema(env);
  const scope: CollaborationScope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: OWNER };
  const room = await createCollaborationRoom(env, scope, { roomId: "room_multiplayer_router", title: "Multiplayer", visibility: "shared", createdAt: 1 });
  await addCollaborationMember(env, scope, room.roomId, {
    userId: MEMBER,
    displayName: "Member",
    actorId: `human:${MEMBER}`,
    kind: "human",
    createdAt: 2,
  });
  const orgId = collaborationEmployeeOrgId(scope);
  const bots = [
    { slug: "shiba", name: "Shiba", instructions: "Routes work to the right bot", toolScopes: ["routing"] },
    { slug: "fixer", name: "Fixer", instructions: "Edits repository files", toolScopes: ["repo edits"] },
  ];
  for (const bot of bots) {
    await createCustomAgent(env, orgId, bot.slug, { name: bot.name, instructions: bot.instructions, harness: "opencode", toolScopes: bot.toolScopes });
    expect(await addCollaborationMember(env, scope, room.roomId, {
      userId: OWNER,
      displayName: bot.name,
      actorId: `agent:${bot.slug}`,
      kind: "agent",
      profileVersion: 1,
      createdAt: 2,
    })).toBe(true);
  }
  await setWorkspacePrimaryBot(env, scope, "agent:shiba", 3);
  return { env, sqlite, scope, roomId: room.roomId };
}

async function teamFixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Multiplayer team" });
  const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email: MEMBER, role: "member" });
  await acceptTeamWorkspaceInvitation(env, MEMBER, invitation.token);
  const scope: CollaborationScope = { tenantId: COLLAB_TENANT_ID, workspaceId: workspace.workspaceId, userId: OWNER };
  const send = (path: string, method = "GET", body?: unknown) => handleCollaboration(
    new Request(`https://worker.test/api/collaboration${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "X-Shiba-Workspace": workspace.workspaceId,
        ...(method === "GET" ? {} : { origin: "https://worker.test" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env,
  );
  const created = await send("/rooms", "POST", { title: "Team execution", visibility: "shared" });
  expect(created?.status).toBe(201);
  if (!created) throw new Error("Room creation response missing.");
  const { room } = await created.json() as { room: { roomId: string } };
  expect((await send(`/rooms/${room.roomId}/members`, "POST", { userId: MEMBER }))?.status).toBe(201);
  const employee = await createCustomAgent(env, collaborationEmployeeOrgId(scope), "writer", {
    name: "Team Writer",
    instructions: "Draft a reviewed summary.",
    harness: "opencode",
    defaultRepoUrl: "https://github.com/example/repo",
  });
  expect((await send(`/rooms/${room.roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version }))?.status).toBe(201);
  return { env, sqlite, workspace, scope, send, roomId: room.roomId, employee };
}

function memoryStore() {
  const db = new DatabaseSync(":memory:");
  const exec = (sql: string, ...params: Array<string | number | boolean | null>) => {
    const statement = db.prepare(sql);
    if (statement.columns().length) return statement.all(...params as SQLInputValue[]) as unknown as SqlRow[];
    statement.run(...params as SQLInputValue[]);
    return [];
  };
  const store = new EmployeeRuntimeStore(exec);
  store.init();
  return store;
}

describe("multiplayer invariants", () => {
  it("surfaces a clarification card when two humans route conflicting work to one employee", async () => {
    const f = await routerRoom();
    const first = await routeUnaddressedMessage(f.env, f.scope, {
      roomId: f.roomId,
      messageId: "msg_owner_instruction",
      body: "please fix the readme typo in the repository",
      now: 10,
    });
    expect(first.action).toBe("handoff");
    expect(first.handoffs[0]?.recipientActorId).toBe("agent:fixer");

    const second = await routeUnaddressedMessage(f.env, { ...f.scope, userId: MEMBER }, {
      roomId: f.roomId,
      messageId: "msg_member_conflicting_instruction",
      body: "do not edit the repository or change the readme",
      now: 20,
    });
    expect(second).toMatchObject({ action: "question", handoffs: [], startedRun: false });
    const cards = f.sqlite.prepare("SELECT body FROM collaboration_messages WHERE message_kind='question_card' ORDER BY created_at").all() as Array<{ body: string }>;
    expect(cards.some((card) => card.body.includes("Who should take this?"))).toBe(true);
    const handoffs = f.sqlite.prepare("SELECT sender_user_id,recipient_actor_id FROM collaboration_handoffs ORDER BY created_at").all() as Array<{ sender_user_id: string; recipient_actor_id: string }>;
    expect(handoffs).toEqual([{ sender_user_id: OWNER, recipient_actor_id: "agent:fixer" }]);
  });

  it("keeps approval actor and credential scope separated when two members use one employee", async () => {
    const f = await teamFixture();
    const request = async (handoffId: string, task: string) => f.send(`/rooms/${f.roomId}/handoffs`, "POST", {
      handoffId,
      taskId: "release-summary",
      recipientActorId: `agent:${f.employee.id}`,
      task,
    });

    const ownerResponse = await request("owner-run", "Write the owner's release summary.");
    expect(ownerResponse?.status).toBe(201);
    authState.userId = MEMBER;
    const memberResponse = await request("member-run", "Write the member's release summary.");
    expect(memberResponse?.status).toBe(201);

    expect(queuedRuns).toHaveLength(2);
    const [ownerRun, memberRun] = queuedRuns;
    expect(ownerRun?.commandId).toBe("owner-run");
    expect(memberRun?.commandId).toBe("member-run");
    expect(ownerRun?.executorAgentName).toBeTruthy();
    expect(memberRun?.executorAgentName).toBeTruthy();
    expect(ownerRun?.executorAgentName).not.toBe(memberRun?.executorAgentName);
    const ownerIdentity = collaborationExecutorIdentity({
      tenantId: COLLAB_TENANT_ID,
      workspaceId: f.workspace.workspaceId,
      senderUserId: OWNER,
      executorAgentName: ownerRun?.executorAgentName,
    });
    const memberIdentity = collaborationExecutorIdentity({
      tenantId: COLLAB_TENANT_ID,
      workspaceId: f.workspace.workspaceId,
      senderUserId: MEMBER,
      executorAgentName: memberRun?.executorAgentName,
    });
    expect(ownerIdentity?.ownerId).toBe(OWNER);
    expect(memberIdentity?.ownerId).toBe(MEMBER);

    const handoffRows = f.sqlite.prepare("SELECT handoff_id,sender_user_id,approval_id,executor_agent_name FROM collaboration_handoffs ORDER BY handoff_id").all() as Array<{
      handoff_id: string;
      sender_user_id: string;
      approval_id: string;
      executor_agent_name: string;
    }>;
    expect(handoffRows).toEqual([
      { handoff_id: "member-run", sender_user_id: MEMBER, approval_id: "approval-member-run", executor_agent_name: memberRun?.executorAgentName },
      { handoff_id: "owner-run", sender_user_id: OWNER, approval_id: "approval-owner-run", executor_agent_name: ownerRun?.executorAgentName },
    ]);
    expect(await resolveTeamHandoffRunScope(f.env, {
      handoffId: "owner-run",
      actorId: MEMBER,
      executorAgentName: ownerRun?.executorAgentName ?? "",
      employeeId: f.employee.id,
      employeeVersion: f.employee.version,
      task: ownerRun?.task ?? "",
      expectedWorkspaceId: f.workspace.workspaceId,
    })).toBeNull();
    expect(await resolveTeamHandoffRunScope(f.env, {
      handoffId: "member-run",
      actorId: MEMBER,
      executorAgentName: memberRun?.executorAgentName ?? "",
      employeeId: f.employee.id,
      employeeVersion: f.employee.version,
      task: memberRun?.task ?? "",
      expectedWorkspaceId: f.workspace.workspaceId,
    })).toEqual({ orgId: `team:${f.workspace.workspaceId}`, workspaceId: f.workspace.workspaceId });
  });

  it("carries personal, employee, and team memory scopes and refuses narrower readers", () => {
    const store = memoryStore();
    const personal = store.createMemory({ scope: "personal", conversationId: "owner-conversation", kind: "fact", content: "Owner-only launch note", essential: false });
    const employee = store.createMemory({ scope: "employee", kind: "fact", content: "Employee-wide launch note", essential: false });
    const team = store.createMemory({ scope: "team", kind: "fact", content: "Team-wide launch note", essential: false });
    expect([personal.scope, employee.scope, team.scope]).toEqual(["personal", "employee", "team"]);

    expect(store.listMemories({ conversationId: "owner-conversation", readerScope: "personal" }).map((memory) => memory.id)).toEqual([personal.id]);
    expect(store.listMemories({ conversationId: "owner-conversation", readerScope: "employee" }).map((memory) => memory.id).sort()).toEqual([personal.id, employee.id].sort());
    expect(store.listMemories({ conversationId: "owner-conversation", readerScope: "team" }).map((memory) => memory.id).sort()).toEqual([personal.id, employee.id, team.id].sort());
    expect(store.listMemories({ conversationId: "other-conversation", readerScope: "team" }).map((memory) => memory.id).sort()).toEqual([employee.id, team.id].sort());

    expect(() => assertMemoryScopeReadable(employee, { scope: "personal", conversationId: "owner-conversation" })).toThrow(" narrower memory scope");
    expect(() => assertMemoryScopeReadable(team, { scope: "employee", conversationId: "owner-conversation" })).toThrow(" narrower memory scope");
    expect(() => assertMemoryScopeReadable(personal, { scope: "team", conversationId: "other-conversation" })).toThrow(" narrower memory scope");
    expect(() => assertMemoryScopeReadable(team, { scope: "team", conversationId: "other-conversation" })).not.toThrow();
  });
});
