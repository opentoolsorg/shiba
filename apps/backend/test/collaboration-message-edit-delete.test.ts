import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { bindCollaborationContextApproval, freezeCollaborationContext, isCollaborationApprovalDispatchable } from "../src/collaboration-context.js";
import {
  addCollaborationMember, createCollaborationMessage, createCollaborationRoom, createRootCollaborationHandoff,
  deleteOwnCollaborationMessage, editOwnCollaborationMessage, humanActorId, linkCollaborationHandoffRun,
  type CollaborationScope,
} from "../src/collaboration-store.js";
import type { Env } from "../src/env.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { applyAllMigrations } from "./fixtures/all-migrations.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "owner@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: state.authorized, userId: state.userId }),
  isAuthorizedRequest: vi.fn(async () => state.authorized),
  resolveUserId: vi.fn(async () => state.userId),
}));

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";
const OUTSIDER = "outsider@example.test";

beforeEach(() => {
  state.userId = OWNER;
  state.authorized = true;
});

const respond = async (pending: Promise<Response | null>): Promise<Response> => (await pending)!;

async function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Product team" });
  const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email: MEMBER, role: "member" });
  await acceptTeamWorkspaceInvitation(env, MEMBER, invitation.token);
  const other = await createTeamWorkspace(env, OUTSIDER, { name: "Elsewhere" });
  const send = (as: string, path: string, method = "GET", body?: unknown, selected = workspace.workspaceId) => {
    state.userId = as;
    return respond(handleCollaboration(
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
    ));
  };
  const created = await (await send(OWNER, "/rooms", "POST", { title: "Release", visibility: "shared" })).json() as { room: { roomId: string } };
  const roomId = created.room.roomId;
  expect((await send(OWNER, `/rooms/${roomId}/members`, "POST", { userId: MEMBER })).status).toBe(201);
  const post = async (as: string, body: string) => {
    const response = await send(as, `/rooms/${roomId}/messages`, "POST", { body });
    expect(response.status).toBe(201);
    return ((await response.json()) as { message: { messageId: string } }).message.messageId;
  };
  const detail = async (as = OWNER) => {
    const response = await send(as, `/rooms/${roomId}`);
    expect(response.status).toBe(200);
    return (await response.json()) as { messages: Array<Record<string, any>> };
  };
  const row = (messageId: string) =>
    sqlite.prepare("SELECT body, edited_at, deleted_at, version FROM collaboration_messages WHERE message_id=?").get(messageId) as
      { body: string; edited_at: number | null; deleted_at: number | null; version: number };
  const insertForeign = (messageId: string, userId: string, extra = "") => sqlite.exec(
    `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at${extra ? ",message_kind" : ""})
     VALUES ('${messageId}','self-hosted','${workspace.workspaceId}','${roomId}','${userId}','${humanActorId(userId)}','human','original',5${extra ? `,'${extra}'` : ""})`,
  );
  return { env, sqlite, workspace, other, roomId, send, post, detail, row, insertForeign };
}

describe("editing and deleting your own room messages", () => {
  it("lets the author edit, marking the message edited and keeping the new body", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "first draft");
    const response = await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body: "  final text  " });
    expect(response.status).toBe(200);
    const saved = (await response.json()) as { message: { body: string; editedAt: number } };
    expect(saved.message.body).toBe("final text");
    expect(f.row(id)).toMatchObject({ body: "final text", edited_at: saved.message.editedAt, deleted_at: null, version: 2 });
    const listed = (await f.detail(MEMBER)).messages.find((message) => message.messageId === id);
    expect(listed).toMatchObject({ body: "final text", editedAt: saved.message.editedAt });
    expect(listed?.deletedAt).toBeUndefined();
  });

  it("does not mark a message edited when the text is unchanged", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "same");
    expect((await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body: "same" })).status).toBe(200);
    expect(f.row(id)).toMatchObject({ edited_at: null, version: 1 });
  });

  it("rejects empty and oversized edits", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "keep me");
    for (const body of ["   ", "x".repeat(5001), 7]) {
      expect((await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body })).status).toBe(400);
    }
    expect(f.row(id).body).toBe("keep me");
  });

  it("leaves a tombstone on delete, hides attachments, and treats a repeat delete as done", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "secret");
    f.sqlite.exec(`INSERT INTO sync_attachments (attachment_id,tenant_id,workspace_id,provider,connection_id,room_id,message_id,direction,file_name,mime,size_bytes,sha256,r2_key,status,created_at,updated_at)
      VALUES ('att_1','self-hosted','${f.workspace.workspaceId}','slack','','${f.roomId}','${id}','outbound','a.txt','text/plain',1,'x','k','mirrored',1,1)`);
    expect((await f.detail()).messages.find((m) => m.messageId === id)?.attachments).toHaveLength(1);
    const first = await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "DELETE");
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ deleted: true, messageId: id });
    expect((await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "DELETE")).status).toBe(200);
    const listed = (await f.detail(MEMBER)).messages.find((message) => message.messageId === id);
    expect(listed).toMatchObject({ messageId: id, body: "", attachments: [] });
    expect(typeof listed?.deletedAt).toBe("number");
    expect(f.row(id).deleted_at).toBe(listed?.deletedAt);
    const edit = await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body: "revive" });
    expect(edit.status).toBe(409);
    expect(f.row(id).body).toBe("");
    expect((await f.send(OWNER, "/attachments/att_1/content")).status).toBe(404);
  });

  it("keeps search and bot activity in step: an edit updates the search text, a delete removes it", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "searchable original");
    const doc = (term: string) => f.sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_search_docs WHERE doc_id=? AND body LIKE ?").get(`${f.roomId}:${id}`, `%${term}%`) as { n: number };
    expect(doc("original").n).toBe(1);
    await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body: "searchable revised" });
    expect(doc("original").n).toBe(0);
    expect(doc("revised").n).toBe(1);
    f.sqlite.prepare("INSERT INTO bot_room_activity (tenant_id,workspace_id,actor_id,room_id,last_message_id,preview,last_speaker_actor_id,last_at) VALUES ('self-hosted',?,'agent:x',?,?,'searchable revised',?,1)")
      .run(f.workspace.workspaceId, f.roomId, id, humanActorId(OWNER));
    await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "DELETE");
    expect((f.sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_search_docs WHERE doc_id=?").get(`${f.roomId}:${id}`) as { n: number }).n).toBe(0);
    expect((f.sqlite.prepare("SELECT COUNT(*) AS n FROM bot_room_activity WHERE last_message_id=?").get(id) as { n: number }).n).toBe(0);
  });

  it("keeps mention notifications in step: an edit updates the snippet, a delete clears it", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "ping @peer about the launch");
    const note = (kind: string) => f.sqlite.prepare("SELECT body FROM workspace_notifications WHERE message_id=? AND kind=?").get(id, kind) as { body: string } | undefined;
    f.sqlite.prepare("INSERT INTO workspace_notifications (notification_id,tenant_id,workspace_id,user_id,kind,title,body,room_id,message_id,created_at) VALUES ('n1','self-hosted',?,?,'mention','You were mentioned','ping @peer about the launch',?,?,1), ('n2','self-hosted',?,?,'needs_you','Approve agent','Approve agent:x before any run starts.',?,?,1)")
      .run(f.workspace.workspaceId, MEMBER, f.roomId, id, f.workspace.workspaceId, OWNER, f.roomId, id);
    await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body: "ping @peer about the rollout" });
    expect(note("mention")?.body).toBe("ping @peer about the rollout");
    await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "DELETE");
    expect(note("mention")?.body).toBe("");
    expect(note("needs_you")?.body).toBe("Approve agent:x before any run starts.");
  });

  it("answers 403 to another member and leaves the message untouched", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "mine");
    const edit = await f.send(MEMBER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body: "hijack" });
    expect(edit.status).toBe(403);
    expect(((await edit.json()) as { code: string }).code).toBe("not-author");
    expect((await f.send(MEMBER, `/rooms/${f.roomId}/messages/${id}`, "DELETE")).status).toBe(403);
    expect(f.row(id)).toMatchObject({ body: "mine", edited_at: null, deleted_at: null });
  });

  it("refuses a member removed from the room and a workspace member whose grant is gone", async () => {
    const f = await fixture();
    const id = await f.post(MEMBER, "from member");
    f.sqlite.prepare("UPDATE collaboration_memberships SET status='removed' WHERE room_id=? AND user_id=?").run(f.roomId, MEMBER);
    for (const method of ["PATCH", "DELETE"]) {
      const response = await f.send(MEMBER, `/rooms/${f.roomId}/messages/${id}`, method, method === "PATCH" ? { body: "x" } : undefined);
      expect([403, 404]).toContain(response.status);
    }
    expect(f.row(id)).toMatchObject({ body: "from member", edited_at: null, deleted_at: null });
    f.sqlite.prepare("UPDATE collaboration_memberships SET status='active' WHERE room_id=? AND user_id=?").run(f.roomId, MEMBER);
    f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, MEMBER);
    const stale = await f.send(MEMBER, `/rooms/${f.roomId}/messages/${id}`, "DELETE");
    expect([403, 404]).toContain(stale.status);
    expect(f.row(id).deleted_at).toBeNull();
  });

  it("denies a person from another workspace, by room id and by selecting the owning workspace", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "private");
    const viaOwnWorkspace = await f.send(OUTSIDER, `/rooms/${f.roomId}/messages/${id}`, "DELETE", undefined, f.other.workspaceId);
    expect([403, 404]).toContain(viaOwnWorkspace.status);
    const viaOwningWorkspace = await f.send(OUTSIDER, `/rooms/${f.roomId}/messages/${id}`, "DELETE", undefined, f.workspace.workspaceId);
    expect([401, 403, 404]).toContain(viaOwningWorkspace.status);
    expect(f.row(id)).toMatchObject({ body: "private", deleted_at: null });
  });

  it.each([
    ["slack", "smsg_aaa"],
    ["teams", "tmsg_bbb"],
    ["teams", "tdmmsg_ccc"],
  ] as const)("refuses to change a message mirrored from %s even when the mapped author is the caller", async (provider, messageId) => {
    const f = await fixture();
    f.insertForeign(messageId, OWNER);
    f.sqlite.exec(`INSERT INTO sync_message_map (tenant_id,workspace_id,provider,connection_id,link_id,external_channel_id,external_message_id,room_id,message_id,direction,created_at,updated_at)
      VALUES ('self-hosted','${f.workspace.workspaceId}','${provider}','c','l','chan','ext_${messageId}','${f.roomId}','${messageId}','inbound',1,1)`);
    const listed = (await f.detail()).messages.find((message) => message.messageId === messageId);
    expect(listed?.mirroredFrom).toBe(provider);
    for (const method of ["PATCH", "DELETE"]) {
      const response = await f.send(OWNER, `/rooms/${f.roomId}/messages/${messageId}`, method, method === "PATCH" ? { body: "x" } : undefined);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "mirrored", provider });
    }
    expect(f.row(messageId)).toMatchObject({ body: "original", edited_at: null, deleted_at: null });
  });

  it("refuses a mirrored message identified only by its legacy Slack source or reserved id prefix", async () => {
    const f = await fixture();
    f.insertForeign("legacy_1", OWNER);
    f.sqlite.prepare("UPDATE collaboration_messages SET source_slack_event_id='Ev1', source_slack_team_id='T', source_slack_channel_id='C', source_slack_thread_ts='1', source_slack_user_id='U' WHERE message_id='legacy_1'").run();
    f.insertForeign("smsg_orphan", OWNER);
    for (const id of ["legacy_1", "smsg_orphan"]) {
      const response = await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "DELETE");
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: string }).error).toMatch(/mirrored from Slack/);
      expect(f.row(id).deleted_at).toBeNull();
    }
  });

  it("still allows a message authored here that was mirrored out", async () => {
    const f = await fixture();
    const id = await f.post(OWNER, "sent to slack");
    f.sqlite.exec(`INSERT INTO sync_message_map (tenant_id,workspace_id,provider,connection_id,link_id,external_channel_id,external_message_id,room_id,message_id,direction,created_at,updated_at)
      VALUES ('self-hosted','${f.workspace.workspaceId}','slack','c','l','chan','ts_out','${f.roomId}','${id}','outbound',1,1)`);
    expect((await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, "PATCH", { body: "edited out" })).status).toBe(200);
    expect((await f.detail()).messages.find((m) => m.messageId === id)?.mirroredFrom).toBeUndefined();
  });

  it("keeps edit on plain text but still lets the author withdraw a card they posted", async () => {
    const f = await fixture();
    f.insertForeign("card_1", OWNER, "handoff");
    const edit = await f.send(OWNER, `/rooms/${f.roomId}/messages/card_1`, "PATCH", { body: "rewrite" });
    expect(edit.status).toBe(403);
    expect(((await edit.json()) as { error: string }).error).toMatch(/only plain text/i);
    const removed = await f.send(OWNER, `/rooms/${f.roomId}/messages/card_1`, "DELETE");
    expect(removed.status).toBe(200);
    expect(f.row("card_1")).toMatchObject({ body: "", deleted_at: expect.any(Number) as unknown as number });
  });

  it("never lets a member edit or delete run results, handoffs or shared artifacts", async () => {
    const f = await fixture();
    f.insertForeign("run_1", OWNER);
    f.sqlite.prepare("UPDATE collaboration_messages SET source_run_id='run_x' WHERE message_id='run_1'").run();
    f.insertForeign("handoff_msg", OWNER);
    f.sqlite.prepare("UPDATE collaboration_messages SET source_handoff_id='h_x' WHERE message_id='handoff_msg'").run();
    f.insertForeign("artifact_1", OWNER);
    f.sqlite.prepare("UPDATE collaboration_messages SET source_artifact_refs_json='[{\"index\":0,\"path\":\"out/a.md\"}]' WHERE message_id='artifact_1'").run();
    for (const id of ["run_1", "handoff_msg", "artifact_1"]) {
      for (const method of ["PATCH", "DELETE"]) {
        const response = await f.send(OWNER, `/rooms/${f.roomId}/messages/${id}`, method, method === "PATCH" ? { body: "rewrite" } : undefined);
        expect(response.status).toBe(403);
        expect(((await response.json()) as { code: string }).code).toBe("not-editable");
      }
      expect(f.row(id)).toMatchObject({ body: "original", deleted_at: null, edited_at: null });
    }
    expect((await f.send(OWNER, `/rooms/${f.roomId}/messages/missing`, "PATCH", { body: "x" })).status).toBe(404);
  });

  it("fails closed inside the write when the member lost the room after the route check", async () => {
    const f = await fixture();
    const id = await f.post(MEMBER, "late");
    const scope = { tenantId: "self-hosted", workspaceId: f.workspace.workspaceId, userId: MEMBER };
    f.sqlite.prepare("UPDATE collaboration_memberships SET status='removed' WHERE room_id=? AND user_id=?").run(f.roomId, MEMBER);
    expect(await editOwnCollaborationMessage(f.env, scope, f.roomId, id, "x", 9)).toMatchObject({ ok: false });
    expect(await deleteOwnCollaborationMessage(f.env, scope, f.roomId, id, 9)).toMatchObject({ ok: false });
    f.sqlite.prepare("UPDATE collaboration_memberships SET status='active' WHERE room_id=? AND user_id=?").run(f.roomId, MEMBER);
    f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, MEMBER);
    expect(await deleteOwnCollaborationMessage(f.env, scope, f.roomId, id, 9)).toMatchObject({ ok: false });
    expect(f.row(id)).toMatchObject({ body: "late", deleted_at: null, edited_at: null });
  });
});

describe("a handoff that froze a message as context", () => {
  it.each(["edit", "delete"] as const)("stops being dispatchable after the author changes the message (%s)", async (change) => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    const scope: CollaborationScope = { tenantId: "self-hosted", workspaceId: "default", userId: OWNER };
    const roomId = `room_${"e".repeat(24)}`;
    await createCollaborationRoom(env, scope, { roomId, title: "Frozen", visibility: "shared", createdAt: 1 });
    await addCollaborationMember(env, scope, roomId, { userId: OWNER, actorId: "agent:writer", kind: "agent", profileVersion: 1, displayName: "Writer", createdAt: 2 });
    await createCollaborationMessage(env, scope, {
      ...scope, messageId: "msg_frozen", roomId, senderUserId: OWNER, senderActorId: humanActorId(OWNER),
      senderKind: "human", body: "Use the Tuesday date.", profileVersion: null, createdAt: 3,
    });
    await createRootCollaborationHandoff(env, scope, {
      ...scope, handoffId: "h1", roomId, taskId: "t1", senderUserId: OWNER, senderActorId: humanActorId(OWNER),
      recipientUserId: OWNER, recipientActorId: "agent:writer", parentHandoffId: null, rootHandoffId: "h1", depth: 0,
      ancestorHandoffIds: [], remainingBudget: 0, grantedCapabilities: ["room.read"], profileVersion: 1,
      status: "active", createdAt: 4, cancelledAt: null,
    });
    const frozen = await freezeCollaborationContext(env, scope, roomId, "h1", "Write it.", ["msg_frozen"], []);
    await bindCollaborationContextApproval(env, "h1", "appr1", frozen.task);
    expect(await linkCollaborationHandoffRun(env, scope, "h1", "appr1", "agent-tool:appr1")).toBe(true);
    const dispatchable = () => isCollaborationApprovalDispatchable(env, { handoffId: "h1", approvalId: "appr1", employeeId: "writer", employeeVersion: 1, task: frozen.task });
    expect(await dispatchable()).toBe(true);
    const result = change === "edit"
      ? await editOwnCollaborationMessage(env, scope, roomId, "msg_frozen", "Use the Friday date.", 9)
      : await deleteOwnCollaborationMessage(env, scope, roomId, "msg_frozen", 9);
    expect(result.ok).toBe(true);
    expect(await dispatchable()).toBe(false);
  });
});

describe("migration 0092 backfill", () => {
  it("turns messages deleted before the column existed into tombstones and drops their search documents", () => {
    const { sqlite } = customAgentD1({ bare: true });
    try {
      applyAllMigrations(sqlite, 91);
      sqlite.exec(`INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at) VALUES ('r','self-hosted','default','Room','shared','${OWNER}',1);
        INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,created_at)
          VALUES ('self-hosted','default','r','${OWNER}','Owner','${humanActorId(OWNER)}','human','owner','active','[]',1);
        INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at,edited_at)
          VALUES ('legacy_deleted','self-hosted','default','r','${OWNER}','${humanActorId(OWNER)}','human','',2,50),
                 ('edited_only','self-hosted','default','r','${OWNER}','${humanActorId(OWNER)}','human','kept',3,60),
                 ('plain','self-hosted','default','r','${OWNER}','${humanActorId(OWNER)}','human','plain',4,NULL);`);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_search_docs WHERE doc_id='r:legacy_deleted'").get()).toEqual({ n: 1 });
      applyAllMigrations(sqlite);
      const rows = sqlite.prepare("SELECT message_id, deleted_at FROM collaboration_messages ORDER BY message_id").all();
      expect(rows).toEqual([
        { message_id: "edited_only", deleted_at: null },
        { message_id: "legacy_deleted", deleted_at: 50 },
        { message_id: "plain", deleted_at: null },
      ]);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_search_docs WHERE doc_id='r:legacy_deleted'").get()).toEqual({ n: 0 });
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_search_docs WHERE doc_id='r:edited_only'").get()).toEqual({ n: 1 });
    } finally {
      sqlite.close();
    }
  });
});
