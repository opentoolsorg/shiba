import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCollaborationMember, createCollaborationRoom, ensureCollaborationSchema, humanActorId } from "../src/collaboration-store.js";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { attachMessageV2Metadata } from "../src/collaboration-mentions.js";
import type { Env } from "../src/env.js";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "../src/collaboration-store.js";
import { applyCollabV2Migrations } from "./fixtures/collab-v2-migrations.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const authState = vi.hoisted(() => ({ userId: "owner@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: authState.authorized, userId: authState.userId }), isAuthorizedRequest: vi.fn(async () => authState.authorized),
  resolveUserId: vi.fn(async () => authState.userId),
}));

beforeEach(() => {
  authState.userId = "owner@example.test";
  authState.authorized = true;
});

const TEAMMATE = "teammate@example.test";
const teammate = { userId: TEAMMATE, displayName: TEAMMATE, actorId: humanActorId(TEAMMATE), kind: "human" as const, createdAt: 2 };

describe("read cursors and unread counts", () => {
  it("tracks unread counts from message seq minus read cursor", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    await ensureCollaborationSchema(env);
    applyCollabV2Migrations(sqlite);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: authState.userId };
    const room = await createCollaborationRoom(env, scope, {
      roomId: "room_unread",
      title: "Unread",
      visibility: "private",
      createdAt: 1,
    });
    await env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_rooms SET kind='channel', is_private=1 WHERE room_id=?`,
    ).bind(room.roomId).run();
    await addCollaborationMember(env, scope, room.roomId, teammate);
    for (const seq of [1, 2, 3]) {
      await env.AGENT_AUDIT.prepare(
        `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,profile_version,created_at,seq)
         VALUES (?,?,?,?,?,?,'human',?,NULL,?,?)`,
      ).bind(`msg_${seq}`, scope.tenantId, scope.workspaceId, room.roomId, TEAMMATE, humanActorId(TEAMMATE), `m${seq}`, seq, seq).run();
    }
    const before = await handleCollaboration(
      new Request("https://worker.test/api/collaboration/rooms?kind=channel"),
      env,
    );
    const unread = await before!.json() as { rooms: Array<{ roomId: string; unreadCount: number }> };
    expect(unread.rooms.find((item) => item.roomId === room.roomId)?.unreadCount).toBe(3);
    // A second tab with an older view reports last. It must not move the mark back.
    for (const lastReadSeq of [2, 1]) await handleCollaboration(
      new Request("https://worker.test/api/collaboration/read-cursors", {
        method: "PUT",
        headers: { "content-type": "application/json", origin: "https://worker.test" },
        body: JSON.stringify({ roomId: room.roomId, lastReadSeq }),
      }),
      env,
    );
    const after = await handleCollaboration(
      new Request("https://worker.test/api/collaboration/rooms?kind=channel"),
      env,
    );
    const reduced = await after!.json() as { rooms: Array<{ unreadCount: number }> };
    expect(reduced.rooms[0]?.unreadCount).toBe(1);
  });

  it("counts every message when several are sent at the same moment", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    await ensureCollaborationSchema(env);
    applyCollabV2Migrations(sqlite);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: authState.userId };
    const room = await createCollaborationRoom(env, scope, { roomId: "room_burst", title: "Burst", visibility: "private", createdAt: 1 });
    const sent = await Promise.all(Array.from({ length: 6 }, (_, index) => handleCollaboration(
      new Request(`https://worker.test/api/collaboration/rooms/${room.roomId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://worker.test" },
        body: JSON.stringify({ body: `m${index}` }),
      }),
      env,
    )));
    expect(sent.map((response) => response?.status)).toEqual([201, 201, 201, 201, 201, 201]);
    expect(sqlite.prepare("SELECT seq FROM collaboration_messages ORDER BY seq").all().map((row) => row.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    // The same Slack or Teams message can be delivered twice. It keeps its number.
    const first = sqlite.prepare("SELECT message_id FROM collaboration_messages WHERE seq=1").get()!;
    expect(await attachMessageV2Metadata(env, scope, { roomId: room.roomId, messageId: String(first.message_id) })).toBe(1);
    await addCollaborationMember(env, scope, room.roomId, teammate);
    authState.userId = TEAMMATE;
    const list = await handleCollaboration(new Request("https://worker.test/api/collaboration/rooms?kind=room"), env);
    expect((await list!.json() as { rooms: Array<{ unreadCount: number }> }).rooms[0]?.unreadCount).toBe(6);
  });

  it("counts messages from other people and employees, not the ones the reader wrote", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    await ensureCollaborationSchema(env);
    applyCollabV2Migrations(sqlite);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: authState.userId };
    const room = await createCollaborationRoom(env, scope, { roomId: "room_own", title: "Own", visibility: "private", createdAt: 1 });
    await addCollaborationMember(env, scope, room.roomId, teammate);
    // The owner's employee writes under the owner's user id.
    await addCollaborationMember(env, scope, room.roomId, { userId: scope.userId, displayName: "Writer", actorId: "agent:writer", kind: "agent", createdAt: 2 });
    for (const [seq, userId, kind] of [[1, scope.userId, "human"], [2, TEAMMATE, "human"], [3, scope.userId, "agent"], [4, scope.userId, "human"]] as const) {
      sqlite.prepare(
        `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at,seq)
         VALUES (?,?,?,?,?,?,?,'m',?,?)`,
      ).run(`msg_${seq}`, scope.tenantId, scope.workspaceId, room.roomId, userId, kind === "agent" ? "agent:writer" : humanActorId(userId), kind, seq, seq);
    }
    const listed = async (userId: string) => {
      authState.userId = userId;
      const response = await handleCollaboration(new Request("https://worker.test/api/collaboration/rooms?kind=room"), env);
      return (await response!.json() as { rooms: Array<{ unreadCount: number; lastMessageSeq: number }> }).rooms[0];
    };
    expect(await listed(scope.userId)).toMatchObject({ unreadCount: 2, lastMessageSeq: 4 });
    expect(await listed(TEAMMATE)).toMatchObject({ unreadCount: 3, lastMessageSeq: 4 });
  });
});
