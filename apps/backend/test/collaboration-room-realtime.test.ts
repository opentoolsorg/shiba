import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceEvents } from "../src/platform/workspace-events-do.js";
import { ConversationRoom } from "../src/conversation-room-do.js";
import { handleCollaborationWithRealtime } from "../src/collaboration-room-routes.js";
import { canReadCollaborationRoom, collaborationRoomName, notifyCollaborationHandoffChange } from "../src/collaboration-room-access.js";
import { addCollaborationMember, createCollaborationRoom, removeCollaborationMember } from "../src/collaboration-store.js";
import { authenticatedRoomViewerId } from "../src/run-room-events.js";
import type { Env } from "../src/env.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";

const auth = vi.hoisted(() => ({ userId: "owner@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: vi.fn(async () => ({ authorized: auth.authorized, userId: auth.userId })),
  isAuthorizedRequest: vi.fn(async () => auth.authorized),
  resolveUserId: vi.fn(async () => auth.userId),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: async (namespace: { get(name: string): unknown }, name: string) => namespace.get(name),
}));

const databases: DatabaseSync[] = [];
beforeEach(() => { auth.userId = "owner@example.test"; auth.authorized = true; });
afterEach(() => { for (const database of databases.splice(0)) database.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const identity = { tenantId: "self-hosted", workspaceId: "default", roomId: "room_111111111111111111111111" };
const scope = { tenantId: identity.tenantId, workspaceId: identity.workspaceId, userId: "owner@example.test" };

class Socket {
  readyState = 1;
  attachment: unknown;
  events: Array<Record<string, unknown>> = [];
  serializeAttachment(value: unknown) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.attachment); }
  send(raw: string) { this.events.push(JSON.parse(raw) as Record<string, unknown>); }
  close = vi.fn((_code: number, _reason: string) => { this.readyState = 3; });
}

async function fixture() {
  const { database, sqlite } = customAgentD1();
  databases.push(sqlite);
  const env = { AGENT_AUDIT: database } as unknown as Env;
  await createCollaborationRoom(env, scope, { roomId: identity.roomId, title: "Shared context", visibility: "shared", createdAt: 1 });
  await addCollaborationMember(env, scope, identity.roomId, { userId: "teammate@example.test", actorId: "human:teammate@example.test", displayName: "Teammate", kind: "human", createdAt: 2 });
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  const sockets: Socket[] = [];
  const ctx = {
    storage: { sql: { exec<T>(sql: string, ...values: SQLInputValue[]) { const rows = db.prepare(sql).all(...values) as T[]; return { toArray: () => rows }; } }, setAlarm: vi.fn(async () => {}), deleteAlarm: vi.fn(async () => {}) },
    getWebSockets: () => sockets.filter((socket) => socket.readyState === 1),
    acceptWebSocket: (socket: Socket) => { sockets.push(socket); },
  } as unknown as DurableObjectState;
  const room = new ConversationRoom(ctx, env);
  const addSocket = async (userId: string, nonce = "22222222-2222-4222-8222-222222222222", roomIdentity = identity) => {
    const socket = new Socket();
    socket.serializeAttachment({ ownerId: `collaboration:${roomIdentity.tenantId}:${roomIdentity.workspaceId}`, actorId: userId, sessionId: roomIdentity.roomId, viewerId: await authenticatedRoomViewerId(userId, nonce), joinedAt: 1, status: "online", lastSeenAt: Date.now(), typing: false, typingAt: 0, connectionId: crypto.randomUUID(), cursor: null, cursorAt: 0, collaboration: roomIdentity });
    sockets.push(socket);
    return socket;
  };
  return { env, room, sockets, addSocket, db, sqlite, ctx };
}

function upgrade(extra: Record<string, string> = {}, origin = "https://worker.test") {
  return new Request(`https://worker.test/api/collaboration/rooms/${identity.roomId}/realtime?viewer=22222222-2222-4222-8222-222222222222`, { headers: { Upgrade: "websocket", Origin: origin, ...extra } });
}

function addAgentMember(sqlite: DatabaseSync, displayName = "Writer") {
  sqlite.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(identity.tenantId, identity.workspaceId, identity.roomId, scope.userId, displayName, "agent:writer", "agent", "agent", "active", JSON.stringify(["room.read", "message.send"]), 1, 2);
}

function addAgentHandoff(sqlite: DatabaseSync, input: { approvalId?: string; runId?: string; executor?: string; createdAt?: number } = {}) {
  sqlite.prepare(
    `INSERT INTO collaboration_handoffs (handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,recipient_user_id,recipient_actor_id,parent_handoff_id,root_handoff_id,depth,ancestor_handoff_ids_json,remaining_budget,granted_capabilities_json,profile_version,status,created_at,cancelled_at,approval_id,run_id,executor_agent_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    "handoff-presence", identity.tenantId, identity.workspaceId, identity.roomId, "task-presence", scope.userId, `human:${scope.userId}`, scope.userId, "agent:writer",
    null, "handoff-presence", 0, "[]", 0, JSON.stringify(["room.read", "message.send"]), 1, "active", input.createdAt ?? 10, null,
    input.approvalId ?? null, input.runId ?? null, input.executor ?? null,
  );
}

function orchestratorEvidence(state: { approvalStatus?: string; runStatus?: string }) {
  return {
    get: (_name: string) => ({
      fetch: async (input: Request | string) => {
        const path = new URL(typeof input === "string" ? input : input.url).pathname;
        if (path === "/api/approvals/approval-presence" && state.approvalStatus) {
          return Response.json({ approval: { approvalId: "approval-presence", status: state.approvalStatus } });
        }
        if (path === "/api/runs/run-presence" && state.runStatus) return Response.json({ run: { runId: "run-presence", status: state.runStatus } });
        return Response.json({}, { status: 404 });
      },
    }),
  };
}

describe("authenticated shared-room realtime", () => {
  it("shares normalized cursors across authenticated members using only server-owned identity", async () => {
    const { room, addSocket, db } = await fixture();
    const owner = await addSocket(scope.userId), teammate = await addSocket("teammate@example.test");
    await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .25, y: .75 }, actorId: scope.userId, viewerId: "forged-owner" }));
    const viewers = owner.events.at(-1)?.viewers as Array<{ viewerId: string; label: string; cursor: unknown }>;
    expect(viewers).toContainEqual(expect.objectContaining({ viewerId: (teammate.deserializeAttachment() as { viewerId: string }).viewerId, label: "teammate@example.test", cursor: { x: .25, y: .75 } }));
    expect(viewers.find((viewer) => viewer.label === scope.userId)?.cursor).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS count FROM room_messages").get()?.count).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS count FROM room_run_events").get()?.count).toBe(0);
  });
  it("keeps agent presence absent when SHIBA_AGENT_PRESENCE_V2 is off", async () => {
    const { room, sqlite, addSocket } = await fixture();
    addAgentMember(sqlite);
    sqlite.prepare("INSERT INTO collaboration_reply_claims (tenant_id,workspace_id,room_id,trigger_message_id,slot,actor_id,claimed_at) VALUES (?,?,?,?,?,?,?)")
      .run(identity.tenantId, identity.workspaceId, identity.roomId, "message-1", "agent:writer", "agent:writer", Date.now());
    const owner = await addSocket(scope.userId);
    await room.notifyCollaborationChange(identity);
    const presence = owner.events.filter((event) => event.type === "collaboration:presence").at(-1);
    expect((presence?.viewers as Array<{ actorKind?: string }>).every((viewer) => viewer.actorKind !== "agent")).toBe(true);
  });

  it("uses a fresh reply claim as waiting evidence before its handoff is visible", async () => {
    const { env, room, sqlite, addSocket } = await fixture();
    env.SHIBA_AGENT_PRESENCE_V2 = "1";
    addAgentMember(sqlite);
    const owner = await addSocket(scope.userId);
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    sqlite.prepare("INSERT INTO collaboration_reply_claims (tenant_id,workspace_id,room_id,trigger_message_id,slot,actor_id,claimed_at) VALUES (?,?,?,?,?,?,?)")
      .run(identity.tenantId, identity.workspaceId, identity.roomId, "message-claim", "agent:writer", "agent:writer", now);
    await room.notifyCollaborationChange(identity);
    const agentStatus = () => (owner.events.filter((event) => event.type === "collaboration:presence").at(-1)?.viewers as Array<Record<string, unknown>>)
      .find((viewer) => viewer.actorKind === "agent")?.status;
    expect(agentStatus()).toBe("waiting-on-approval");
    now += 60_001;
    await room.alarm();
    expect(agentStatus()).toBe("idle");
  });

  it("derives waiting-on-approval and working agent presence server-side when flagged on", async () => {
    const { env, room, sqlite, addSocket } = await fixture();
    env.SHIBA_AGENT_PRESENCE_V2 = "1";
    addAgentMember(sqlite);
    addAgentHandoff(sqlite, { approvalId: "approval-presence", runId: "run-presence", executor: "executor-presence" });
    const state = { approvalStatus: "pending", runStatus: undefined as string | undefined };
    env.WorkOrchestrator = orchestratorEvidence(state) as unknown as Env["WorkOrchestrator"];
    const owner = await addSocket(scope.userId);
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await room.notifyCollaborationChange(identity);
    let agent = (owner.events.filter((event) => event.type === "collaboration:presence").at(-1)?.viewers as Array<Record<string, unknown>>).find((viewer) => viewer.actorKind === "agent");
    expect(agent).toMatchObject({ label: "Writer", status: "waiting-on-approval", typing: false, cursor: null });
    expect(String(agent?.viewerId)).toMatch(/^[0-9a-f-]{36}$/i);

    state.approvalStatus = "approved";
    state.runStatus = "running";
    now += 60_001;
    await room.notifyCollaborationChange(identity);
    agent = (owner.events.filter((event) => event.type === "collaboration:presence").at(-1)?.viewers as Array<Record<string, unknown>>).find((viewer) => viewer.actorKind === "agent");
    expect(agent).toMatchObject({ label: "Writer", status: "working" });
  });

  it("flips a killed mid-run agent to idle within the 60 second presence TTL", async () => {
    const { env, room, sqlite, addSocket } = await fixture();
    env.SHIBA_AGENT_PRESENCE_V2 = "1";
    addAgentMember(sqlite);
    addAgentHandoff(sqlite, { approvalId: "approval-presence", runId: "run-presence", executor: "executor-presence" });
    const state = { approvalStatus: "approved", runStatus: "running" };
    env.WorkOrchestrator = orchestratorEvidence(state) as unknown as Env["WorkOrchestrator"];
    const owner = await addSocket(scope.userId);
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await room.notifyCollaborationChange(identity);
    const agentStatus = () => (owner.events.filter((event) => event.type === "collaboration:presence").at(-1)?.viewers as Array<Record<string, unknown>>)
      .find((viewer) => viewer.actorKind === "agent")?.status;
    expect(agentStatus()).toBe("working");

    state.runStatus = "cancelled";
    now += 30_000;
    await room.notifyCollaborationChange(identity);
    expect(agentStatus()).toBe("working");
    now += 30_001;
    await room.alarm();
    expect(agentStatus()).toBe("idle");
  });

  it("tracks away/online status and drops viewers that stop heartbeating", async () => {
    const { room, addSocket } = await fixture(); const owner = await addSocket(scope.userId), teammate = await addSocket("teammate@example.test");
    let now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now);
    const send = (socket: Socket, frame: unknown) => room.webSocketMessage(socket as unknown as WebSocket, typeof frame === "string" ? frame : JSON.stringify(frame));
    const seen = () => owner.events.at(-1)?.viewers as Array<{ label: string; status: string; lastSeenAt: number }>;
    await send(teammate, { type: "client_presence", status: "away" });
    expect(seen().find((viewer) => viewer.label === "teammate@example.test")?.status).toBe("away");
    await send(owner, { type: "client_presence", status: "bogus" });
    expect(owner.events.at(-1)?.type).toBe("error");
    now += 40_000; await send(owner, "ping");
    now += 40_000; await room.alarm();
    expect(seen().map((viewer) => viewer.label)).toEqual([scope.userId]);
    await send(teammate, "ping");
    now += 1; await send(teammate, { type: "client_presence", status: "online" });
    expect(seen().find((viewer) => viewer.label === "teammate@example.test")).toMatchObject({ status: "online", lastSeenAt: now });
  });
  it("keeps the stale peer expiry deadline under active heartbeats and publishes an unchanged-status return", async () => {
    const { room, addSocket, ctx } = await fixture();
    let now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now);
    const owner = await addSocket(scope.userId), teammate = await addSocket("teammate@example.test");
    const startedAt = now;
    const heartbeat = () => room.webSocketMessage(owner as unknown as WebSocket, "ping");
    await heartbeat();
    for (let elapsed = 10_000; elapsed < 60_000; elapsed += 10_000) {
      now = startedAt + elapsed; await heartbeat();
    }
    expect(ctx.storage.setAlarm).toHaveBeenLastCalledWith(startedAt + 60_000);
    now = startedAt + 60_000; await room.alarm();
    expect(JSON.stringify(owner.events.at(-1))).not.toContain("teammate@example.test");
    owner.events = [];
    await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", status: "online" }));
    expect(owner.events).toHaveLength(1);
    expect(owner.events[0]?.viewers).toEqual(expect.arrayContaining([expect.objectContaining({ label: "teammate@example.test", status: "online" })]));
  });
  it("throttles repeated typing frames but always publishes a stop", async () => {
    const { room, addSocket } = await fixture(); const owner = await addSocket(scope.userId), teammate = await addSocket("teammate@example.test");
    let now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now);
    const typing = (value: boolean) => room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", typing: value }));
    await typing(true); await typing(true); await typing(true);
    expect(owner.events).toHaveLength(1);
    now += 1_000; await typing(true); expect(owner.events).toHaveLength(2);
    await typing(false); expect(owner.events).toHaveLength(3);
    expect((owner.events.at(-1)?.viewers as Array<{ typing: boolean }>).some((viewer) => viewer.typing)).toBe(false);
  });
  it("rejects malformed/out-of-bounds cursor frames and an unattached sender", async () => {
    const { room, addSocket } = await fixture(); const owner = await addSocket(scope.userId), teammate = await addSocket("teammate@example.test");
    for (const cursor of [{ x: -1, y: .5 }, { x: .5, y: 2 }, { x: null, y: .5 }, { x: .5 }, { x: .5, y: .5, command: "execute" }, "position"]) {
      await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor }));
    }
    expect(teammate.events.every((event) => event.type === "error")).toBe(true); expect(owner.events).toEqual([]);
    const anonymous = new Socket(); await room.webSocketMessage(anonymous as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .5, y: .5 } }));
    expect(anonymous.close).toHaveBeenCalledWith(1008, "Room identity is unavailable.");
  });
  it("bounds movement publication and clears cursors on leave, expiry and offline", async () => {
    const { room, addSocket } = await fixture(); const owner = await addSocket(scope.userId), teammate = await addSocket("teammate@example.test");
    let now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now);
    for (let index = 0; index < 30; index++) await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .25, y: .75 } }));
    for (let index = 0; index < 30; index++) await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", typing: index % 2 === 0, cursor: { x: .5, y: .5 } }));
    expect(owner.events).toHaveLength(1);
    now += 100; await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .5, y: .5 } })); expect(owner.events).toHaveLength(2);
    await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: null }));
    expect((owner.events.at(-1)?.viewers as Array<{ cursor: unknown }>).every((viewer) => viewer.cursor === null)).toBe(true);
    now += 100; await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .4, y: .6 } }));
    now += 15_001; await room.alarm(); expect((owner.events.at(-1)?.viewers as Array<{ cursor: unknown }>).every((viewer) => viewer.cursor === null)).toBe(true);
    teammate.readyState = 3; await room.webSocketClose(); expect(JSON.stringify(owner.events.at(-1))).not.toContain("teammate@example.test");
  });
  it("rechecks room membership on cursor send and delivery after revocation", async () => {
    const { room, env, addSocket } = await fixture(); const owner = await addSocket(scope.userId), teammate = await addSocket("teammate@example.test");
    await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .1, y: .2 } }));
    owner.events = []; teammate.events = [];
    await removeCollaborationMember(env, scope, identity.roomId, "human:teammate@example.test", Date.now());
    await room.webSocketMessage(owner as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .3, y: .4 } }));
    expect(teammate.close).toHaveBeenCalledWith(1008, "Room access ended."); expect(teammate.events).toEqual([]);
    expect(JSON.stringify(owner.events)).not.toContain("teammate@example.test"); owner.events = [];
    await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .6, y: .7 } })); expect(owner.events).toEqual([]);
  });
  it("removes cursor delivery when workspace membership ends even if the room grant remains", async () => {
    const { room, env, addSocket, sqlite } = await fixture();
    const workspace = await createTeamWorkspace(env, scope.userId, { name: "Cursor team" });
    const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, scope.userId, { email: "teammate@example.test", role: "member" });
    await acceptTeamWorkspaceInvitation(env, "teammate@example.test", invite.token);
    const teamScope = { ...scope, workspaceId: workspace.workspaceId }, teamIdentity = { ...identity, workspaceId: workspace.workspaceId, roomId: `room_${"b".repeat(24)}` };
    await createCollaborationRoom(env, teamScope, { roomId: teamIdentity.roomId, title: "Cursor team", visibility: "shared", createdAt: 1 });
    await addCollaborationMember(env, teamScope, teamIdentity.roomId, { userId: "teammate@example.test", actorId: "human:teammate@example.test", displayName: "Teammate", kind: "human", createdAt: 2 });
    const owner = await addSocket(scope.userId, crypto.randomUUID(), teamIdentity), teammate = await addSocket("teammate@example.test", crypto.randomUUID(), teamIdentity);
    await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .2, y: .3 } }));
    owner.events = []; teammate.events = [];
    sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(workspace.workspaceId, "teammate@example.test");
    await room.webSocketMessage(owner as unknown as WebSocket, JSON.stringify({ type: "client_presence", cursor: { x: .7, y: .8 } }));
    expect(teammate.close).toHaveBeenCalledWith(1008, "Room access ended."); expect(teammate.events).toEqual([]); expect(JSON.stringify(owner.events)).not.toContain("teammate@example.test");
  });
  it("routes a team room using only the verified workspace selector and current member grant", async () => {
    const { env, sqlite } = await fixture();
    const workspace = await createTeamWorkspace(env, scope.userId, { name: "Product" });
    const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, scope.userId, { email: "teammate@example.test", role: "member" });
    await acceptTeamWorkspaceInvitation(env, "teammate@example.test", invite.token);
    const teamScope = { ...scope, workspaceId: workspace.workspaceId };
    const teamIdentity = { tenantId: scope.tenantId, workspaceId: workspace.workspaceId, roomId: `room_${"a".repeat(24)}` };
    await createCollaborationRoom(env, teamScope, { roomId: teamIdentity.roomId, title: "Team room", visibility: "shared", createdAt: 1 });
    await addCollaborationMember(env, teamScope, teamIdentity.roomId, { userId: "teammate@example.test", actorId: "human:teammate@example.test", displayName: "Teammate", kind: "human", createdAt: 2 });
    const requests: Request[] = [];
    const getByName = vi.fn((_name: string) => ({ fetch: async (request: Request) => { requests.push(request); return new Response(null); } }));
    env.ConversationRoom = { getByName } as unknown as Env["ConversationRoom"];
    const teamUpgrade = (query: string, headers: Record<string, string> = {}) => new Request(`https://worker.test/api/collaboration/rooms/${teamIdentity.roomId}/realtime?viewer=${crypto.randomUUID()}${query}`, {
      headers: { Upgrade: "websocket", Origin: "https://worker.test", ...headers },
    });
    expect((await handleCollaborationWithRealtime(teamUpgrade(""), env))?.status).toBe(404);
    for (const user of [scope.userId, "teammate@example.test"]) {
      auth.userId = user;
      expect((await handleCollaborationWithRealtime(teamUpgrade(`&workspaceId=${workspace.workspaceId}`), env))?.status).toBe(200);
    }
    expect(getByName.mock.calls.every(([name]) => name === collaborationRoomName(teamIdentity))).toBe(true);
    expect(requests.every((request) => request.headers.get("x-shiba-room-workspace") === workspace.workspaceId)).toBe(true);
    expect(requests[0]!.headers.get("x-shiba-room-viewer")).not.toBe(requests[1]!.headers.get("x-shiba-room-viewer"));
    expect((await handleCollaborationWithRealtime(teamUpgrade(`&workspaceId=${workspace.workspaceId}`, { "X-Shiba-Workspace": "default" }), env))?.status).toBe(404);
    expect((await handleCollaborationWithRealtime(teamUpgrade(`&workspaceId=${workspace.workspaceId}&workspaceId=${workspace.workspaceId}`), env))?.status).toBe(404);
    sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(workspace.workspaceId, auth.userId);
    expect((await handleCollaborationWithRealtime(teamUpgrade(`&workspaceId=${workspace.workspaceId}`), env))?.status).toBe(404);
    expect(requests).toHaveLength(2);
  });

  it("accepts the actual room identifier minted by the HTTP creation route", async () => {
    const { env } = await fixture();
    const created = await handleCollaborationWithRealtime(new Request("https://worker.test/api/collaboration/rooms", { method: "POST", headers: { Origin: "https://worker.test", "Content-Type": "application/json" }, body: JSON.stringify({ title: "Created through the real API" }) }), env);
    expect(created?.status).toBe(201);
    const body = await created!.json() as { room: { roomId: string } };
    expect(body.room.roomId).toMatch(/^room_[a-f0-9]{24}$/);
    const fetch = vi.fn(async () => new Response(null));
    env.ConversationRoom = { getByName: () => ({ fetch }) } as unknown as Env["ConversationRoom"];
    const request = new Request(`https://worker.test/api/collaboration/rooms/${body.room.roomId}/realtime?viewer=${crypto.randomUUID()}`, { headers: { Upgrade: "websocket", Origin: "https://worker.test" } });
    expect((await handleCollaborationWithRealtime(request, env))?.status).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("routes independent authenticated members to one room with server-attributed distinct identities", async () => {
    const { env } = await fixture();
    const requests: Request[] = [];
    const names: string[] = [];
    env.ConversationRoom = { getByName: (name: string) => { names.push(name); return { fetch: async (request: Request) => { requests.push(request); return new Response(null); } }; } } as unknown as Env["ConversationRoom"];
    for (const userId of ["owner@example.test", "teammate@example.test"]) {
      auth.userId = userId;
      expect((await handleCollaborationWithRealtime(upgrade({ "x-shiba-room-actor": "attacker", "x-shiba-room-owner": "attacker", "x-shiba-room-run": "run-secret" }), env))?.status).toBe(200);
    }
    expect(names).toEqual([collaborationRoomName(identity), collaborationRoomName(identity)]);
    expect(requests.map((request) => request.headers.get("x-shiba-room-actor"))).toEqual(["owner@example.test", "teammate@example.test"]);
    expect(requests[0]!.headers.get("x-shiba-room-viewer")).not.toBe(requests[1]!.headers.get("x-shiba-room-viewer"));
    expect(requests.every((request) => request.headers.get("x-shiba-room-run") === null && new URL(request.url).pathname === "/internal/collaboration-room")).toBe(true);
  });

  it("rejects unauthenticated, outsider, wrong-origin and removed-member upgrades", async () => {
    const { env } = await fixture();
    auth.authorized = false;
    expect((await handleCollaborationWithRealtime(upgrade(), env))?.status).toBe(401);
    auth.authorized = true;
    expect((await handleCollaborationWithRealtime(upgrade({}, "https://attacker.test"), env))?.status).toBe(403);
    auth.userId = "outsider@example.test";
    expect((await handleCollaborationWithRealtime(upgrade(), env))?.status).toBe(404);
    auth.userId = "teammate@example.test";
    await removeCollaborationMember(env, scope, identity.roomId, `human:${auth.userId}`, 3);
    expect((await handleCollaborationWithRealtime(upgrade(), env))?.status).toBe(404);
    expect(await canReadCollaborationRoom(env, { ...identity, tenantId: "other" }, "owner@example.test")).toBe(false);
  });

  it("rechecks the grant inside the DO before accepting an upgrade", async () => {
    const { room, env } = await fixture();
    await removeCollaborationMember(env, scope, identity.roomId, "human:teammate@example.test", 3);
    const response = await room.fetch(new Request("https://internal/internal/collaboration-room", { headers: { Upgrade: "websocket", "x-shiba-room-tenant": identity.tenantId, "x-shiba-room-workspace": identity.workspaceId, "x-shiba-room-session": identity.roomId, "x-shiba-room-actor": "teammate@example.test", "x-shiba-room-viewer": crypto.randomUUID() } }));
    expect(response.status).toBe(404);
  });

  it("enforces the live connection bound when another upgrade arrives during authorization", async () => {
    const { room, ctx, sockets, addSocket } = await fixture();
    for (let index = 0; index < 64; index++) await addSocket(scope.userId, crypto.randomUUID());
    // The asynchronous authorization scan starts at 63. A concurrent upgrade
    // completes before that scan resumes, so only a fresh synchronous count is safe.
    ctx.getWebSockets = vi.fn().mockReturnValueOnce(sockets.slice(0, 63)).mockReturnValue(sockets as unknown as WebSocket[]);
    const response = await room.fetch(new Request("https://internal/internal/collaboration-room", { headers: { Upgrade: "websocket", "x-shiba-room-tenant": identity.tenantId, "x-shiba-room-workspace": identity.workspaceId, "x-shiba-room-session": identity.roomId, "x-shiba-room-actor": scope.userId, "x-shiba-room-viewer": crypto.randomUUID() } }));
    expect(response.status).toBe(429);
    expect(sockets).toHaveLength(64);
  });

  it("shows people to each other when they open the room at the same moment", async () => {
    const { room, sockets } = await fixture();
    vi.stubGlobal("WebSocketPair", class { 0 = new Socket(); 1 = new Socket(); });
    const people = [scope.userId, "teammate@example.test"];
    await Promise.all(people.map(async (actor) => {
      try {
        await room.fetch(new Request("https://internal/internal/collaboration-room", { headers: { Upgrade: "websocket", "x-shiba-room-tenant": identity.tenantId, "x-shiba-room-workspace": identity.workspaceId, "x-shiba-room-session": identity.roomId, "x-shiba-room-actor": actor, "x-shiba-room-viewer": crypto.randomUUID() } }));
      } catch (error) {
        // Node's Response rejects the 101 status that Workers use for an upgrade.
        if (!(error instanceof RangeError)) throw error;
      }
    }));
    expect(sockets).toHaveLength(2);
    for (const socket of sockets) {
      const latest = socket.events.filter((event) => event.type === "collaboration:presence").at(-1);
      expect((latest?.viewers as Array<{ label: string }>).map((viewer) => viewer.label).sort()).toEqual([...people].sort());
    }
  });

  it("shares authenticated presence and rejects message, execution, approval and server-frame forgery", async () => {
    const { room, addSocket, db } = await fixture();
    const owner = await addSocket("owner@example.test");
    const teammate = await addSocket("teammate@example.test");
    await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type: "client_presence", typing: true, actorId: "owner@example.test", viewerId: owner.deserializeAttachment() }));
    const presence = owner.events.find((event) => event.type === "collaboration:presence");
    expect(presence?.viewers).toEqual(expect.arrayContaining([expect.objectContaining({ label: "owner@example.test", typing: false }), expect.objectContaining({ label: "teammate@example.test", typing: true })]));
    owner.events = []; teammate.events = [];
    for (const type of ["message", "prompt_input", "stream:start", "run:event", "approval:decide", "collaboration:refresh", "subscribe"]) {
      await room.webSocketMessage(teammate as unknown as WebSocket, JSON.stringify({ type, messageId: "forged", text: "secret", runId: "guessed", after: 0 }));
    }
    expect(teammate.events.every((event) => event.type === "error")).toBe(true);
    expect(owner.events).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS count FROM room_messages").get()?.count).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS count FROM room_run_events").get()?.count).toBe(0);
  });

  it("closes a removed idle member before the next broadcast and on the periodic alarm after restart", async () => {
    const { room, env, ctx, addSocket } = await fixture();
    const owner = await addSocket("owner@example.test");
    const teammate = await addSocket("teammate@example.test");
    await room.notifyCollaborationChange(identity);
    expect(ctx.storage.setAlarm).toHaveBeenCalled();
    owner.events = []; teammate.events = [];
    await removeCollaborationMember(env, scope, identity.roomId, "human:teammate@example.test", 3);
    const restarted = new ConversationRoom(ctx, env);
    await restarted.alarm();
    expect(teammate.close).toHaveBeenCalledWith(1008, "Room access ended.");
    expect(teammate.events).toEqual([]);
    await restarted.notifyCollaborationChange(identity);
    expect(owner.events).toContainEqual({ type: "collaboration:refresh", roomId: identity.roomId });
    expect(JSON.stringify(owner.events)).not.toContain("teammate@example.test");
    expect(teammate.events).toEqual([]);
  });

  it("closes every socket if retained Slack context loses its authorized audience", async () => {
    const { env, room, addSocket, sqlite } = await fixture();
    env.SLACK_CANVAS_OWNERS = JSON.stringify([{ teamId: "T1", channelId: "C1", ownerId: scope.userId, viewerIds: ["teammate@example.test"] }]);
    sqlite.prepare("INSERT INTO collaboration_slack_room_links (link_id,tenant_id,workspace_id,room_id,owner_user_id,team_id,channel_id,thread_ts,status,created_at,revoked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run("link-1", identity.tenantId, identity.workspaceId, identity.roomId, scope.userId, "T1", "C1", "1.1", "revoked", 1, 2);
    const owner = await addSocket(scope.userId);
    const teammate = await addSocket("teammate@example.test");
    await room.notifyCollaborationChange(identity);
    expect(owner.events.some((event) => event.type === "collaboration:refresh")).toBe(true);
    owner.events = []; teammate.events = [];
    env.SLACK_CANVAS_OWNERS = "[]";
    await room.alarm();
    expect(owner.close).toHaveBeenCalledWith(1008, "Room access ended.");
    expect(teammate.close).toHaveBeenCalledWith(1008, "Room access ended.");
    expect(owner.events).toEqual([]);
    expect(teammate.events).toEqual([]);
  });

  it("notifies only after an accepted durable HTTP message, with no message body on the socket", async () => {
    const { env, room, addSocket, sqlite } = await fixture();
    const owner = await addSocket("owner@example.test");
    const teammate = await addSocket("teammate@example.test");
    const notify = vi.fn(async () => {
      expect(sqlite.prepare("SELECT body FROM collaboration_messages").get()?.body).toBe("Durable shared note");
      await room.notifyCollaborationChange(identity);
    });
    env.ConversationRoom = { getByName: () => ({ notifyCollaborationChange: notify }) } as unknown as Env["ConversationRoom"];
    const published: Array<Record<string, unknown>> = [];
    env.WorkspaceEvents = { getByName: () => ({ fetch: async (request: Request) => {
      published.push(await request.json() as Record<string, unknown>);
      return Response.json({ ok: true });
    } }) } as unknown as Env["WorkspaceEvents"];
    const response = await handleCollaborationWithRealtime(new Request(`https://worker.test/api/collaboration/rooms/${identity.roomId}/messages`, { method: "POST", headers: { Origin: "https://worker.test", "Content-Type": "application/json" }, body: JSON.stringify({ body: "Durable shared note" }) }), env);
    expect(response?.status).toBe(201);
    expect(notify).toHaveBeenCalledOnce();
    expect(published).toEqual([expect.objectContaining({
      kind: "message.created",
      entityId: identity.roomId,
      payload: { message: expect.objectContaining({ body: "Durable shared note", senderKind: "human" }) },
      audience: { roomId: identity.roomId },
    })]);
    for (const socket of [owner, teammate]) {
      expect(socket.events).toContainEqual({ type: "collaboration:refresh", roomId: identity.roomId });
      expect(JSON.stringify(socket.events)).not.toContain("Durable shared note");
    }
    const denied = await handleCollaborationWithRealtime(new Request(`https://worker.test/api/collaboration/rooms/${identity.roomId}/messages`, { method: "POST", headers: { Origin: "https://attacker.test", "Content-Type": "application/json" }, body: JSON.stringify({ body: "Denied" }) }), env);
    expect(denied?.status).toBe(403);
    expect(notify).toHaveBeenCalledOnce();
    expect(published).toHaveLength(1);
  });

  it("fans committed room and message writes through the DO to two clients without leaking to outsiders", async () => {
    const { env } = await fixture();
    const clients = [new Socket(), new Socket(), new Socket()];
    clients.forEach((socket, index) => socket.serializeAttachment({ userId: index === 2 ? "outsider@example.test" : scope.userId }));
    const hub = new WorkspaceEvents({ getWebSockets: () => clients } as unknown as DurableObjectState, env);
    env.WorkspaceEvents = { getByName: () => ({ fetch: (request: Request) => hub.fetch(request) }) } as unknown as Env["WorkspaceEvents"];
    const headers = { Origin: "https://worker.test", "Content-Type": "application/json" };
    const start = performance.now();
    const response = await handleCollaborationWithRealtime(new Request("https://worker.test/api/collaboration/rooms", {
      method: "POST", headers, body: JSON.stringify({ title: "Instant room", visibility: "private" }),
    }), env);
    const { room } = await response!.json() as { room: { roomId: string } };
    for (const client of clients.slice(0, 2)) expect(client.events[0]).toMatchObject({ kind: "room.updated", entityId: room.roomId });
    expect(performance.now() - start).toBeLessThan(1000);
    const sentAt = performance.now();
    const posted = await handleCollaborationWithRealtime(new Request(`https://worker.test/api/collaboration/rooms/${room.roomId}/messages`, {
      method: "POST", headers, body: JSON.stringify({ body: "Instant message" }),
    }), env);
    expect(posted?.status).toBe(201);
    for (const client of clients.slice(0, 2)) expect(client.events[1]).toMatchObject({ kind: "message.created", payload: { message: { body: "Instant message" } } });
    expect(performance.now() - sentAt).toBeLessThan(1000);
    expect(clients[2]!.events).toEqual([]);
  });

  it("tells the room when a reaction or a pin changes, and stays quiet when the change is refused", async () => {
    const { env, room, addSocket } = await fixture();
    const teammate = await addSocket("teammate@example.test");
    env.ConversationRoom = { getByName: () => room } as unknown as Env["ConversationRoom"];
    const published: Array<Record<string, unknown>> = [];
    env.WorkspaceEvents = { getByName: () => ({ fetch: async (request: Request) => {
      published.push(await request.json() as Record<string, unknown>);
      return Response.json({ ok: true });
    } }) } as unknown as Env["WorkspaceEvents"];
    const send = async (path: string, method: string, body: unknown) => (await handleCollaborationWithRealtime(new Request(`https://worker.test/api/collaboration${path}`, {
      method, headers: { Origin: "https://worker.test", "Content-Type": "application/json" }, body: JSON.stringify(body),
    }), env))!;
    const posted = await (await send(`/rooms/${identity.roomId}/messages`, "POST", { body: "Ship it?" })).json() as { message: { messageId: string } };
    const target = { roomId: identity.roomId, messageId: posted.message.messageId };
    for (const [path, method, body, status] of [
      ["/reactions", "POST", { ...target, emoji: "👍" }, 201],
      ["/reactions", "DELETE", { ...target, emoji: "👍" }, 200],
      ["/pins", "POST", target, 201],
      ["/pins", "DELETE", target, 200],
    ] as const) {
      published.length = 0; teammate.events = [];
      expect((await send(path, method, body)).status).toBe(status);
      expect(teammate.events).toContainEqual({ type: "collaboration:refresh", roomId: identity.roomId });
      expect(published).toEqual([expect.objectContaining({ kind: "collaboration.change", entityId: identity.roomId, audience: { roomId: identity.roomId } })]);
    }
    published.length = 0; teammate.events = [];
    expect((await send("/reactions", "POST", { ...target, messageId: "msg_unknown", emoji: "👍" })).status).toBe(404);
    expect(teammate.events).toEqual([]);
    expect(published).toEqual([]);
  });

  it("publishes a room-list patch after create without requiring the room socket binding", async () => {
    const { env } = await fixture();
    const published: Array<Record<string, unknown>> = [];
    env.WorkspaceEvents = { getByName: () => ({ fetch: async (request: Request) => {
      published.push(await request.json() as Record<string, unknown>);
      return Response.json({ ok: true });
    } }) } as unknown as Env["WorkspaceEvents"];
    const response = await handleCollaborationWithRealtime(new Request("https://worker.test/api/collaboration/rooms", {
      method: "POST", headers: { Origin: "https://worker.test", "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Instant room", visibility: "private" }),
    }), env);
    expect(response?.status).toBe(201);
    const { room } = await response!.json() as { room: { roomId: string } };
    expect(published).toEqual([expect.objectContaining({ kind: "room.updated", entityId: room.roomId,
      audience: { roomId: room.roomId }, payload: { room: {
        roomId: room.roomId, title: "Instant room", visibility: "private", kind: "room",
      } },
    })]);
  });

  it("invalidates the exact room after cancellation and an internal settlement hint", async () => {
    const { env, sqlite } = await fixture();
    const notify = vi.fn(async () => {});
    const getByName = vi.fn(() => ({ notifyCollaborationChange: notify }));
    env.ConversationRoom = { getByName } as unknown as Env["ConversationRoom"];
    const created = await handleCollaborationWithRealtime(new Request(`https://worker.test/api/collaboration/rooms/${identity.roomId}/handoffs`, { method: "POST", headers: { Origin: "https://worker.test", "Content-Type": "application/json" }, body: JSON.stringify({ handoffId: "notify-handoff", taskId: "shared-task", recipientActorId: "human:teammate@example.test", budget: 1 }) }), env);
    expect(created?.status).toBe(201);
    notify.mockClear(); getByName.mockClear();
    const cancelled = await handleCollaborationWithRealtime(new Request("https://worker.test/api/collaboration/handoffs/notify-handoff/cancel", { method: "POST", headers: { Origin: "https://worker.test", "Content-Type": "application/json" }, body: "{}" }), env);
    expect(cancelled?.status).toBe(200);
    expect(await cancelled!.json()).toMatchObject({ roomId: identity.roomId, cancelled: true });
    expect(sqlite.prepare("SELECT status FROM collaboration_handoffs WHERE handoff_id=?").get("notify-handoff")?.status).toBe("cancelled");
    expect(getByName).toHaveBeenCalledWith(collaborationRoomName(identity));
    expect(notify).toHaveBeenCalledWith(identity);
    notify.mockClear(); getByName.mockClear();
    await notifyCollaborationHandoffChange(env, "notify-handoff");
    expect(getByName).toHaveBeenCalledWith(collaborationRoomName(identity));
    expect(notify).toHaveBeenCalledWith(identity);
    notify.mockClear(); getByName.mockClear();
    await notifyCollaborationHandoffChange(env, "unknown-handoff");
    expect(getByName).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
