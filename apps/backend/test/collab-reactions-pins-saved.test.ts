import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCollaborationMember, createCollaborationRoom, ensureCollaborationSchema, humanActorId } from "../src/collaboration-store.js";
import { handleCollaboration } from "../src/collaboration-routes.js";
import type { Env } from "../src/env.js";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "../src/collaboration-store.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { applyCollabV2Migrations } from "./fixtures/collab-v2-migrations.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const authState = vi.hoisted(() => ({ userId: "owner@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: authState.authorized, userId: authState.userId }), isAuthorizedRequest: vi.fn(async () => authState.authorized),
  resolveUserId: vi.fn(async () => authState.userId),
}));

async function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  await ensureCollaborationSchema(env);
  applyCollabV2Migrations(sqlite);
  const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: authState.userId };
  const room = await createCollaborationRoom(env, scope, {
    roomId: "room_reactions",
    title: "Reactions",
    visibility: "private",
    createdAt: 1,
  });
  const send = (path: string, method = "GET", body?: unknown) => handleCollaboration(
    new Request(`https://worker.test/api/collaboration${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(method === "GET" ? {} : { origin: "https://worker.test" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env,
  );
  const messageId = "msg_reaction_1";
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,profile_version,created_at,seq)
     VALUES (?,?,?,?,?,?,'human','hello',NULL,?,1)`,
  ).bind(messageId, scope.tenantId, scope.workspaceId, room.roomId, scope.userId, humanActorId(scope.userId), 2).run();
  return { env, scope, send, roomId: room.roomId, messageId, sqlite };
}

beforeEach(() => {
  authState.userId = "owner@example.test";
  authState.authorized = true;
});

describe("collab v2 reactions pins saved follows", () => {
  it("toggles reactions and tracks pins, saved items, and thread follows", async () => {
    const f = await fixture();
    const added = await (await f.send("/reactions", "POST", { roomId: f.roomId, messageId: f.messageId, emoji: "✅" }))!.json() as { added: boolean };
    expect(added.added).toBe(true);
  const removed = await (await f.send("/reactions", "DELETE", { roomId: f.roomId, messageId: f.messageId, emoji: "✅" }))!.json() as { removed: boolean };
    expect(removed.removed).toBe(true);
    expect((await f.send("/pins", "POST", { roomId: f.roomId, messageId: f.messageId }))?.status).toBe(201);
    expect((await f.send("/saved", "POST", { roomId: f.roomId, messageId: f.messageId }))?.status).toBe(201);
    const saved = await (await f.send("/saved"))!.json() as { saved: Array<{ messageId: string }> };
    expect(saved.saved[0]?.messageId).toBe(f.messageId);
    expect((await f.send("/follows", "POST", { roomId: f.roomId, threadRootMessageId: f.messageId }))?.status).toBe(201);
    const followCount = f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_thread_follows").get() as { count: number };
    expect(followCount.count).toBe(1);
  });

  it("returns reactions and pins with the messages of a room, counted for the reader", async () => {
    const f = await fixture();
    const teammate = "teammate@example.test";
    await addCollaborationMember(f.env, f.scope, f.roomId, { userId: teammate, displayName: teammate, actorId: humanActorId(teammate), kind: "human", createdAt: 3 });
    const insert = f.sqlite.prepare(
      `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at,seq)
       VALUES (?,?,?,?,?,?,'human','more',?,?)`,
    );
    for (const [id, at] of [["msg_plain", 3], ["msg_removed", 4]] as const)
      insert.run(id, f.scope.tenantId, f.scope.workspaceId, f.roomId, f.scope.userId, humanActorId(f.scope.userId), at, at);
    const react = (messageId: string, emoji: string) => f.send("/reactions", "POST", { roomId: f.roomId, messageId, emoji });
    expect((await react(f.messageId, "👍"))?.status).toBe(201);
    expect((await react("msg_removed", "👍"))?.status).toBe(201);
    expect((await f.send("/pins", "POST", { roomId: f.roomId, messageId: f.messageId }))?.status).toBe(201);
    expect((await f.send(`/rooms/${f.roomId}/messages/msg_removed`, "DELETE"))?.status).toBe(200);
    authState.userId = teammate;
    await react(f.messageId, "👍");
    await react(f.messageId, "🎉");

    const read = async (path: string) => (await (await f.send(path))!.json() as {
      messages: Array<{ messageId: string; reactions?: unknown; pinned?: boolean }>;
    }).messages;
    authState.userId = f.scope.userId;
    for (const path of [`/rooms/${f.roomId}`, `/rooms/${f.roomId}/messages`]) {
      const messages = await read(path);
      const marked = messages.find((message) => message.messageId === f.messageId);
      expect(marked?.pinned).toBe(true);
      expect(marked?.reactions).toHaveLength(2);
      expect(marked?.reactions).toEqual(expect.arrayContaining([{ emoji: "👍", count: 2, mine: true }, { emoji: "🎉", count: 1, mine: false }]));
      for (const id of ["msg_plain", "msg_removed"]) {
        const message = messages.find((item) => item.messageId === id);
        expect(message).toBeTruthy();
        expect(message).not.toHaveProperty("reactions");
        expect(message).not.toHaveProperty("pinned");
      }
    }
  });

  it("refuses a reaction or a pin on a message that the room does not show", async () => {
    const f = await fixture();
    await createCollaborationRoom(f.env, f.scope, { roomId: "room_other", title: "Other", visibility: "private", createdAt: 1 });
    const { workspaceId: otherWorkspace } = await createTeamWorkspace(f.env, f.scope.userId, { name: "Elsewhere" });
    await createCollaborationRoom(f.env, { ...f.scope, workspaceId: otherWorkspace }, { roomId: "room_elsewhere", title: "Elsewhere", visibility: "private", createdAt: 1 });
    const insert = f.sqlite.prepare(
      `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at,seq,deleted_at)
       VALUES (?,?,?,?,?,?,'human','x',5,5,?)`,
    );
    insert.run("msg_deleted", f.scope.tenantId, f.scope.workspaceId, f.roomId, f.scope.userId, humanActorId(f.scope.userId), 6);
    insert.run("msg_other_room", f.scope.tenantId, f.scope.workspaceId, "room_other", f.scope.userId, humanActorId(f.scope.userId), null);
    insert.run("msg_other_workspace", f.scope.tenantId, otherWorkspace, "room_elsewhere", f.scope.userId, humanActorId(f.scope.userId), null);
    for (const messageId of ["msg_unknown", "msg_deleted", "msg_other_room", "msg_other_workspace"]) {
      expect((await f.send("/reactions", "POST", { roomId: f.roomId, messageId, emoji: "👍" }))?.status).toBe(404);
      expect((await f.send("/pins", "POST", { roomId: f.roomId, messageId }))?.status).toBe(404);
    }
    expect((await f.send("/reactions", "POST", { roomId: f.roomId, messageId: f.messageId, emoji: "x".repeat(101) }))?.status).toBe(400);
    expect(f.sqlite.prepare("SELECT (SELECT COUNT(*) FROM collaboration_reactions)+(SELECT COUNT(*) FROM collaboration_pins) AS count").get()?.count).toBe(0);
  });
});
