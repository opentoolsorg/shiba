/**
 * Human-visible delivery of an approved review-only coordination result into its
 * original room. A result row is written only by the trusted enqueue seam below,
 * never by a route. A person publishes a retained row into the room they already
 * belong to; nothing is inferred, forwarded, or sent outside Shiba.
 */
import { z } from "zod";
import type { CoordinationReceipt } from "./employee-coordination.js";
import { CollaborationStoreError, teamMemberSql, type CollaborationScope } from "./collaboration-store.js";
import type { Env } from "./env.js";

const id = z.string().regex(/^[A-Za-z0-9_.:@/-]{1,200}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const resultInputSchema = z.strictObject({ deliveryId: id, result: text(4_000) });

export const COORDINATION_REPLY_PREFIX = "coord_reply_";

export type CoordinationDeliveryState = "pending" | "delivered";

export interface CoordinationDeliveryRecord {
  deliveryId: string;
  tenantId: string;
  workspaceId: string;
  roomId: string;
  sourceProposalId: string;
  sourceReviewApprovalId: string;
  requestingActorId: string;
  requestingUserId: string;
  requestingProfileVersion: number;
  targetActorId: string;
  targetProfileVersion: number;
  requestedByUserId: string;
  request: string;
  result: string;
  resultDigest: string;
  state: CoordinationDeliveryState;
  createdAt: number;
  deliveredAt: number | null;
  deliveredMessageId: string | null;
}

export type CoordinationDeliveryOutcome =
  | { ok: true; delivery: CoordinationDeliveryRecord }
  | { ok: false; reason: "invalid_id" | "not_found" | "forbidden" | "source_changed" | "message_conflict" };

const BODY_LIMIT = 2_400;
const LIST_LIMIT = 100;

function rowRecord(row: Record<string, unknown>): CoordinationDeliveryRecord {
  return {
    deliveryId: String(row.delivery_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    roomId: String(row.room_id),
    sourceProposalId: String(row.source_proposal_id),
    sourceReviewApprovalId: String(row.source_review_approval_id),
    requestingActorId: String(row.requesting_actor_id),
    requestingUserId: String(row.requesting_user_id),
    requestingProfileVersion: Number(row.requesting_profile_version),
    targetActorId: String(row.target_actor_id),
    targetProfileVersion: Number(row.target_profile_version),
    requestedByUserId: String(row.requested_by_user_id),
    request: String(row.request_text),
    result: String(row.result_text),
    resultDigest: String(row.result_digest),
    state: row.state === "delivered" ? "delivered" : "pending",
    createdAt: Number(row.created_at),
    deliveredAt: row.delivered_at === null ? null : Number(row.delivered_at),
    deliveredMessageId: row.delivered_message_id === null ? null : String(row.delivered_message_id),
  };
}

function deliveryBody(delivery: Pick<CoordinationDeliveryRecord, "request" | "result" | "sourceProposalId">): string {
  return [
    "Coordination result · review only",
    `Request: ${delivery.request}`,
    `Result: ${delivery.result}`,
    `Reference: ${delivery.sourceProposalId}`,
  ].join("\n").slice(0, BODY_LIMIT);
}

async function sha256(value: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Trusted integration seam, never an HTTP handler. The receipt must be an
 * approved review-only decision and its original human is the only reader who
 * can publish it later. Production must not call this until the remaining
 * activation gates in docs/team-employee-coordination.md have separate approval.
 */
export async function enqueueCoordinationResult(
  env: Pick<Env, "AGENT_AUDIT">,
  receipt: CoordinationReceipt,
  input: z.infer<typeof resultInputSchema>,
): Promise<CoordinationDeliveryRecord> {
  const result = resultInputSchema.parse(input);
  if (receipt.status !== "approved_review_only" || receipt.executionAvailable !== false || !receipt.reviewApprovalId) {
    throw new Error("employee_coordination_delivery_review");
  }
  const proposal = receipt.proposal;
  const digest = await sha256(result.result);
  const record = {
    deliveryId: result.deliveryId,
    tenantId: proposal.scope.tenantId,
    workspaceId: proposal.scope.workspaceId,
    roomId: proposal.scope.roomId,
    sourceProposalId: proposal.proposalId,
    sourceReviewApprovalId: receipt.reviewApprovalId,
    requestingActorId: `agent:${proposal.callerEmployeeId}`,
    requestingUserId: proposal.originalHumanUserId,
    requestingProfileVersion: proposal.callerProfileVersion,
    targetActorId: `agent:${proposal.targetEmployeeId}`,
    targetProfileVersion: proposal.targetProfileVersion,
    requestedByUserId: proposal.originalHumanUserId,
    request: proposal.task,
    result: result.result,
    resultDigest: digest,
    createdAt: Date.now(),
  };
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO employee_coordination_deliveries (delivery_id,tenant_id,workspace_id,room_id,source_proposal_id,source_review_approval_id,requesting_actor_id,requesting_user_id,requesting_profile_version,target_actor_id,target_profile_version,requested_by_user_id,request_text,result_text,result_digest,state,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?)
     ON CONFLICT(delivery_id) DO NOTHING
     ON CONFLICT(tenant_id,workspace_id,room_id,source_proposal_id) DO NOTHING`,
  ).bind(
    record.deliveryId, record.tenantId, record.workspaceId, record.roomId,
    record.sourceProposalId, record.sourceReviewApprovalId,
    record.requestingActorId, record.requestingUserId, record.requestingProfileVersion,
    record.targetActorId, record.targetProfileVersion, record.requestedByUserId,
    record.request, record.result, record.resultDigest, record.createdAt,
  ).run();
  const retained = await readDelivery(env, record.tenantId, record.workspaceId, record.roomId, record.deliveryId);
  if (!retained || retained.sourceReviewApprovalId !== record.sourceReviewApprovalId ||
    retained.sourceProposalId !== record.sourceProposalId || retained.resultDigest !== record.resultDigest ||
    retained.request !== record.request) {
    throw new CollaborationStoreError("Coordination delivery conflict.", 409);
  }
  return retained;
}

async function readDelivery(
  env: Pick<Env, "AGENT_AUDIT">,
  tenantId: string,
  workspaceId: string,
  roomId: string,
  deliveryId: string,
): Promise<CoordinationDeliveryRecord | null> {
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM employee_coordination_deliveries WHERE tenant_id=? AND workspace_id=? AND room_id=? AND delivery_id=?",
  ).bind(tenantId, workspaceId, roomId, deliveryId).first<Record<string, unknown>>();
  return row ? rowRecord(row) : null;
}

/** Room members read the retained audit rows; the original room is the only audience. */
export async function listCoordinationDeliveries(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
): Promise<CoordinationDeliveryRecord[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT d.* FROM employee_coordination_deliveries d
     WHERE d.tenant_id=? AND d.workspace_id=? AND d.room_id=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships reader
         WHERE reader.tenant_id=d.tenant_id AND reader.workspace_id=d.workspace_id AND reader.room_id=d.room_id
           AND reader.user_id=? AND reader.actor_kind='human' AND reader.status='active' AND ${teamMemberSql(scope, "reader")})
     ORDER BY d.created_at DESC, d.delivery_id DESC LIMIT ?`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, scope.userId, LIST_LIMIT).all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowRecord);
}

function membershipSql(alias: string, scope: CollaborationScope): string {
  return `${teamMemberSql(scope, alias)}`.trim();
}

/**
 * Publish one retained result into the room it was recorded for. The requesting
 * human, both employees and the room itself are rechecked inside the committing
 * batch, so a removed member, changed profile or revoked result writes nothing.
 */
export async function deliverCoordinationResult(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  deliveryIdInput: unknown,
  now = Date.now(),
): Promise<CoordinationDeliveryOutcome> {
  const parsed = id.safeParse(deliveryIdInput);
  if (!parsed.success) return { ok: false, reason: "invalid_id" };
  const deliveryId = parsed.data;
  const retained = await readDelivery(env, scope.tenantId, scope.workspaceId, roomId, deliveryId);
  if (!retained) return { ok: false, reason: "not_found" };
  if (retained.requestedByUserId !== scope.userId) return { ok: false, reason: "forbidden" };
  if (retained.state === "delivered") return { ok: true, delivery: retained };
  const messageId = `${COORDINATION_REPLY_PREFIX}${deliveryId}`;
  const humanActorId = `human:${scope.userId}`;
  const current = `d.state='pending' AND d.requested_by_user_id=?
    AND EXISTS (SELECT 1 FROM collaboration_rooms room WHERE room.tenant_id=d.tenant_id AND room.workspace_id=d.workspace_id AND room.room_id=d.room_id)
    AND EXISTS (SELECT 1 FROM collaboration_memberships reader
      WHERE reader.tenant_id=d.tenant_id AND reader.workspace_id=d.workspace_id AND reader.room_id=d.room_id
        AND reader.user_id=? AND reader.actor_id=? AND reader.actor_kind='human' AND reader.status='active'
        AND EXISTS (SELECT 1 FROM json_each(reader.capabilities_json) capability WHERE capability.value='message.send')
        AND ${membershipSql("reader", scope)})
    AND EXISTS (SELECT 1 FROM collaboration_memberships requester
      WHERE requester.tenant_id=d.tenant_id AND requester.workspace_id=d.workspace_id AND requester.room_id=d.room_id
        AND requester.actor_id=d.requesting_actor_id AND requester.actor_kind='agent' AND requester.status='active'
        AND requester.profile_version=d.requesting_profile_version AND ${membershipSql("requester", scope)})
    AND EXISTS (SELECT 1 FROM collaboration_memberships target
      WHERE target.tenant_id=d.tenant_id AND target.workspace_id=d.workspace_id AND target.room_id=d.room_id
        AND target.actor_id=d.target_actor_id AND target.actor_kind='agent' AND target.status='active'
        AND target.profile_version=d.target_profile_version AND ${membershipSql("target", scope)})`;
  const insert = env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,profile_version,created_at)
     SELECT ?,d.tenant_id,d.workspace_id,d.room_id,target.user_id,target.actor_id,'agent',?,d.target_profile_version,?
     FROM employee_coordination_deliveries d
     JOIN collaboration_memberships target
       ON target.tenant_id=d.tenant_id AND target.workspace_id=d.workspace_id AND target.room_id=d.room_id
       AND target.actor_id=d.target_actor_id
     WHERE d.delivery_id=? AND d.tenant_id=? AND d.workspace_id=? AND d.room_id=? AND ${current}
     ON CONFLICT(tenant_id,workspace_id,message_id) DO NOTHING`,
  ).bind(
    messageId, deliveryBody(retained), now, deliveryId, scope.tenantId, scope.workspaceId, roomId,
    scope.userId, scope.userId, humanActorId,
  );
  const mark = env.AGENT_AUDIT.prepare(
    `UPDATE employee_coordination_deliveries SET state='delivered',delivered_at=?,delivered_message_id=?
     WHERE tenant_id=? AND workspace_id=? AND room_id=? AND delivery_id=? AND state='pending' AND changes()=1`,
  ).bind(now, messageId, scope.tenantId, scope.workspaceId, roomId, deliveryId);
  await env.AGENT_AUDIT.batch([insert, mark]);
  const saved = await readDelivery(env, scope.tenantId, scope.workspaceId, roomId, deliveryId);
  if (saved?.state === "delivered" && saved.deliveredMessageId === messageId) return { ok: true, delivery: saved };
  if (saved?.requestedByUserId !== scope.userId) return { ok: false, reason: "forbidden" };
  const occupied = await env.AGENT_AUDIT.prepare(
    "SELECT 1 FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND message_id=?",
  ).bind(scope.tenantId, scope.workspaceId, messageId).first();
  return { ok: false, reason: occupied ? "message_conflict" : "source_changed" };
}
