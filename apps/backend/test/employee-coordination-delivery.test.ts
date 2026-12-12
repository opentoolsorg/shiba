import { beforeEach, describe, expect, it, vi } from "vitest";
import { deliverCoordinationResult, enqueueCoordinationResult, listCoordinationDeliveries } from "../src/employee-coordination-delivery.js";
import { handleCollaboration } from "../src/collaboration-routes.js";
import type { Env } from "../src/env.js";
import type { CoordinationReceipt } from "../src/employee-coordination.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { fixture as ledgerFixture } from "./fixtures/employee-coordination-ledger.js";

const authState = vi.hoisted(() => ({ userId: "alice@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: authState.authorized, userId: authState.userId }), isAuthorizedRequest: vi.fn(async () => authState.authorized),
  resolveUserId: vi.fn(async () => authState.userId),
}));

function fixture() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const send = async (path: string, method = "GET", body?: unknown) => {
    const url = `https://worker.test/api/collaboration${path}`;
    return handleCollaboration(
      new Request(url, {
        method,
        headers: { "content-type": "application/json", ...(method === "GET" ? {} : { origin: "https://worker.test" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  };
  return { env, sqlite, send };
}

async function json<T>(response: Response | null): Promise<T> {
  if (!response) throw new Error("route not handled");
  return (await response.json()) as T;
}

async function room(f: ReturnType<typeof fixture>): Promise<string> {
  const created = await json<{ room: { roomId: string } }>(await f.send("/rooms", "POST", { title: "Coordination review", visibility: "private" }));
  return created.room.roomId;
}

function addAgent(f: ReturnType<typeof fixture>, roomId: string, employee: string): void {
  const now = Date.now();
  f.sqlite.prepare(
    `INSERT OR REPLACE INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     VALUES (?,?,?,?,?,?,'agent','agent','active',?,1,?)`,
  ).run("self-hosted", "default", roomId, "bob@example.test", employee, `agent:${employee}`, JSON.stringify(["room.read", "message.send"]), now);
}

async function approvedReceipt(f: ReturnType<typeof fixture>, roomId: string, proposalId = "proposal-one", target = "reviewer"): Promise<CoordinationReceipt> {
  const ledger = await ledgerFixture({ scope: { tenantId: "self-hosted", workspaceId: "default", roomId } });
  addAgent(f, roomId, "writer");
  addAgent(f, roomId, "reviewer");
  const proposal = await ledger.propose(proposalId, target);
  return ledger.approve(proposal);
}

function countMessages(f: ReturnType<typeof fixture>, messageId: string): number {
  return Number(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_messages WHERE message_id=?").get(messageId)?.count ?? 0);
}

beforeEach(() => {
  authState.userId = "alice@example.test";
  authState.authorized = true;
});

describe("review-only coordination result delivery", () => {
  it("enqueues only an approved review receipt and never executes anything", async () => {
    const f = fixture();
    const roomId = await room(f);
    const ledger = await ledgerFixture({ scope: { tenantId: "self-hosted", workspaceId: "default", roomId } });
    addAgent(f, roomId, "writer");
    addAgent(f, roomId, "reviewer");
    const pending = await ledger.propose();
    await expect(enqueueCoordinationResult(f.env, pending, { deliveryId: "d1", result: "Early." })).rejects.toThrow("review");
    await expect(enqueueCoordinationResult(f.env, { ...pending, reviewApprovalId: null }, { deliveryId: "d1", result: "Early." })).rejects.toThrow("review");
    await expect(enqueueCoordinationResult(f.env, { ...pending, executionAvailable: true } as unknown as CoordinationReceipt, { deliveryId: "d1", result: "Early." })).rejects.toThrow("review");
    const approved = await ledger.approve(pending);
    expect(approved.reviewApprovalId).toBe("approval-proposal-one");
    const record = await enqueueCoordinationResult(f.env, approved, { deliveryId: "d1", result: "Reviewed and ready." });
    expect(record).toMatchObject({ deliveryId: "d1", state: "pending", deliveredMessageId: null, request: "Review the implementation.", targetActorId: "agent:reviewer", requestingActorId: "agent:writer" });
    const again = await enqueueCoordinationResult(f.env, approved, { deliveryId: "d1", result: "Reviewed and ready." });
    expect(again).toMatchObject({ state: "pending", resultDigest: record.resultDigest });
    await expect(enqueueCoordinationResult(f.env, approved, { deliveryId: "d1", result: "Changed." })).rejects.toThrow("conflict");
    await expect(enqueueCoordinationResult(f.env, approved, { deliveryId: "d2", result: "Reviewed and ready." })).rejects.toMatchObject({ status: 409 });
    await expect(enqueueCoordinationResult(f.env, approved, { deliveryId: "d1", result: "Too long ".repeat(600) })).rejects.toThrow();
    await expect(enqueueCoordinationResult(f.env, approved, { deliveryId: "d1", result: "x", approvalId: "forged" } as unknown as { deliveryId: string; result: string })).rejects.toThrow();
    expect(countMessages(f, "coord_reply_d1")).toBe(0);
  });

  it("delivers a human-visible result into the original room with a durable audit row", async () => {
    const f = fixture();
    const roomId = await room(f);
    const receipt = await approvedReceipt(f, roomId);
    await enqueueCoordinationResult(f.env, receipt, { deliveryId: "delivery-one", result: "Reviewed; no change requested." });
    const audit = await json<{ deliveries: Array<{ deliveryId: string; state: string }> }>(await f.send(`/rooms/${roomId}/coordination-deliveries`));
    expect(audit.deliveries).toEqual([expect.objectContaining({ deliveryId: "delivery-one", state: "pending" })]);
    const delivered = await json<{ delivery: { state: string; deliveredMessageId: string; deliveredAt: number; requestedByUserId: string } }>(
      await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "delivery-one" }),
    );
    expect(delivered.delivery).toMatchObject({ state: "delivered", deliveredMessageId: "coord_reply_delivery-one", requestedByUserId: "alice@example.test" });
    expect(delivered.delivery.deliveredAt).toEqual(expect.any(Number));
    const detail = await json<{ messages: Array<{ messageId: string; senderActorId: string; senderKind: string; body: string }> }>(await f.send(`/rooms/${roomId}`));
    const message = detail.messages.find((item) => item.messageId === "coord_reply_delivery-one");
    expect(message).toMatchObject({ senderActorId: "agent:reviewer", senderKind: "agent" });
    expect(message?.body).toContain("Coordination result · review only");
    expect(message?.body).toContain("Request: Review the implementation.");
    expect(message?.body).toContain("Result: Reviewed; no change requested.");
    expect(message?.body).not.toContain("Only this explicit shared context.");
    const repeated = await json<{ delivery: { deliveredMessageId: string } }>(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "delivery-one" }));
    expect(repeated.delivery.deliveredMessageId).toBe("coord_reply_delivery-one");
    expect(countMessages(f, "coord_reply_delivery-one")).toBe(1);
  });

  it("reserves the delivery message ID from human posts", async () => {
    const f = fixture();
    const roomId = await room(f);
    await enqueueCoordinationResult(f.env, await approvedReceipt(f, roomId), { deliveryId: "protected", result: "Reviewed." });
    expect(await f.send(`/rooms/${roomId}/messages`, "POST", {
      messageId: "coord_reply_protected", body: "Not the result.",
    })).toMatchObject({ status: 400 });
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "protected" })).toMatchObject({ status: 201 });
    expect(countMessages(f, "coord_reply_protected")).toBe(1);
  });

  it("rejects a malformed delivery ID with 400", async () => {
    const f = fixture();
    const roomId = await room(f);
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "has space" })).toMatchObject({ status: 400 });
  });

  it.each(["human tombstone", "agent row"])("does not mark a delivery complete on collision with an existing %s", async (occupant) => {
    const f = fixture();
    const roomId = await room(f);
    await enqueueCoordinationResult(f.env, await approvedReceipt(f, roomId), { deliveryId: "collision", result: "Reviewed." });
    const agent = occupant === "agent row";
    f.sqlite.prepare(
      `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at,deleted_at)
       VALUES ('coord_reply_collision','self-hosted','default',?,?,?,?,?,?,?)`,
    ).run(roomId, agent ? "bob@example.test" : "alice@example.test", agent ? "agent:reviewer" : "human:alice@example.test",
      agent ? "agent" : "human", agent ? "Not the result." : "", Date.now(), agent ? null : Date.now());
    const response = await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "collision" });
    expect(response).toMatchObject({ status: 409 });
    expect(await response?.json()).toMatchObject({ code: "coordination_delivery_message_conflict" });
    expect(countMessages(f, "coord_reply_collision")).toBe(1);
    expect(f.sqlite.prepare("SELECT state, delivered_message_id FROM employee_coordination_deliveries WHERE delivery_id='collision'").get())
      .toMatchObject({ state: "pending", delivered_message_id: null });
  });

  it("refuses another member, a foreign workspace row and any recipient override", async () => {
    const f = fixture();
    const roomId = await room(f);
    const receipt = await approvedReceipt(f, roomId);
    await enqueueCoordinationResult(f.env, receipt, { deliveryId: "delivery-one", result: "Reviewed." });
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "delivery-one", actorId: "agent:writer" })).toMatchObject({ status: 403 });
    authState.userId = "mallory@example.test";
    f.sqlite.prepare(
      `INSERT OR REPLACE INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
       VALUES (?,?,?,?,?,?,'human','member','active',?,NULL,?)`,
    ).run("self-hosted", "default", roomId, "mallory@example.test", "Mallory", "human:mallory@example.test", JSON.stringify(["room.read", "message.send"]), Date.now());
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "delivery-one" })).toMatchObject({ status: 403 });
    authState.userId = "alice@example.test";
    const overridden = await json<{ delivery: { roomId: string; targetActorId: string } }>(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", {
      deliveryId: "delivery-one", roomId: "another-room", targetActorId: "agent:analyst", requestedByUserId: "mallory@example.test",
    }));
    expect(overridden.delivery).toMatchObject({ roomId, targetActorId: "agent:reviewer" });
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "missing" })).toMatchObject({ status: 404 });
    f.sqlite.prepare(
      `INSERT INTO employee_coordination_deliveries (delivery_id,tenant_id,workspace_id,room_id,source_proposal_id,source_review_approval_id,requesting_actor_id,requesting_user_id,requesting_profile_version,target_actor_id,target_profile_version,requested_by_user_id,request_text,result_text,result_digest,state,created_at)
       VALUES ('foreign','self-hosted','other',?,?,?,?,?,1,?,1,?,?,?,?,'pending',?)`,
    ).run(roomId, "proposal-other", "approval-other", "agent:writer", "bob@example.test", "agent:reviewer", "alice@example.test", "Hidden.", "Also hidden.", "b".repeat(64), Date.now())
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "foreign" })).toMatchObject({ status: 404 });
  });

  it("writes nothing when the target employee left or the retained profile changed", async () => {
    const f = fixture();
    const roomId = await room(f);
    const leftReceipt = await approvedReceipt(f, roomId, "proposal-left");
    await enqueueCoordinationResult(f.env, leftReceipt, { deliveryId: "left-room", result: "Reviewed." });
    f.sqlite.prepare("UPDATE collaboration_memberships SET status='removed' WHERE room_id=? AND actor_id='agent:reviewer'").run(roomId);
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "left-room" })).toMatchObject({ status: 409 });
    expect(countMessages(f, "coord_reply_left-room")).toBe(0);

    const profileReceipt = await approvedReceipt(f, roomId, "proposal-profile");
    await enqueueCoordinationResult(f.env, profileReceipt, { deliveryId: "changed-profile", result: "Reviewed." });
    f.sqlite.prepare("UPDATE collaboration_memberships SET status='active',profile_version=2 WHERE room_id=? AND actor_id='agent:reviewer'").run(roomId);
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "changed-profile" })).toMatchObject({ status: 409 });
    expect(countMessages(f, "coord_reply_changed-profile")).toBe(0);

    const requesterReceipt = await approvedReceipt(f, roomId, "proposal-requester");
    await enqueueCoordinationResult(f.env, requesterReceipt, { deliveryId: "requester-left", result: "Reviewed." });
    f.sqlite.prepare("UPDATE collaboration_memberships SET profile_version=1 WHERE room_id=? AND actor_id='agent:reviewer'").run(roomId);
    f.sqlite.prepare("UPDATE collaboration_memberships SET status='removed' WHERE room_id=? AND actor_id='agent:writer'").run(roomId);
    expect(await f.send(`/rooms/${roomId}/coordination-deliveries`, "POST", { deliveryId: "requester-left" })).toMatchObject({ status: 409 });
    expect(countMessages(f, "coord_reply_requester-left")).toBe(0);
  });

  it("keeps the audit scoped to current room members and the delivered body bounded", async () => {
    const f = fixture();
    const roomId = await room(f);
    const receipt = await approvedReceipt(f, roomId);
    const result = "R".repeat(4_000);
    await enqueueCoordinationResult(f.env, receipt, { deliveryId: "bounded", result });
    expect(await deliverCoordinationResult(f.env, { tenantId: "self-hosted", workspaceId: "default", userId: "alice@example.test" }, roomId, "bounded")).toMatchObject({ ok: true });
    const body = f.sqlite.prepare("SELECT body FROM collaboration_messages WHERE message_id='coord_reply_bounded'").get()?.body as string;
    expect(body.length).toBeLessThanOrEqual(2_400);
    expect(await listCoordinationDeliveries(f.env, { tenantId: "self-hosted", workspaceId: "default", userId: "alice@example.test" }, roomId)).toHaveLength(1);
    expect(await listCoordinationDeliveries(f.env, { tenantId: "self-hosted", workspaceId: "default", userId: "mallory@example.test" }, roomId)).toEqual([]);
  });
});
