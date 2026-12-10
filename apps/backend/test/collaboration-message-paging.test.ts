import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { COLLAB_MESSAGE_LIMIT, encodeCollaborationMessageCursor, humanActorId } from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "owner@example.test" }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => state.userId),
}));

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";
const BYSTANDER = "bystander@example.test";
const OUTSIDER = "outsider@example.test";

beforeEach(() => {
  state.userId = OWNER;
});

type Listed = { messageId: string; body: string; createdAt: number; editedAt?: number | null; deletedAt?: number | null; attachments: unknown[] };
type Page = { messages: Listed[]; olderCursor: string | null };

const messageId = (index: number) => `m_${String(index).padStart(4, "0")}`;

async function fixture(options: { messages: number; visibility?: "private" | "shared" }) {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Product team" });
  for (const email of [MEMBER, BYSTANDER]) {
    const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email, role: "member" });
    await acceptTeamWorkspaceInvitation(env, email, invitation.token);
  }
  const other = await createTeamWorkspace(env, OUTSIDER, { name: "Elsewhere" });
  const send = async (as: string, path: string, method = "GET", body?: unknown, selected = workspace.workspaceId) => {
    state.userId = as;
    return (await handleCollaboration(
      new Request(`https://worker.test/api/collaboration${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(method === "GET" ? {} : { Origin: "https://worker.test" }),
          "X-Shiba-Workspace": selected,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    ))!;
  };
  const created = await (await send(OWNER, "/rooms", "POST", { title: "Release", visibility: options.visibility ?? "private" })).json() as { room: { roomId: string } };
  const roomId = created.room.roomId;
  expect((await send(OWNER, `/rooms/${roomId}/members`, "POST", { userId: MEMBER })).status).toBe(201);
  // Three messages share each timestamp so page boundaries fall inside ties.
  const insert = sqlite.prepare(
    `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
     VALUES (?,'self-hosted',?,?,?,?,'human',?,?)`,
  );
  for (let index = 0; index < options.messages; index++) {
    insert.run(messageId(index), workspace.workspaceId, roomId, OWNER, humanActorId(OWNER), `message ${index}`, 1_000 + Math.floor(index / 3));
  }
  const page = async (as: string, query: Record<string, string> = {}) => {
    const search = new URLSearchParams(query).toString();
    const response = await send(as, `/rooms/${roomId}/messages${search ? `?${search}` : ""}`);
    expect(response.status).toBe(200);
    return (await response.json()) as Page;
  };
  const detail = async (as = OWNER) => {
    const response = await send(as, `/rooms/${roomId}`);
    expect(response.status).toBe(200);
    return (await response.json()) as Page;
  };
  return { env, sqlite, workspace, other, roomId, send, page, detail };
}

const ids = (messages: Listed[]) => messages.map((message) => message.messageId);
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, offset) => messageId(from + offset));
const pagePath = (roomId: string, query: string) => `/rooms/${roomId}/messages?${query}`;

describe("paging back through room messages", () => {
  it("returns the newest messages oldest first with a cursor only while older messages remain", async () => {
    const f = await fixture({ messages: COLLAB_MESSAGE_LIMIT + 5 });
    const detail = await f.detail();
    expect(ids(detail.messages)).toEqual(range(5, COLLAB_MESSAGE_LIMIT + 5));
    expect(detail.olderCursor).toEqual(expect.any(String));

    const older = await f.page(OWNER, { before: detail.olderCursor! });
    expect(ids(older.messages)).toEqual(range(0, 5));
    expect(older.olderCursor).toBeNull();
  });

  it("gives a room that fits in one read no older cursor", async () => {
    const f = await fixture({ messages: 3 });
    expect((await f.detail()).olderCursor).toBeNull();
    const only = await f.page(OWNER);
    expect(ids(only.messages)).toEqual(range(0, 3));
    expect(only.olderCursor).toBeNull();
  });

  it("walks every message exactly once in order, across pages that split a shared timestamp", async () => {
    const total = 130;
    const f = await fixture({ messages: total });
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const result: Page = await f.page(MEMBER, { limit: "20", ...(cursor ? { before: cursor } : {}) });
      expect(result.messages.length).toBeLessThanOrEqual(20);
      seen.unshift(...ids(result.messages));
      cursor = result.olderCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(Math.ceil(total / 20));
    expect(seen).toEqual(range(0, total));
  });

  it("defaults to 50 per page, allows 1 to 100, and refuses any other page size", async () => {
    const f = await fixture({ messages: 120 });
    expect((await f.page(OWNER)).messages).toHaveLength(50);
    expect((await f.page(OWNER, { limit: "100" })).messages).toHaveLength(100);
    expect((await f.page(OWNER, { limit: "1" })).messages).toHaveLength(1);
    for (const limit of ["0", "101", "-1", "1.5", "ten", ""]) {
      expect((await f.send(OWNER, pagePath(f.roomId, `limit=${encodeURIComponent(limit)}`))).status).toBe(400);
    }
  });

  it("refuses a malformed cursor", async () => {
    const f = await fixture({ messages: 3 });
    const malformed = [
      "not-a-cursor",
      "",
      Buffer.from("{}").toString("base64url"),
      Buffer.from(JSON.stringify([-1, "m_0001"])).toString("base64url"),
      Buffer.from(JSON.stringify([1000, ""])).toString("base64url"),
      Buffer.from(JSON.stringify(["1000", "m_0001"])).toString("base64url"),
    ];
    for (const before of malformed) {
      expect((await f.send(OWNER, pagePath(f.roomId, `before=${encodeURIComponent(before)}`))).status).toBe(400);
    }
  });

  it("returns an empty page before the oldest message", async () => {
    const f = await fixture({ messages: 3 });
    const before = encodeCollaborationMessageCursor({ createdAt: 1_000, messageId: messageId(0) });
    expect(await f.page(OWNER, { before })).toEqual({ messages: [], olderCursor: null });
  });

  it("pages edited and deleted messages in their original place", async () => {
    const f = await fixture({ messages: 0 });
    const posted: string[] = [];
    for (const body of ["first", "second", "third", "fourth"]) {
      const response = await f.send(OWNER, `/rooms/${f.roomId}/messages`, "POST", { body });
      expect(response.status).toBe(201);
      posted.push(((await response.json()) as { message: { messageId: string } }).message.messageId);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect((await f.send(OWNER, `/rooms/${f.roomId}/messages/${posted[0]}`, "PATCH", { body: "first, revised" })).status).toBe(200);
    expect((await f.send(OWNER, `/rooms/${f.roomId}/messages/${posted[1]}`, "DELETE")).status).toBe(200);

    const newest = await f.page(MEMBER, { limit: "2" });
    expect(ids(newest.messages)).toEqual(posted.slice(2));
    const older = await f.page(MEMBER, { limit: "2", before: newest.olderCursor! });
    expect(ids(older.messages)).toEqual(posted.slice(0, 2));
    expect(older.olderCursor).toBeNull();
    expect(older.messages[0]).toMatchObject({ body: "first, revised", editedAt: expect.any(Number) });
    expect(older.messages[0]?.deletedAt).toBeUndefined();
    expect(older.messages[1]).toMatchObject({ body: "", deletedAt: expect.any(Number), attachments: [] });
  });

  it("carries attachments for the messages on an older page", async () => {
    const f = await fixture({ messages: 30 });
    f.sqlite.exec(`INSERT INTO sync_attachments (attachment_id,tenant_id,workspace_id,provider,connection_id,room_id,message_id,direction,file_name,mime,size_bytes,sha256,r2_key,status,created_at,updated_at)
      VALUES ('att_old','self-hosted','${f.workspace.workspaceId}','slack','','${f.roomId}','${messageId(2)}','outbound','a.txt','text/plain',1,'x','k','mirrored',1,1)`);
    const newest = await f.page(OWNER, { limit: "20" });
    expect(newest.messages.every((message) => message.attachments.length === 0)).toBe(true);
    const older = await f.page(OWNER, { limit: "20", before: newest.olderCursor! });
    expect(older.messages.find((message) => message.messageId === messageId(2))?.attachments).toEqual([
      expect.objectContaining({ attachmentId: "att_old", fileName: "a.txt", downloadUrl: "/api/collaboration/attachments/att_old/content" }),
    ]);
  });
});

describe("who may page back through a room", () => {
  it("denies a workspace member who is not in the private room", async () => {
    const f = await fixture({ messages: 60 });
    const cursor = (await f.page(OWNER, { limit: "10" })).olderCursor!;
    for (const query of ["", `before=${encodeURIComponent(cursor)}`]) {
      const response = await f.send(BYSTANDER, pagePath(f.roomId, query));
      expect(response.status).toBe(404);
      expect(JSON.stringify(await response.json())).not.toContain("message ");
    }
  });

  it("denies a member removed from the room", async () => {
    const f = await fixture({ messages: 60 });
    const cursor = (await f.page(MEMBER, { limit: "10" })).olderCursor!;
    expect((await f.send(OWNER, `/rooms/${f.roomId}/members/${encodeURIComponent(humanActorId(MEMBER))}`, "DELETE")).status).toBe(200);
    const response = await f.send(MEMBER, pagePath(f.roomId, `before=${encodeURIComponent(cursor)}`));
    expect([403, 404]).toContain(response.status);
    expect(JSON.stringify(await response.json())).not.toContain("message ");
  });

  it("denies a caller from another workspace, and a room read under the wrong workspace", async () => {
    const f = await fixture({ messages: 60, visibility: "shared" });
    const cursor = (await f.page(OWNER, { limit: "10" })).olderCursor!;
    const path = pagePath(f.roomId, `before=${encodeURIComponent(cursor)}`);
    for (const [as, selected] of [[OUTSIDER, f.workspace.workspaceId], [OUTSIDER, f.other.workspaceId], [OWNER, f.other.workspaceId]] as const) {
      const response = await f.send(as, path, "GET", undefined, selected);
      expect(response.status).toBe(404);
      expect(JSON.stringify(await response.json())).not.toContain("message ");
    }
  });
});
