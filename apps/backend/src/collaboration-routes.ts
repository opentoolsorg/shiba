import {
  authorizeCollaborationAction,
  isTeamWorkspaceId,
  type CollaborationActor,
  type CollaborationHandoffEnvelope,
  type CollaborationMembership,
  type CollaborationRoom,
  type PersonalExecutionSnapshot,
  childHandoffLineage,
  MAX_HANDOFF_BUDGET,
  executionTargetIssue,
  executionTargetSchema,
  validateCollaborationHandoff,
  validateCollaborationMessage,
  validateHandoffCancellation,
} from "@shiba/shared";
import { getAgentByName } from "agents/routing";
import { randomHex } from "./mailbox-store.js";
import { collaborationExecutorIdentity, mintCollaborationExecutor } from "./collaboration-executor.js";
import {
  addCollaborationMember,
  canManageCollaborationRoom,
  collaborationEmployeeOrgId,
  isCollaborationWorkspaceMember,
  type CollaborationHandoffRow,
  type CollaborationScope,
  CollaborationStoreError,
  approveCollaborationSlackDeliveryIntent,
  cancelCollaborationHandoff,
  cancelCreatedCollaborationHandoff,
  createCollaborationSlackDeliveryIntent,
  createCollaborationSlackLink,
  createChildCollaborationHandoff,
  createCollaborationMessage,
  createCollaborationRoom,
  createRootCollaborationHandoff,
  getActiveCollaborationMembership,
  getCollaborationHandoff,
  getCollaborationMembership,
  readCollaborationRoomAccess,
  humanActorId,
  createCollaborationAgentReply,
  deleteOwnCollaborationMessage,
  editOwnCollaborationMessage,
  type OwnMessageChange,
  linkCollaborationHandoffRun,
  pinCollaborationHandoffExecutor,
  listCollaborationHandoffs,
  listCollaborationHandoffsForRoot,
  listCollaborationMemberships,
  listCollaborationMessages,
  listCollaborationMessagePage,
  parseCollaborationMessageCursor,
  COLLAB_MESSAGE_LIMIT,
  COLLAB_MESSAGE_PAGE_DEFAULT,
  COLLAB_MESSAGE_PAGE_MAX,
  listCollaborationRooms,
  listCollaborationSlackDeliveryIntents,
  listCollaborationSlackLinks,
  listCollaborationSlackSources,
  filterSlackAudienceAuthorizedRooms,
  isCollaborationSlackRoomAudienceAuthorized,
  removeCollaborationMember,
  revokeCollaborationSlackLink,
} from "./collaboration-store.js";
import { getCustomAgentVersion } from "./custom-agents-store.js";
import { employeeAccessDenial, resolveEmployeeAccess } from "./governance/employee-access.js";
import { deliverApprovedSlackRoomIntent, type SlackRoomOutboxDeps } from "./slack-room-outbox.js";
import { isApprover, parseApproverAllowlist } from "./slack-approval.js";
import type { Env } from "./env.js";
import { resolveTeamCollaborationScope } from "./team-collaboration-scope.js";
import { resolveRequestIdentity } from "./request-auth.js";
import { queueCollaborationRun } from "./runs-routes.js";
import { refuseRestrictedEmployeeRun } from "./team-member-auth.js";
import { hasEmployeeRunToolGrants, isSupportedEmployeeToolScope, resolveEmployeeRunToolContext } from "./employee-run-tools.js";
import { signInternalRequest } from "./edge-identity.js";
import { readOrchestratorApproval } from "./agents/orchestrator-operations.js";
import { bindCollaborationContextApproval, freezeCollaborationContext, isCollaborationContextCurrent, prepareCollaborationEmployeeContext, prepareCollaborationHumanAssignment, readCollaborationHumanAssignment } from "./collaboration-context.js";
import { consumeSlackCoworkerSubmission, bindSlackCoworkerApproval } from "./slack-coworker-execution.js";
import { createCollaborationMemory, listCollaborationMemory, revokeCollaborationMemory } from "./collaboration-memory.js";
import { resolvePersonalExecutionOwner, resolvePersonalExecutionGrant } from "./personal-execution-store.js";
import { parseAgentResult } from "./opencode-input.js";
import { redactSecrets } from "./security.js";
import {
  attachMessageV2Metadata,
} from "./collaboration-mentions.js";
import { coordinateHumanMessage } from "./collaboration-router.js";
import { cancelHandoffReturn } from "./collaboration-handoff-return.js";
import {
  CollabV2StoreError,
  createChannel,
  ensureCollabV2Migrated,
  joinChannel,
  latestCollaborationMessageSeq,
  leaveChannel,
  listPublicChannels,
  listRoomPresence,
  listRoomsByKind,
  openDm,
  setRoomArchived,
  touchRoomPresence,
} from "./collaboration-v2-store.js";
import {
  type CollabMessageMarks,
  followThread,
  listMessageMarks,
  listSavedMessages,
  pinMessage,
  saveMessage,
  removeReaction,
  toggleReaction,
  unfollowThread,
  unpinMessage,
  unsaveMessage,
  upsertReadCursor,
} from "./collaboration-engagement-store.js";
import { getTaskThread, listRoomTasks, openTaskThread, postTaskReply } from "./collaboration-task-threads.js";
import { COORDINATION_REPLY_PREFIX, deliverCoordinationResult, listCoordinationDeliveries } from "./employee-coordination-delivery.js";
import { log } from "./obs/log.js";

const PREFIX = "/api/collaboration";
const BODY_LIMIT = 16 * 1024;
const MAX_MESSAGE_LENGTH = 5_000;
/** The longest reaction name that the Slack mirror accepts. */
const MAX_EMOJI_LENGTH = 100;

export interface CollaborationRouteDeps {
  /** Testable intent sink; production records intents and never calls Slack. */
  onSlackDeliveryIntent?: (intent: {
    intentId: string;
    roomId: string;
    linkId: string;
    messageId: string;
    channelId: string;
    threadTs: string;
  }) => Promise<void>;
  slackOutbox?: SlackRoomOutboxDeps;
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function bodyObject(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > BODY_LIMIT)) {
    throw new CollaborationStoreError("Request body is too large.", 413);
  }
  if (!request.body) throw new CollaborationStoreError("Request body is required.");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(BODY_LIMIT);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.length > BODY_LIMIT)
        throw new CollaborationStoreError("Request body is too large.", 413);
      bytes.set(part.value, used);
      used += part.value.length;
    }
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder().decode(bytes.subarray(0, used)));
    } catch {
      throw new CollaborationStoreError("Request body must be a JSON object.");
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new CollaborationStoreError("Request body must be a JSON object.");
    }
    return value as Record<string, unknown>;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function scopeFor(userId: string, current: CollaborationScope): CollaborationScope {
  return {
    tenantId: current.tenantId,
    workspaceId: current.workspaceId,
    userId: userId.trim().toLowerCase(),
  };
}

/** Legacy rows are mapped only after the exact approval/handoff is found, never by guessing casing. */
async function handoffExecutor(
  env: Env,
  handoff: CollaborationHandoffRow,
  authenticatedUserId: string,
): Promise<string | null> {
  // Explicit team runs never probe an owner/base DO, including unpinned historical rows.
  if (isTeamWorkspaceId(handoff.workspaceId) || handoff.executorAgentName) return collaborationExecutorIdentity(handoff)?.agentName ?? null;
  if (!handoff.approvalId || !handoff.runId) return null;
  const candidates = new Set([handoff.senderUserId]);
  if (authenticatedUserId.trim().toLowerCase() === handoff.senderUserId) candidates.add(authenticatedUserId);
  const matches: string[] = [];
  for (const name of candidates) {
    const stub = await getAgentByName(env.WorkOrchestrator, name);
    const read = await readOrchestratorApproval(stub, handoff.approvalId);
    if (read.status === "unavailable") continue;
    const approval = read.status === "found" ? read.approval : undefined;
    if (approval && approval.collaborationHandoffId !== handoff.handoffId) continue;
    const runResponse = await stub.fetch(`https://internal/api/runs/${encodeURIComponent(handoff.runId)}`);
    if (runResponse.ok) {
      const { run } = await runResponse.json() as { run?: { runId?: string; collaborationHandoffId?: string; approval?: { approvalId?: string } } };
      if (run?.runId !== handoff.runId || run.collaborationHandoffId !== handoff.handoffId || run.approval?.approvalId !== handoff.approvalId) continue;
    } else if (runResponse.status !== 404 || !approval) continue;
    matches.push(name);
  }
  const name = matches[0];
  if (matches.length !== 1 || !name) return null;
  return await pinCollaborationHandoffExecutor(env, handoff, handoff.handoffId, name) ? name : null;
}

async function cancelLinkedHandoffExecutors(
  env: Env,
  handoffs: readonly CollaborationHandoffRow[],
  authenticatedUserId: string,
): Promise<{ executorCancellationPending: boolean; outcomeUnknown: boolean }> {
  let executorCancellationPending = false;
  let outcomeUnknown = false;
  for (const item of handoffs) {
    if (!item.approvalId && !item.runId) continue;
    try {
      const executor = await handoffExecutor(env, item, authenticatedUserId);
      if (!executor) { executorCancellationPending = true; continue; }
      const stub = await getAgentByName(env.WorkOrchestrator, executor);
      const internal = new Request("https://internal/internal/collaboration-handoff-cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handoffId: item.handoffId }),
      });
      await signInternalRequest(internal, env);
      const response = await stub.fetch(internal);
      if (!response.ok) executorCancellationPending = true;
      const body = (await response.json().catch(() => ({}))) as {
        executorCancellationPending?: boolean;
        outcomeUnknown?: boolean;
      };
      if (body.executorCancellationPending) executorCancellationPending = true;
      if (body.outcomeUnknown) outcomeUnknown = true;
    } catch {
      executorCancellationPending = true;
    }
  }
  return { executorCancellationPending, outcomeUnknown };
}

async function collectHandoffsForRoots(
  env: Env,
  scope: CollaborationScope,
  roomId: string,
  rootIds: readonly string[],
): Promise<CollaborationHandoffRow[]> {
  const handoffs: CollaborationHandoffRow[] = [];
  for (const rootId of new Set(rootIds)) {
    handoffs.push(...await listCollaborationHandoffsForRoot(env, scope, roomId, rootId));
  }
  return handoffs;
}

function actorFor(
  scope: CollaborationScope,
  kind: "human" | "agent",
  actorId: string,
): CollaborationActor {
  return {
    kind,
    actorId,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    userId: scope.userId,
  };
}

function roomFor(row: {
  roomId: string;
  tenantId: string;
  workspaceId: string;
  visibility: "private" | "shared";
}): CollaborationRoom {
  return {
    roomId: row.roomId,
    tenantId: row.tenantId,
    workspaceId: row.workspaceId,
    visibility: row.visibility,
  };
}

function membershipFor(
  row: Awaited<ReturnType<typeof getCollaborationMembership>>,
): CollaborationMembership | undefined {
  if (row?.status !== "active") return undefined;
  return {
    roomId: row.roomId,
    tenantId: row.tenantId,
    workspaceId: row.workspaceId,
    userId: row.userId,
    actorId: row.actorId,
    actorKind: row.actorKind,
    role: row.role,
    status: row.status,
    capabilities: row.capabilities,
  };
}

async function isSyncDmMirrorRoom(env: Env, scope: CollaborationScope, roomId: string): Promise<boolean> {
  return Boolean(await env.AGENT_AUDIT.prepare(
    "SELECT 1 AS mirror FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND room_id=? LIMIT 1",
  ).bind(scope.tenantId, scope.workspaceId, roomId).first());
}

async function authorizeRoomAction(
  env: Env,
  scope: CollaborationScope,
  roomId: string,
  actorId: string,
  action:
    | "room.read"
    | "message.send"
    | "handoff.create"
    | "task.cancel"
    | "approval.decide"
    | "membership.manage",
) {
  const { workspaceMember, room, membership: memberRow, audienceAuthorized } = await readCollaborationRoomAccess(env, scope, roomId, actorId);
  if (!workspaceMember || !room) return { response: json({ error: "Room not found." }, 404) } as const;
  const actor = memberRow
    ? actorFor(scope, memberRow.actorKind, memberRow.actorId)
    : actorFor(scope, "human", actorId);
  const result = authorizeCollaborationAction(
    { ...scope, actor },
    roomFor(room),
    membershipFor(memberRow),
    action,
  );
  if (!result.allowed)
    return { response: json({ error: "Forbidden.", reason: result.reason }, 403) } as const;
  if (!memberRow) return { response: json({ error: "Forbidden." }, 403) } as const;
  if (action !== "membership.manage" && action !== "task.cancel" && !audienceAuthorized) {
    return { response: json({ error: "The room's retained Slack source grant is no longer valid." }, 403) } as const;
  }
  return { room, membership: memberRow } as const;
}

function envelopeForHandoff(row: CollaborationHandoffRow): CollaborationHandoffEnvelope {
  return {
    kind: "handoff",
    handoffId: row.handoffId,
    tenantId: row.tenantId,
    workspaceId: row.workspaceId,
    roomId: row.roomId,
    taskId: row.taskId,
    sender: {
      kind: row.senderActorId.startsWith("agent:") ? "agent" : "human",
      actorId: row.senderActorId,
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      userId: row.senderUserId,
    },
    recipient: {
      kind: row.recipientActorId.startsWith("agent:") ? "agent" : "human",
      actorId: row.recipientActorId,
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      userId: row.recipientUserId,
    },
    createdAt: row.createdAt,
    lineage: {
      rootHandoffId: row.rootHandoffId,
      parentHandoffId: row.parentHandoffId,
      depth: row.depth,
      ancestorHandoffIds: row.ancestorHandoffIds,
    },
    remainingBudget: row.remainingBudget,
    grantedCapabilities: row.grantedCapabilities,
    ...(row.profileVersion !== null ? { profileVersion: row.profileVersion } : {}),
  };
}

const MIRROR_PROVIDER_LABEL = { slack: "Slack", teams: "Teams" } as const;

function refuseOwnMessageChange(change: Extract<OwnMessageChange, { ok: false }>): Response {
  switch (change.reason) {
    case "not-found": return json({ error: "Message not found." }, 404);
    case "not-author": return json({ error: "Only your own message can be changed.", code: "not-author" }, 403);
    case "mirrored": {
      const label = change.provider ? MIRROR_PROVIDER_LABEL[change.provider] : "another app";
      return json({ error: `This message is from ${label}. It can't be changed here.`, code: "mirrored", provider: change.provider ?? null }, 403);
    }
    case "not-text": return json({ error: "Only plain text messages can be edited.", code: "not-editable" }, 403);
    case "not-editable": return json({ error: "Cards, run results and shared artifacts can't be changed here.", code: "not-editable" }, 403);
    case "deleted": return json({ error: "This message was deleted.", code: "deleted" }, 409);
  }
}

function invalidBody(message: string): Response {
  return json({ error: message }, 400);
}

async function withMessageAttachments<T extends { messageId: string }>(
  env: Env,
  scope: CollaborationScope,
  roomId: string,
  messages: T[],
): Promise<Array<T & { attachments: Array<Record<string, unknown>> }>> {
  const attachmentsByMessage = new Map<string, Array<Record<string, unknown>>>();
  if (messages.length) {
    const rows = await env.AGENT_AUDIT.prepare(
      `SELECT attachment_id,message_id,direction,file_name,mime,size_bytes,status,error,created_at FROM sync_attachments
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND status<>'deleted' AND message_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at LIMIT 1000`,
    ).bind(scope.tenantId, scope.workspaceId, roomId, JSON.stringify(messages.map((message) => message.messageId))).all<Record<string, unknown>>();
    for (const row of rows.results ?? []) {
      const key = String(row.message_id);
      const list = attachmentsByMessage.get(key) ?? [];
      list.push({
        attachmentId: String(row.attachment_id), direction: String(row.direction), fileName: String(row.file_name),
        mime: String(row.mime), sizeBytes: Number(row.size_bytes), status: String(row.status), error: row.error ? String(row.error) : null,
        downloadUrl: row.status === "mirrored" ? `/api/collaboration/attachments/${encodeURIComponent(String(row.attachment_id))}/content` : null,
      });
      attachmentsByMessage.set(key, list);
    }
  }
  return messages.map((message) => ({ ...message, attachments: attachmentsByMessage.get(message.messageId) ?? [] }));
}

/** Adds the attachments, reactions and pin of each message. The two reads run at the same time. */
async function withMessageDetails<T extends { messageId: string; deletedAt?: number | null }>(
  env: Env,
  scope: CollaborationScope,
  roomId: string,
  messages: T[],
): Promise<Array<T & CollabMessageMarks>> {
  const [attached, marks] = await Promise.all([
    withMessageAttachments(env, scope, roomId, messages),
    listMessageMarks(env, scope, roomId, messages.flatMap((message) => message.deletedAt ? [] : [message.messageId])),
  ]);
  return attached.map((message) => ({ ...message, ...marks.get(message.messageId) }));
}

/** Internal Shiba task rooms. Identity and workspace scope are derived server-side. */
export async function handleCollaboration(
  request: Request,
  env: Env,
  deps: CollaborationRouteDeps = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return null;
  const { userId: resolvedUserId, authorized } = await resolveRequestIdentity(request, env);
  if (!authorized)
    return json({ error: "Authentication required." }, 401);
  if (!resolvedUserId?.trim()) return json({ error: "Authenticated user required." }, 401);
  if (!env.AGENT_AUDIT) return json({ error: "Collaboration storage is unavailable." }, 503);
  let resolvedScope: CollaborationScope | null;
  try { resolvedScope = await resolveTeamCollaborationScope(request, env); }
  catch { return json({ error: "Collaboration scope is unavailable." }, 503); }
  if (!resolvedScope) return json({ error: "Workspace not found." }, 404);
  const scope = resolvedScope;
  if (
    request.method !== "GET" &&
    request.method !== "HEAD" &&
    (request.headers.get("origin") !== url.origin ||
      request.headers.get("sec-fetch-site") === "cross-site")
  ) {
    return json({ error: "Same-origin request required." }, 403);
  }
  const path = url.pathname
    .slice(PREFIX.length)
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return "";
      }
    });
  if (path.some((part) => !part)) return invalidBody("Invalid path.");

  try {
    if (path.length === 3 && path[0] === "attachments" && path[2] === "content" && request.method === "GET") {
      const row = await env.AGENT_AUDIT.prepare(
        "SELECT * FROM sync_attachments WHERE tenant_id=? AND workspace_id=? AND attachment_id=?",
      ).bind(scope.tenantId, scope.workspaceId, path[1] ?? "").first<Record<string, unknown>>();
      if (!row || !row.r2_key || row.status !== "mirrored") return json({ error: "Attachment not found." }, 404);
      const access = await authorizeRoomAction(env, scope, String(row.room_id), humanActorId(scope.userId), "room.read");
      if ("response" in access && access.response) return access.response;
      const bucket = env.ATTACHMENTS ?? env.FILES ?? env.ARTIFACTS;
      if (!bucket) return json({ error: "Attachment storage is unavailable." }, 503);
      const object = await bucket.get(String(row.r2_key));
      if (!object) return json({ error: "Attachment bytes are unavailable." }, 404);
      const filename = String(row.file_name ?? "attachment").replace(/[\/"]/g, "_").slice(0, 180) || "attachment";
      return new Response(object.body, {
        headers: {
          "content-type": String(row.mime ?? "application/octet-stream"),
          "content-disposition": `attachment; filename="${filename}"`,
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }

    if (path.length === 2 && path[0] === "channels" && path[1] === "public" && request.method === "GET") {
      return json({ channels: await listPublicChannels(env, scope) });
    }

    if (path.length === 1 && path[0] === "channels" && request.method === "POST") {
      const body = await bodyObject(request);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > 120) return invalidBody("Channel title is required.");
      const channel = await createChannel(env, scope, {
        roomId: `chn_${randomHex(10)}`,
        title,
        topic: typeof body.topic === "string" ? body.topic.slice(0, 240) : undefined,
        isPrivate: body.isPrivate === true,
        createdAt: Date.now(),
      });
      return json({ channel }, 201);
    }

    if (path.length === 3 && path[0] === "channels" && path[2] === "join" && request.method === "POST") {
      const joined = await joinChannel(env, scope, path[1]!, Date.now());
      if (!joined) return json({ error: "Already a channel member." }, 409);
      return json({ joined: true }, 201);
    }

    if (path.length === 3 && path[0] === "channels" && path[2] === "leave" && request.method === "POST") {
      const left = await leaveChannel(env, scope, path[1]!, Date.now());
      if (!left) return json({ error: "Cannot leave this channel." }, 409);
      return json({ left: true });
    }

    if (path.length === 1 && path[0] === "dms" && request.method === "POST") {
      const body = await bodyObject(request);
      if (typeof body.userId !== "string" || !body.userId.trim()) {
        return invalidBody("Peer userId is required.");
      }
      const dm = await openDm(env, scope, body.userId.trim().toLowerCase(), Date.now());
      return json({ dm }, 201);
    }

    if (path.length === 1 && path[0] === "saved" && request.method === "GET") {
      return json({ saved: await listSavedMessages(env, scope) });
    }
    if (path.length === 1 && path[0] === "reactions" && request.method === "POST") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const messageId = typeof body.messageId === "string" ? body.messageId : "";
      const emoji = typeof body.emoji === "string" ? body.emoji.trim() : "";
      if (!roomId || !messageId || !emoji) return invalidBody("roomId, messageId and emoji are required.");
      if (emoji.length > MAX_EMOJI_LENGTH) return invalidBody(`emoji must be 1–${MAX_EMOJI_LENGTH} characters.`);
      const result = await toggleReaction(env, scope, { roomId, messageId, emoji, createdAt: Date.now() });
      await (await import("./sync-outbound-hooks.js")).queueSyncOutboundOperationsForMutation(env, {
        tenantId: scope.tenantId, workspaceId: scope.workspaceId, roomId, messageId,
        senderUserId: scope.userId, kind: result.added ? "reaction_add" : "reaction_remove", emoji, now: Date.now(),
      }).catch(() => undefined);
      return json({ roomId, ...result }, result.added ? 201 : 200);
    }
    if (path.length === 1 && path[0] === "reactions" && request.method === "DELETE") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const messageId = typeof body.messageId === "string" ? body.messageId : "";
      const emoji = typeof body.emoji === "string" ? body.emoji.trim() : "";
      if (!roomId || !messageId || !emoji) return invalidBody("roomId, messageId and emoji are required.");
      const result = await removeReaction(env, scope, { roomId, messageId, emoji });
      if (result.removed) await (await import("./sync-outbound-hooks.js")).queueSyncOutboundOperationsForMutation(env, {
        tenantId: scope.tenantId, workspaceId: scope.workspaceId, roomId, messageId,
        senderUserId: scope.userId, kind: "reaction_remove", emoji, now: Date.now(),
      }).catch(() => undefined);
      return json({ roomId, removed: result.removed });
    }
    if (path.length === 1 && path[0] === "pins" && request.method === "POST") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const messageId = typeof body.messageId === "string" ? body.messageId : "";
      if (!roomId || !messageId) return invalidBody("roomId and messageId are required.");
      await pinMessage(env, scope, roomId, messageId, Date.now());
      return json({ roomId, pinned: true }, 201);
    }
    if (path.length === 1 && path[0] === "pins" && request.method === "DELETE") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const messageId = typeof body.messageId === "string" ? body.messageId : "";
      if (!roomId || !messageId) return invalidBody("roomId and messageId are required.");
      const unpinned = await unpinMessage(env, scope, roomId, messageId);
      if (!unpinned) return json({ error: "Pin not found." }, 404);
      return json({ roomId, unpinned: true });
    }
    if (path.length === 1 && path[0] === "saved" && request.method === "POST") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const messageId = typeof body.messageId === "string" ? body.messageId : "";
      if (!roomId || !messageId) return invalidBody("roomId and messageId are required.");
      await saveMessage(env, scope, roomId, messageId, Date.now());
      return json({ saved: true }, 201);
    }
    if (path.length === 1 && path[0] === "saved" && request.method === "DELETE") {
      const body = await bodyObject(request);
      const messageId = typeof body.messageId === "string" ? body.messageId : "";
      if (!messageId) return invalidBody("messageId is required.");
      const removed = await unsaveMessage(env, scope, messageId);
      if (!removed) return json({ error: "Saved message not found." }, 404);
      return json({ removed: true });
    }
    if (path.length === 1 && path[0] === "follows" && request.method === "POST") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const threadRootMessageId = typeof body.threadRootMessageId === "string" ? body.threadRootMessageId : "";
      if (!roomId || !threadRootMessageId) return invalidBody("roomId and threadRootMessageId are required.");
      await followThread(env, scope, roomId, threadRootMessageId, Date.now());
      return json({ following: true }, 201);
    }
    if (path.length === 1 && path[0] === "follows" && request.method === "DELETE") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const threadRootMessageId = typeof body.threadRootMessageId === "string" ? body.threadRootMessageId : "";
      if (!roomId || !threadRootMessageId) return invalidBody("roomId and threadRootMessageId are required.");
      const removed = await unfollowThread(env, scope, roomId, threadRootMessageId);
      if (!removed) return json({ error: "Thread follow not found." }, 404);
      return json({ removed: true });
    }
    if (path.length === 1 && path[0] === "read-cursors" && request.method === "PUT") {
      const body = await bodyObject(request);
      const roomId = typeof body.roomId === "string" ? body.roomId : "";
      const lastReadSeq = Number(body.lastReadSeq);
      if (!roomId || !Number.isSafeInteger(lastReadSeq) || lastReadSeq < 0) {
        return invalidBody("roomId and lastReadSeq are required.");
      }
      await upsertReadCursor(env, scope, {
        roomId,
        lastReadSeq,
        threadRootMessageId: typeof body.threadRootMessageId === "string" ? body.threadRootMessageId : undefined,
        updatedAt: Date.now(),
      });
      return json({ updated: true });
    }

    if (path.length === 3 && path[0] === "rooms" && path[2] === "presence" && request.method === "GET") {
      return json({ presence: await listRoomPresence(env, scope, path[1]!) });
    }
    if (path.length === 3 && path[0] === "rooms" && path[2] === "presence" && request.method === "POST") {
      const body = await bodyObject(request);
      const state = body.state === "away" || body.state === "working" ? body.state : "online";
      await touchRoomPresence(env, scope, path[1]!, state);
      return json({ updated: true });
    }

    if (path.length === 4 && path[0] === "rooms" && path[2] === "tasks" && request.method === "GET") {
      const task = await getTaskThread(env, scope, path[1]!, path[3]!);
      if (!task) return json({ error: "Task thread not found." }, 404);
      return json({ task });
    }

    if (path.length === 3 && path[0] === "rooms" && path[2] === "tasks" && request.method === "GET") {
      return json({ tasks: await listRoomTasks(env, scope, path[1]!) });
    }

    if (path.length === 3 && path[0] === "rooms" && path[2] === "tasks" && request.method === "POST") {
      const body = await bodyObject(request);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) return invalidBody("Task title is required.");
      const task = await openTaskThread(env, scope, {
        roomId: path[1]!,
        title,
        ownerActorId: typeof body.ownerActorId === "string" ? body.ownerActorId : undefined,
        createdAt: Date.now(),
      });
      return json({ task }, 201);
    }

    if (path.length === 5 && path[0] === "rooms" && path[2] === "tasks" && path[4] === "replies" && request.method === "POST") {
      const body = await bodyObject(request);
      const text = typeof body.body === "string" ? body.body.trim() : "";
      const role = body.role === "progress" || body.role === "result" || body.role === "handoff" || body.role === "approval"
        ? body.role
        : "progress";
      if (!text) return invalidBody("Reply body is required.");
      const reply = await postTaskReply(env, scope, {
        roomId: path[1]!,
        taskId: path[3]!,
        body: text,
        role,
        assigneeActorId: typeof body.assigneeActorId === "string" ? body.assigneeActorId : undefined,
        createdAt: Date.now(),
      });
      return json({ reply }, 201);
    }

    if (path.length === 3 && path[0] === "rooms" && path[2] === "archive" && (request.method === "POST" || request.method === "DELETE")) {
      const archivedAt = await setRoomArchived(env, scope, path[1]!, request.method === "POST", Date.now());
      return json({ roomId: path[1], archivedAt });
    }

    if (path.length === 1 && path[0] === "rooms" && request.method === "GET" && url.searchParams.has("kind")) {
      const kind = url.searchParams.get("kind");
      if (kind !== "room" && kind !== "channel" && kind !== "dm") {
        return invalidBody("kind must be room, channel or dm.");
      }
      await ensureCollabV2Migrated(env);
      return json({
        rooms: await listRoomsByKind(env, scope, kind, {
          includeArchived: url.searchParams.get("includeArchived") === "1",
        }),
      });
    }

    if (path.length === 1 && path[0] === "rooms" && request.method === "GET") {
      const rooms = await listCollaborationRooms(env, scope);
      return json({ rooms: await filterSlackAudienceAuthorizedRooms(env, scope, rooms) });
    }
    if (path.length === 1 && path[0] === "rooms" && request.method === "POST") {
      const body = await bodyObject(request);
      if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 120)
        return invalidBody("Room title must be 1–120 characters.");
      const visibility = body.visibility === undefined ? "private" : body.visibility;
      if (visibility !== "private" && visibility !== "shared")
        return invalidBody("Room visibility must be private or shared.");
      const room = await createCollaborationRoom(env, scope, {
        roomId: `room_${randomHex(12)}`,
        title: body.title.trim(),
        visibility,
        createdAt: Date.now(),
      });
      return json({ room }, 201);
    }

    if (path[0] === "rooms" && path.length === 2 && request.method === "GET") {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env,
        scope,
        roomId,
        humanActorId(scope.userId),
        "room.read",
      );
      if ("response" in access && access.response) return access.response;
      const [members, handoffs, slackLinks, slackDeliveryIntents, slackSources] = await Promise.all([
        listCollaborationMemberships(env, scope, roomId),
        listCollaborationHandoffs(env, scope, roomId),
        listCollaborationSlackLinks(env, scope, roomId),
        listCollaborationSlackDeliveryIntents(env, scope, roomId),
        access.membership.role === "owner" ? listCollaborationSlackSources(env, scope, roomId) : [],
      ]);
      const handoffsWithExecution = await Promise.all(
        handoffs.map(async (handoff) => {
          if (!await isCollaborationContextCurrent(env, handoff.handoffId)) {
            return { ...handoff, execution: { unavailable: true, runStatus: "unknown", error: "A selected shared source was revoked or changed." } };
          }
          if (!handoff.recipientActorId.startsWith("agent:")) {
            const humanRequest = await readCollaborationHumanAssignment(env, scope, roomId, handoff.handoffId);
            return humanRequest ? { ...handoff, humanRequest } : handoff;
          }
          if (!handoff.approvalId || !handoff.runId || !env.WorkOrchestrator) return handoff;
          try {
            const executor = await handoffExecutor(env, handoff, resolvedUserId);
            if (!executor) return { ...handoff, execution: { unavailable: true, runStatus: "unknown", error: "The historical executor owner has not been verified. Sign in as the requesting owner to reconcile it." } };
            const owner = await getAgentByName(env.WorkOrchestrator, executor);
            const [approvalRead, runResponse] = await Promise.all([
              readOrchestratorApproval(owner, handoff.approvalId),
              owner.fetch(`https://internal/api/runs/${encodeURIComponent(handoff.runId)}`),
            ]);
            const approval = approvalRead.status === "found" ? approvalRead.approval : undefined;
            const runBody = runResponse.ok
              ? ((await runResponse.json().catch(() => ({}))) as {
                  run?: {
                    runId?: string;
                    status?: string;
                    summary?: string;
                    error?: string;
                    errorWire?: { userMessage?: string };
                    pullUrl?: string;
                    customAgentId?: string;
                    customAgentVersion?: number;
                    approval?: { approvalId?: string };
                    deliverables?: Array<{
                      path?: string;
                      artifactId?: string;
                      version?: number;
                      sha256?: string;
                    }>;
                  };
                })
              : {};
            const run = runBody.run;
            // Retained coding summaries also carry the structured result payload.
            // The room displays its human summary, not serialized file contents.
            const runSummary = typeof run?.summary === "string"
              ? redactSecrets(parseAgentResult(run.summary)?.summary ?? run.summary).slice(0, 4_000)
              : undefined;
            // Executor reads yield. A source grant can be revoked while its manifest is loading.
            if (!await isCollaborationContextCurrent(env, handoff.handoffId)) {
              return { ...handoff, execution: { unavailable: true, runStatus: "unknown", error: "A selected shared source was revoked or changed." } };
            }
            if (
              handoff.status === "active" &&
              run?.status === "completed" &&
              run.runId === handoff.runId &&
              run.customAgentId === handoff.recipientActorId.slice("agent:".length) &&
              run.customAgentVersion === handoff.profileVersion &&
              run.approval?.approvalId === handoff.approvalId
            ) {
              const artifacts = (run.deliverables ?? [])
                .slice(0, 8)
                .flatMap((item, index) =>
                  typeof item.path === "string" && item.path.length <= 240
                    ? [{
                        index,
                        path: item.path,
                        ...(typeof item.artifactId === "string"
                          ? { artifactId: item.artifactId.slice(0, 128) }
                          : {}),
                        ...(Number.isSafeInteger(item.version) && Number(item.version) > 0
                          ? { version: Number(item.version) }
                          : {}),
                        ...(typeof item.sha256 === "string" && /^[a-f0-9]{64}$/i.test(item.sha256)
                          ? { sha256: item.sha256 }
                          : {}),
                      }]
                    : [],
                );
              const replyLines = [
                `Completed approved task: ${handoff.taskId}`,
                (runSummary?.trim() || "Completed with no summary.").slice(0, 1_800),
                ...(run.pullUrl ? [`Pull request: ${run.pullUrl.slice(0, 300)}`] : []),
                ...(artifacts.length
                  ? [`Deliverables: ${artifacts.map((item) => item.path).join(", ")}`]
                  : []),
              ];
              await createCollaborationAgentReply(env, scope, {
                messageId: `agent_reply_${handoff.handoffId}`,
                roomId,
                handoffId: handoff.handoffId,
                runId: handoff.runId,
                agentUserId: handoff.recipientUserId,
                agentActorId: handoff.recipientActorId,
                profileVersion: handoff.profileVersion ?? 0,
                body: replyLines.join("\n").slice(0, 2_400),
                sourceArtifactRefs: artifacts,
                createdAt: Date.now(),
              });
            }
            return {
              ...handoff,
              execution: {
                approvalId: handoff.approvalId,
                runId: handoff.runId,
                approvalStatus: approval?.status ?? "unknown",
                ...(runBody.run?.status ? { runStatus: runBody.run.status } : {}),
                ...(runSummary ? { summary: runSummary } : {}),
                ...(runBody.run?.error || runBody.run?.errorWire?.userMessage
                  ? { error: (runBody.run.error ?? runBody.run.errorWire?.userMessage)?.slice(0, 800) }
                  : runBody.run?.status === "unknown"
                    ? { error: "The run outcome could not be verified." }
                    : runBody.run?.status === "error" || runBody.run?.status === "failed"
                      ? { error: "The employee run ended with an error." }
                      : {}),
                ...(runBody.run?.pullUrl ? { pullUrl: runBody.run.pullUrl } : {}),
                ...(!runBody.run && approval?.status !== "pending"
                  ? { runStatus: "unknown", error: "The run outcome could not be verified." }
                  : {}),
                ...(!runResponse.ok || !runBody.run ? { unavailable: true } : {}),
              },
            };
          } catch {
            return {
              ...handoff,
              execution: {
                approvalId: handoff.approvalId,
                runId: handoff.runId,
                approvalStatus: "unknown",
                runStatus: "unknown",
                error: "Run status is temporarily unavailable.",
                unavailable: true,
              },
            };
          }
        }),
      );
      const readMessages = async () => {
        // Read before the messages, so this number never covers a message that the page misses.
        const lastMessageSeq = await latestCollaborationMessageSeq(env, scope, roomId);
        return { lastMessageSeq, retained: await listCollaborationMessagePage(env, scope, roomId, { limit: COLLAB_MESSAGE_LIMIT }) };
      };
      const [{ lastMessageSeq, retained }, memory] = await Promise.all([readMessages(), listCollaborationMemory(env, scope, roomId)]);
      // Recheck after every output/body read, including previously cached replies.
      const readableHandoffs = new Set((await Promise.all(handoffs.map(async (handoff) =>
        await isCollaborationContextCurrent(env, handoff.handoffId) ? handoff.handoffId : null))).filter((id) => id !== null));
      const messages = await withMessageDetails(env, scope, roomId,
        retained.messages.filter((message) => !message.sourceHandoffId || readableHandoffs.has(message.sourceHandoffId)));
      const currentHandoffs = handoffsWithExecution.map((handoff) => readableHandoffs.has(handoff.handoffId) ? handoff :
        { ...handoff, humanRequest: undefined, execution: { unavailable: true, runStatus: "unknown", error: "A selected shared source was revoked or changed." } });
      const [latestAccess, canManageMembers] = await Promise.all([
        authorizeRoomAction(env, scope, roomId, humanActorId(scope.userId), "room.read"),
        canManageCollaborationRoom(env, scope, roomId),
      ]);
      if ("response" in latestAccess && latestAccess.response) return latestAccess.response;
      return json({
        room: access.room,
        currentUserId: scope.userId,
        canManageMembers,
        members,
        messages,
        olderCursor: retained.olderCursor,
        lastMessageSeq,
        memory,
        handoffs: currentHandoffs,
        slackLinks: slackLinks.map((link) => ({
          ...link,
          outboundConfigured: Boolean(
            env.SLACK_BOT_TOKEN?.trim() &&
            env.SLACK_ROOM_OUTBOX_ENABLED?.trim() === "true" &&
            env.SLACK_APPROVALS_CHANNEL?.trim() === link.channelId,
          ),
        })),
        slackSources,
        slackDeliveryIntents,
        canApproveSlackOutbox: access.membership.actorKind === "human" &&
          isApprover(scope.userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS)),
        slackOutboxEnabled: env.SLACK_ROOM_OUTBOX_ENABLED?.trim() === "true" &&
          Boolean(env.SLACK_BOT_TOKEN?.trim() && env.SLACK_APPROVALS_CHANNEL?.trim()),
      });
    }

    if (path[0] === "rooms" && path[2] === "memory" && (path.length === 3 || path.length === 4)) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(env, scope, roomId, humanActorId(scope.userId), request.method === "GET" ? "room.read" : "message.send");
      if ("response" in access && access.response) return access.response;
      if (request.method === "GET" && path.length === 3) return json({ memory: await listCollaborationMemory(env, scope, roomId) });
      if (request.method === "POST" && path.length === 3) {
        const body = await bodyObject(request);
        if (typeof body.id !== "string" || typeof body.title !== "string" || typeof body.content !== "string") return invalidBody("Shared note ID, title and content are required.");
        return json({ memory: await createCollaborationMemory(env, scope, roomId, { id: body.id, title: body.title, content: body.content }) }, 201);
      }
      if (request.method === "DELETE" && path.length === 4) {
        const body = await bodyObject(request);
        if (body.version !== 1) return invalidBody("The current shared note version is required.");
        const revoked = await revokeCollaborationMemory(env, scope, roomId, { id: path[3] ?? "", version: body.version });
        return json({ revoked });
      }
      return json({ error: "Shared memory route or method not found." }, 404);
    }

    if (
      path[0] === "rooms" && path.length === 3 && path[2] === "slack-links" &&
      request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env, scope, roomId, humanActorId(scope.userId), "membership.manage",
      );
      if ("response" in access && access.response) return access.response;
      if (access.membership.role !== "owner")
        return json({ error: "Only room owners can map Slack threads." }, 403);
      const body = await bodyObject(request);
      const teamId = typeof body.teamId === "string" ? body.teamId : "";
      const channelId = typeof body.channelId === "string" ? body.channelId : "";
      const threadTs = typeof body.threadTs === "string" ? body.threadTs : "";
      if (
        !/^[A-Za-z0-9_-]{1,128}$/.test(teamId) ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(channelId) ||
        !/^\d+\.\d+$/.test(threadTs)
      )
        return invalidBody("Choose a verified Slack workspace, channel, and thread.");
      const saved = await createCollaborationSlackLink(env, scope, {
        linkId: `slacklink_${randomHex(12)}`,
        roomId,
        teamId,
        channelId,
        threadTs,
        createdAt: Date.now(),
      });
      if (!saved) return json({ error: "This Slack thread was not observed or is already linked elsewhere." }, 409);
      return json({ link: saved }, 201);
    }

    if (
      path[0] === "rooms" && path.length === 4 && path[2] === "slack-links" &&
      request.method === "DELETE"
    ) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env, scope, roomId, humanActorId(scope.userId), "membership.manage",
      );
      if ("response" in access && access.response) return access.response;
      if (access.membership.role !== "owner")
        return json({ error: "Only room owners can revoke Slack thread links." }, 403);
      const changed = await revokeCollaborationSlackLink(
        env, scope, roomId, path[3] ?? "", Date.now(),
      );
      return changed ? json({ revoked: true }) : json({ error: "Slack thread link not found or already revoked." }, 404);
    }

    if (
      path[0] === "rooms" && path.length === 5 && path[2] === "messages" &&
      path[4] === "slack-delivery" && request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env, scope, roomId, humanActorId(scope.userId), "message.send",
      );
      if ("response" in access && access.response) return access.response;
      const body = await bodyObject(request);
      if (typeof body.linkId !== "string") return invalidBody("Slack room link is required.");
      const link = (await listCollaborationSlackLinks(env, scope, roomId))
        .find((item) => item.linkId === body.linkId && item.status === "active");
      if (!link) return json({ error: "Active Slack room link not found." }, 404);
      if (
        !env.SLACK_BOT_TOKEN?.trim() ||
        env.SLACK_APPROVALS_CHANNEL?.trim() !== link.channelId
      ) {
        return json({
          error: "Outbound delivery intent requires the configured Slack approvals channel and bot token.",
          deliveryEnabled: false,
        }, 409);
      }
      const sourceMessage = (await listCollaborationMessages(env, scope, roomId))
        .find((message) => message.messageId === (path[3] ?? ""));
      if (!sourceMessage || sourceMessage.senderUserId !== scope.userId || sourceMessage.senderKind !== "human" ||
        sourceMessage.sourceSlackEventId || sourceMessage.sourceRunId)
        return json({ error: "Only your own web-authored message can create a Slack delivery intent." }, 409);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sourceMessage.body));
      const contentHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const intent = await createCollaborationSlackDeliveryIntent(env, scope, {
        intentId: `slackintent_${randomHex(12)}`,
        roomId,
        linkId: link.linkId,
        messageId: path[3] ?? "",
        channelId: link.channelId,
        threadTs: link.threadTs,
        contentHash,
        createdAt: Date.now(),
      });
      if (!intent)
        return json({ error: "Only your own web-authored message can create a Slack delivery intent." }, 409);
      try {
        await deps.onSlackDeliveryIntent?.(intent);
      } catch (error) {
        log.error("Slack room delivery intent adapter failed", error instanceof Error ? error.message : String(error));
      }
      return json({ intent, sent: false }, 202);
    }

    if (
      path[0] === "rooms" && path.length === 5 && path[2] === "slack-delivery" &&
      path[4] === "approve" && request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const intentId = path[3] ?? "";
      const access = await authorizeRoomAction(
        env, scope, roomId, humanActorId(scope.userId), "room.read",
      );
      if ("response" in access && access.response) return access.response;
      if (!isApprover(scope.userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS)))
        return json({ error: "A configured dashboard approver is required." }, 403);
      if (
        env.SLACK_ROOM_OUTBOX_ENABLED?.trim() !== "true" ||
        !env.SLACK_BOT_TOKEN?.trim() ||
        !env.SLACK_APPROVALS_CHANNEL?.trim()
      ) return json({ error: "Slack room outbox is disabled or not fully configured." }, 409);
      const targetIntent = (await listCollaborationSlackDeliveryIntents(env, scope, roomId))
        .find((item) => item.intentId === intentId);
      if (!targetIntent) return json({ error: "Slack delivery intent not found." }, 404);
      if (targetIntent.channelId !== env.SLACK_APPROVALS_CHANNEL.trim())
        return json({ error: "The intent channel does not match the configured Slack approvals channel." }, 409);
      const intent = await approveCollaborationSlackDeliveryIntent(
        env, scope, roomId, intentId, Date.now(),
      );
      if (!intent) return json({ error: "Slack delivery intent not found." }, 404);
      if (intent.status === "blocked" || intent.deliveryStatus === "blocked" ||
        intent.deliveryStatus === "failed" || intent.deliveryStatus === "awaiting_approval")
        return json({ error: "This intent is no longer eligible for delivery." }, 409);
      const delivery = await deliverApprovedSlackRoomIntent(
        env, scope, roomId, intentId, deps.slackOutbox,
      );
      const finalIntent = (await listCollaborationSlackDeliveryIntents(env, scope, roomId))
        .find((item) => item.intentId === intentId) ?? intent;
      return json({ intent: finalIntent, delivery }, delivery.status === "sent" ? 200 : 202);
    }

    if (
      path[0] === "rooms" &&
      path.length === 3 &&
      path[2] === "members" &&
      request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env,
        scope,
        roomId,
        humanActorId(scope.userId),
        "membership.manage",
      );
      if ("response" in access && access.response) return access.response;
      if (!await canManageCollaborationRoom(env, scope, roomId))
        return json({ error: "Only room owners can invite members." }, 403);
      if (await isSyncDmMirrorRoom(env, scope, roomId))
        return json({ error: "Provider DM mirrors are limited to their consenting member." }, 403);
      const body = await bodyObject(request);
      if (body.kind !== undefined && body.kind !== "human")
        return invalidBody("Use /agents to add an agent participant.");
      if (typeof body.userId !== "string" || !body.userId.trim() || body.userId.length > 320)
        return invalidBody("Member userId is required.");
      const userId = body.userId.trim().toLowerCase();
      if (!await isCollaborationWorkspaceMember(env, scope, userId)) return json({ error: "Choose a current workspace member." }, 403);
      if (!await isCollaborationSlackRoomAudienceAuthorized(env, scope, roomId, userId)) {
        return json({ error: "This identity is not in the retained Slack sources' approved audience." }, 403);
      }
      const actorId = humanActorId(userId);
      const inserted = await addCollaborationMember(env, scope, roomId, {
        userId,
        displayName: userId,
        actorId,
        kind: "human",
        createdAt: Date.now(),
      });
      if (!inserted) return json({ error: "Member could not be added." }, 409);
      const member = await getCollaborationMembership(env, scopeFor(userId, scope), roomId, actorId);
      return json({ member }, 201);
    }

    if (
      path[0] === "rooms" &&
      path.length === 3 &&
      path[2] === "agents" &&
      request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env,
        scope,
        roomId,
        humanActorId(scope.userId),
        "membership.manage",
      );
      if ("response" in access && access.response) return access.response;
      if (!await canManageCollaborationRoom(env, scope, roomId))
        return json({ error: "Only room owners can add an agent participant." }, 403);
      if (await isSyncDmMirrorRoom(env, scope, roomId))
        return json({ error: "Provider DM mirrors are limited to their consenting member." }, 403);
      const body = await bodyObject(request);
      if (typeof body.profileId !== "string" || !body.profileId.trim())
        return invalidBody("Select an existing employee profile.");
      const profileVersion = Number.isSafeInteger(body.profileVersion)
        ? Number(body.profileVersion)
        : 0;
      const profile = await getCustomAgentVersion(
        env,
        collaborationEmployeeOrgId(scope),
        body.profileId.trim(),
        profileVersion,
      );
      if (!profile)
        return json({ error: "Employee profile or pinned version is unavailable." }, 404);
      if (scope.workspaceId.startsWith("ws_")) {
        const denied = employeeAccessDenial(
          await resolveEmployeeAccess(env, scope.workspaceId, profile.id, scope.userId),
          "chat",
        );
        if (denied?.status === 404)
          return json({ error: "Employee profile or pinned version is unavailable." }, 404);
        if (denied) return denied;
      }
      if (profile.config.toolScopes?.some((scope) => !isSupportedEmployeeToolScope(scope)))
        return json(
          { error: "This employee has an unsupported app-tool scope and cannot join a room." },
          409,
        );
      const actorId = `agent:${profile.id}`;
      const displayName =
        `${profile.config.emoji ? `${profile.config.emoji} ` : ""}${profile.config.name}`.slice(
          0,
          80,
        );
      const inserted = await addCollaborationMember(env, scope, roomId, {
        userId: scope.userId,
        displayName,
        actorId,
        kind: "agent",
        profileVersion: profile.version,
        createdAt: Date.now(),
      });
      if (!inserted) return json({ error: "Agent participant could not be added." }, 409);
      const member = await getCollaborationMembership(env, scope, roomId, actorId);
      return json({ member }, 201);
    }

    if (
      path[0] === "rooms" &&
      path.length === 4 &&
      path[2] === "members" &&
      request.method === "DELETE"
    ) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env,
        scope,
        roomId,
        humanActorId(scope.userId),
        "membership.manage",
      );
      if ("response" in access && access.response) return access.response;
      if (!await canManageCollaborationRoom(env, scope, roomId))
        return json({ error: "Only room owners can remove members." }, 403);
      const actorId = path[3] ?? "";
      const removal = await removeCollaborationMember(
        env,
        scope,
        roomId,
        actorId,
        Date.now(),
      );
      if (!removal.changed) return json({ error: "Member not found or cannot be removed." }, 404);
      const cancelledRows = await collectHandoffsForRoots(env, scope, roomId, removal.affectedRootIds);
      const cancellation = await cancelLinkedHandoffExecutors(env, cancelledRows, resolvedUserId);
      return json({ removed: true, ...cancellation }, cancellation.executorCancellationPending || cancellation.outcomeUnknown ? 202 : 200);
    }

    if (
      path[0] === "rooms" &&
      path.length === 5 &&
      path[2] === "messages" &&
      path[4] === "attachments" &&
      request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const messageId = path[3] ?? "";
      const actorId = humanActorId(scope.userId);
      const access = await authorizeRoomAction(env, scope, roomId, actorId, "message.send");
      if ("response" in access && access.response) return access.response;
      const message = await env.AGENT_AUDIT.prepare(
        "SELECT sender_user_id,sender_kind FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=?",
      ).bind(scope.tenantId, scope.workspaceId, roomId, messageId).first<Record<string, unknown>>();
      if (!message) return json({ error: "Message not found." }, 404);
      if (String(message.sender_user_id) !== scope.userId || String(message.sender_kind) !== "human")
        return json({ error: "Only your own message can carry a synced attachment." }, 403);
      const form = await request.formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof File)) return invalidBody("A file field is required.");
      const maxBytes = 20 * 1024 * 1024;
      if (file.size <= 0 || file.size > maxBytes) return json({ error: "Attachment must be 1 byte to 20 MiB." }, 413);
      const bucket = env.ATTACHMENTS ?? env.FILES ?? env.ARTIFACTS;
      if (!bucket) return json({ error: "Attachment storage is unavailable." }, 503);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const attachmentId = `satt_${randomHex(12)}`;
      const safeName = (file.name || "attachment").replace(/[\/"]/g, "_").slice(0, 180) || "attachment";
      const mime = file.type || "application/octet-stream";
      const r2Key = `teams-sync/outbound/${scope.tenantId}/${scope.workspaceId}/${messageId}/${attachmentId}`;
      await bucket.put(r2Key, bytes, { httpMetadata: { contentType: mime, contentDisposition: `attachment; filename="${safeName}"` } });
      await env.AGENT_AUDIT.prepare(
        `INSERT INTO sync_attachments (attachment_id,tenant_id,workspace_id,provider,connection_id,room_id,message_id,direction,file_name,mime,size_bytes,sha256,r2_key,status,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(attachmentId, scope.tenantId, scope.workspaceId, "slack", "", roomId, messageId, "outbound", safeName, mime, bytes.byteLength, sha256, r2Key, "mirrored", Date.now(), Date.now()).run();
      await (await import("./sync-outbound-hooks.js")).queueSyncOutboundOperationsForMutation(env, {
        tenantId: scope.tenantId, workspaceId: scope.workspaceId, roomId, messageId,
        senderUserId: scope.userId, kind: "attachment", body: attachmentId, now: Date.now(),
      }).catch(() => undefined);
      return json({ attachment: { attachmentId, fileName: safeName, mime, sizeBytes: bytes.byteLength, sha256, status: "mirrored" } }, 201);
    }

    if (path[0] === "rooms" && path.length === 3 && path[2] === "messages" && request.method === "GET") {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(env, scope, roomId, humanActorId(scope.userId), "room.read");
      if ("response" in access && access.response) return access.response;
      const rawBefore = url.searchParams.get("before");
      const before = rawBefore === null ? undefined : parseCollaborationMessageCursor(rawBefore);
      if (before === null) return invalidBody("The before cursor is not valid.");
      const rawLimit = url.searchParams.get("limit");
      const limit = rawLimit === null ? COLLAB_MESSAGE_PAGE_DEFAULT : Number(rawLimit);
      if (!/^\d+$/.test(rawLimit ?? "1") || !Number.isSafeInteger(limit) || limit < 1 || limit > COLLAB_MESSAGE_PAGE_MAX)
        return invalidBody(`limit must be 1–${COLLAB_MESSAGE_PAGE_MAX}.`);
      const page = await listCollaborationMessagePage(env, scope, roomId, { ...(before ? { before } : {}), limit });
      const sourceHandoffIds = [...new Set(page.messages.flatMap((message) => message.sourceHandoffId ? [message.sourceHandoffId] : []))];
      const readableHandoffs = new Set((await Promise.all(sourceHandoffIds.map(async (handoffId) => {
        const handoff = await getCollaborationHandoff(env, scope, handoffId);
        return handoff?.roomId === roomId && await isCollaborationContextCurrent(env, handoffId) ? handoffId : null;
      }))).filter((id) => id !== null));
      const messages = await withMessageDetails(env, scope, roomId,
        page.messages.filter((message) => !message.sourceHandoffId || readableHandoffs.has(message.sourceHandoffId)));
      const latestAccess = await authorizeRoomAction(env, scope, roomId, humanActorId(scope.userId), "room.read");
      if ("response" in latestAccess && latestAccess.response) return latestAccess.response;
      return json({ messages, olderCursor: page.olderCursor });
    }

    if (
      path[0] === "rooms" &&
      path.length === 4 &&
      path[2] === "messages" &&
      (request.method === "PATCH" || request.method === "DELETE")
    ) {
      const roomId = path[1] ?? "";
      const messageId = path[3] ?? "";
      const actorId = humanActorId(scope.userId);
      const access = await authorizeRoomAction(env, scope, roomId, actorId, "message.send");
      if ("response" in access && access.response) return access.response;
      const now = Date.now();
      let nextBody = "";
      if (request.method === "PATCH") {
        const body = await bodyObject(request);
        if (typeof body.body !== "string" || !body.body.trim() || body.body.length > MAX_MESSAGE_LENGTH)
          return invalidBody(`Message must be 1–${MAX_MESSAGE_LENGTH} characters.`);
        nextBody = body.body.trim();
      }
      const change = request.method === "PATCH"
        ? await editOwnCollaborationMessage(env, scope, roomId, messageId, nextBody, now)
        : await deleteOwnCollaborationMessage(env, scope, roomId, messageId, now);
      if (!change.ok) return refuseOwnMessageChange(change);
      const mirror = { tenantId: scope.tenantId, workspaceId: scope.workspaceId, roomId, messageId, senderUserId: scope.userId, now };
      if (request.method === "PATCH") {
        await (await import("./sync-outbound-hooks.js")).queueSyncOutboundOperationsForMutation(env, { ...mirror, kind: "edit", body: nextBody })
          .catch(() => undefined);
        return json({ message: { messageId, body: nextBody, editedAt: change.editedAt } });
      }
      await (await import("./sync-outbound-hooks.js")).queueSyncOutboundOperationsForMutation(env, { ...mirror, kind: "delete" })
        .catch(() => undefined);
      return json({ deleted: true, messageId });
    }

    if (
      path[0] === "rooms" &&
      path.length === 3 &&
      path[2] === "messages" &&
      request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const body = await bodyObject(request);
      const actorId = humanActorId(scope.userId);
      if (body.actorId !== undefined && body.actorId !== actorId) {
        return json({ error: "Agent identities are not callable from a human session." }, 403);
      }
      const access = await authorizeRoomAction(env, scope, roomId, actorId, "message.send");
      if ("response" in access && access.response) return access.response;
      if (
        typeof body.body !== "string" ||
        !body.body.trim() ||
        body.body.length > MAX_MESSAGE_LENGTH
      )
        return invalidBody(`Message must be 1–${MAX_MESSAGE_LENGTH} characters.`);
      if (
        typeof body.messageId === "string" &&
        (body.messageId.startsWith("agent_reply_") || body.messageId.startsWith("slack_evt_") || body.messageId.startsWith(COORDINATION_REPLY_PREFIX))
      )
        return invalidBody("Message id uses a reserved system namespace.");
      const sender = actorFor(scope, access.membership.actorKind, access.membership.actorId);
      const message = {
        kind: "message" as const,
        messageId:
          typeof body.messageId === "string" && body.messageId.length <= 100
            ? body.messageId
            : `msg_${randomHex(12)}`,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        roomId,
        sender,
        body: body.body.trim(),
        createdAt: Date.now(),
        ...(access.membership.profileVersion !== null
          ? { profileVersion: access.membership.profileVersion }
          : {}),
      };
      const valid = validateCollaborationMessage(message, {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        roomId,
      });
      if (!valid.valid) return invalidBody("Invalid message envelope.");
      const authorization = authorizeCollaborationAction(
        { ...scope, actor: sender },
        roomFor(access.room),
        membershipFor(access.membership),
        "message.send",
      );
      if (!authorization.allowed) return json({ error: "Forbidden." }, 403);
      const saved = await createCollaborationMessage(env, scope, {
        messageId: message.messageId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        roomId,
        senderUserId: scope.userId,
        senderActorId: sender.actorId,
        senderKind: sender.kind,
        body: message.body,
        profileVersion: message.profileVersion ?? null,
        createdAt: message.createdAt,
      });
      if (!saved) return json({ error: "Membership was removed." }, 403);
      const outboundInput = {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        roomId,
        messageId: saved.messageId,
        senderUserId: scope.userId,
        senderKind: sender.kind,
        senderActorId: sender.actorId,
        body: message.body,
        threadRootMessageId: typeof body.threadRootMessageId === "string" ? body.threadRootMessageId : null,
      };
      await Promise.allSettled([
        (await import("./slack-sync.js")).queueSlackOutboundForMessage(env, outboundInput),
        (await import("./teams-sync.js")).queueTeamsOutboundForMessage(env, outboundInput),
      ]);
      let mentionHandoffs: unknown[] = [];
      try {
        await attachMessageV2Metadata(env, scope, {
          roomId,
          messageId: saved.messageId,
          replyToMessageId: typeof body.replyToMessageId === "string" ? body.replyToMessageId : null,
          threadRootMessageId: typeof body.threadRootMessageId === "string" ? body.threadRootMessageId : null,
        });
        const roomKind = await env.AGENT_AUDIT.prepare(
          "SELECT kind FROM collaboration_rooms WHERE tenant_id=? AND workspace_id=? AND room_id=?",
        )
          .bind(scope.tenantId, scope.workspaceId, roomId)
          .first<{ kind: string }>();
        const coordinated = await coordinateHumanMessage(env, scope, {
          roomId,
          messageId: saved.messageId,
          body: message.body,
          channelKind: roomKind?.kind === "channel" ? "channel" : roomKind?.kind === "dm" ? "dm" : "room",
          // The same thread as the saved message, so an answer lands beside it.
          threadRootId: typeof body.threadRootMessageId === "string" ? body.threadRootMessageId
            : typeof body.replyToMessageId === "string" ? body.replyToMessageId : null,
          now: message.createdAt,
        });
        mentionHandoffs = coordinated.handoffs;
      } catch (error) {
        if (!(error instanceof CollabV2StoreError)) throw error;
      }
      return json({ message: saved, mentionHandoffs }, 201);
    }

    if (
      path[0] === "rooms" &&
      path.length === 3 &&
      path[2] === "handoffs" &&
      request.method === "POST"
    ) {
      const roomId = path[1] ?? "";
      const body = await bodyObject(request);
      if (typeof body.handoffId === "string" && body.handoffId.startsWith("scx_") &&
          !await consumeSlackCoworkerSubmission(env, request, body, scope.workspaceId, scope.userId, roomId)) {
        return json({ error: "Slack coworker submission is unavailable." }, 403);
      }
      const actorId = humanActorId(scope.userId);
      if (body.actorId !== undefined && body.actorId !== actorId) {
        return json({ error: "Agent identities are not callable from a human session." }, 403);
      }
      const access = await authorizeRoomAction(env, scope, roomId, actorId, "handoff.create");
      if ("response" in access && access.response) return access.response;
      if (typeof body.handoffId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(body.handoffId))
        return invalidBody("A unique handoffId is required.");
      if (typeof body.taskId !== "string" || !body.taskId.trim() || body.taskId.length > 120)
        return invalidBody("Task id is required.");
      if (typeof body.recipientActorId !== "string")
        return invalidBody("Recipient actor is required.");
      const recipient = await getActiveCollaborationMembership(
        env,
        scope,
        roomId,
        body.recipientActorId,
      );
      if (!recipient) return json({ error: "Recipient is not an active room member." }, 404);
      if (recipient.actorId === access.membership.actorId)
        return invalidBody("A participant cannot hand a task to itself.");
      const now = Date.now();
      const parentId = typeof body.parentHandoffId === "string" ? body.parentHandoffId : null;
      const requested = Array.isArray(body.grantedCapabilities)
        ? body.grantedCapabilities
        : ["room.read", "message.send", "handoff.create", "task.cancel"];
      if (requested.some((capability) => typeof capability !== "string"))
        return invalidBody("Invalid capability list.");
      const senderActor = actorFor(scope, access.membership.actorKind, access.membership.actorId);
      const recipientActor = actorFor(
        scopeFor(recipient.userId, scope),
        recipient.actorKind,
        recipient.actorId,
      );
      let envelope: CollaborationHandoffEnvelope;
      let input: CollaborationHandoffRow;
      const requestedProfileVersion = recipient.profileVersion ?? undefined;
      const hasHumanRequest = recipient.actorKind === "human" &&
        (body.task !== undefined || body.contextMessageIds !== undefined || body.memoryRefs !== undefined);
      if (hasHumanRequest && (typeof body.task !== "string" || !body.task.trim() || body.task.trim().length > 4_000))
        return invalidBody("A human assignment must contain 1–4000 characters of instructions.");
      const humanTask = hasHumanRequest ? String(body.task).trim() : undefined;
      const prepareHumanWrite = () => humanTask === undefined ? undefined : prepareCollaborationHumanAssignment(
        env, scope, roomId, String(body.handoffId), recipient.actorId, humanTask, body.contextMessageIds, body.memoryRefs,
      );
      if (!parentId) {
        const budget = body.budget === undefined ? 4 : body.budget;
        if (
          !Number.isInteger(budget) ||
          (budget as number) < 0 ||
          (budget as number) > MAX_HANDOFF_BUDGET
        )
          return invalidBody(`Handoff budget must be between 0 and ${MAX_HANDOFF_BUDGET}.`);
        envelope = {
          kind: "handoff",
          handoffId: body.handoffId,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          roomId,
          taskId: body.taskId.trim(),
          sender: senderActor,
          recipient: recipientActor,
          createdAt: now,
          lineage: {
            rootHandoffId: body.handoffId,
            parentHandoffId: null,
            depth: 0,
            ancestorHandoffIds: [],
          },
          remainingBudget: budget as number,
          grantedCapabilities: requested as CollaborationHandoffEnvelope["grantedCapabilities"],
          ...(requestedProfileVersion !== undefined
            ? { profileVersion: requestedProfileVersion }
            : {}),
        };
        input = {
          handoffId: envelope.handoffId,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          roomId,
          taskId: envelope.taskId,
          senderUserId: scope.userId,
          senderActorId: senderActor.actorId,
          recipientUserId: recipient.userId,
          recipientActorId: recipient.actorId,
          parentHandoffId: null,
          rootHandoffId: envelope.handoffId,
          depth: 0,
          ancestorHandoffIds: [],
          remainingBudget: envelope.remainingBudget,
          grantedCapabilities: [...envelope.grantedCapabilities],
          profileVersion: envelope.profileVersion ?? null,
          status: "active",
          createdAt: now,
          cancelledAt: null,
        };
        const validation = validateCollaborationHandoff(envelope, {
          expected: roomFor(access.room),
          senderCapabilities: access.membership.capabilities,
          recipientProfileVersion: recipient.profileVersion,
        });
        if (
          !validation.valid ||
          (recipient.actorKind === "agent" &&
            envelope.grantedCapabilities.includes("approval.decide"))
        ) {
          return invalidBody(
            validation.valid
              ? "Agents cannot receive approval authority."
              : `Invalid handoff envelope: ${validation.reason}.`,
          );
        }
      } else {
        const parent = await getCollaborationHandoff(env, scope, parentId);
        if (
          !parent ||
          parent.roomId !== roomId ||
          parent.taskId !== body.taskId ||
          parent.status !== "active" ||
          !(
            (parent.recipientActorId === senderActor.actorId && parent.recipientUserId === scope.userId) ||
            parent.senderUserId === scope.userId
          )
        ) {
          return json({ error: "Active parent handoff not found for this participant." }, 404);
        }
        const parentEnvelope = envelopeForHandoff(parent);
        const lineage = childHandoffLineage(parentEnvelope);
        if (!lineage) return invalidBody("Maximum handoff depth reached.");
        envelope = {
          kind: "handoff",
          handoffId: body.handoffId,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          roomId,
          taskId: parent.taskId,
          sender: senderActor,
          recipient: recipientActor,
          createdAt: now,
          lineage,
          remainingBudget: Math.max(0, parent.remainingBudget - 1),
          grantedCapabilities: requested as CollaborationHandoffEnvelope["grantedCapabilities"],
          ...(requestedProfileVersion !== undefined
            ? { profileVersion: requestedProfileVersion }
            : {}),
        };
        input = {
          handoffId: envelope.handoffId,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          roomId,
          taskId: envelope.taskId,
          senderUserId: scope.userId,
          senderActorId: senderActor.actorId,
          recipientUserId: recipient.userId,
          recipientActorId: recipient.actorId,
          parentHandoffId: parent.handoffId,
          rootHandoffId: parent.rootHandoffId,
          depth: lineage.depth,
          ancestorHandoffIds: [...lineage.ancestorHandoffIds],
          remainingBudget: envelope.remainingBudget,
          grantedCapabilities: [...envelope.grantedCapabilities],
          profileVersion: envelope.profileVersion ?? null,
          status: "active",
          createdAt: now,
          cancelledAt: null,
        };
        const validation = validateCollaborationHandoff(envelope, {
          expected: roomFor(access.room),
          senderCapabilities: access.membership.capabilities,
          parent: parentEnvelope,
          recipientProfileVersion: recipient.profileVersion,
          senderProfileVersion: access.membership.profileVersion,
        });
        if (
          !validation.valid ||
          (recipient.actorKind === "agent" &&
            envelope.grantedCapabilities.includes("approval.decide"))
        ) {
          return invalidBody(
            validation.valid
              ? "Agents cannot receive approval authority."
              : `Invalid handoff envelope: ${validation.reason}.`,
          );
        }
      }
      const matchesHandoff = (prior: CollaborationHandoffRow | null): prior is CollaborationHandoffRow =>
        prior !== null &&
          prior.status === "active" &&
          prior.tenantId === input.tenantId &&
          prior.workspaceId === input.workspaceId &&
          prior.roomId === roomId &&
          prior.taskId === input.taskId &&
          prior.senderUserId === scope.userId &&
          prior.senderActorId === senderActor.actorId &&
          prior.recipientUserId === recipient.userId &&
          prior.recipientActorId === recipient.actorId &&
          prior.parentHandoffId === input.parentHandoffId &&
          prior.rootHandoffId === input.rootHandoffId &&
          prior.depth === input.depth &&
          JSON.stringify(prior.ancestorHandoffIds) === JSON.stringify(input.ancestorHandoffIds) &&
          prior.profileVersion === input.profileVersion &&
          JSON.stringify([...new Set(prior.grantedCapabilities)].sort()) === JSON.stringify([...new Set(input.grantedCapabilities)].sort()) &&
          (input.parentHandoffId === null ? prior.remainingBudget === input.remainingBudget : prior.remainingBudget <= input.remainingBudget);
      const handoffConflict = () => json({ error: "Handoff could not be created; the membership or remaining handoff budget may have changed." }, 409);
      const prepareEmployeeWork = async () => {
        const refused = body.personalExecution === undefined ? await refuseRestrictedEmployeeRun(request, env) : null;
        if (refused) return refused;
        const task = typeof body.task === "string" ? body.task.trim() : "";
        if (!task || task.length > 4_000) {
          return invalidBody(
            "An employee request must contain 1–4000 characters of task instructions.",
          );
        }
        const customAgentId = recipient.actorId.slice("agent:".length);
        const profile =
          recipient.profileVersion === null
            ? null
          : await getCustomAgentVersion(
                env,
                collaborationEmployeeOrgId(scope),
                customAgentId,
                recipient.profileVersion,
              );
        if (!profile) {
          return json({ error: "Pinned employee profile is no longer available." }, 409);
        }
        let personalExecution: PersonalExecutionSnapshot | undefined;
        if (body.personalExecution !== undefined) {
          const selection = body.personalExecution;
          if (!selection || typeof selection !== "object" || Array.isArray(selection) ||
            Object.keys(selection).some((key) => key !== "grantId" && key !== "expectedVersion") ||
            typeof (selection as Record<string, unknown>).grantId !== "string" ||
            !Number.isSafeInteger((selection as Record<string, unknown>).expectedVersion) ||
            ["runtime", "computer", "targetMachineId", "executionTarget", "repoUrl", "harness", "codingModel", "model", "connectionId", "publishPullRequest", "runSetup", "env", "authAccount", "reasoningEffort", "testCommand"].some((key) => body[key] !== undefined)) {
            return invalidBody("Select one current personal execution grant without overriding its account, machine, model or repository.");
          }
          const owner = await resolvePersonalExecutionOwner(request, env);
          const grant = owner && owner.actorId === scope.userId && owner.workspaceId === scope.workspaceId
            ? await resolvePersonalExecutionGrant(env, owner, (selection as { grantId: string }).grantId) : null;
          if (!grant || grant.grantVersion !== (selection as { expectedVersion: number }).expectedVersion) {
            return json({ error: "Your personal account grant expired, changed or is unavailable. Review it before requesting work." }, 409);
          }
          personalExecution = grant;
          if (profile.config.toolScopes?.length) {
            return json({ error: "Personal local work requires an employee without Worker app tools. Local account consent does not fund or grant those tools." }, 403);
          }
        }
        const configuredScopes = profile.config.toolScopes ?? [];
        if (configuredScopes.some((toolScope) => !isSupportedEmployeeToolScope(toolScope))) {
          return json({ error: "This employee has an unsupported app-tool scope. Update its policy before requesting work." }, 409);
        }
        if (configuredScopes.length > 0) {
          const toolPolicy = await resolveEmployeeRunToolContext(
            env,
            profile.id,
            collaborationEmployeeOrgId(scope),
            scope.userId,
          );
          if (!hasEmployeeRunToolGrants(toolPolicy, profile.version, configuredScopes)) {
            return json({ error: "The requesting room member does not have the employee's active app-tool grants. Update policy before requesting work." }, 403);
          }
        }
        if (body.runtime !== undefined && body.runtime !== "sandbox" && body.runtime !== "local") {
          return invalidBody("Employee execution target must be cloud sandbox or a paired computer.");
        }
        const targetResult = body.executionTarget === undefined
          ? null
          : executionTargetSchema.safeParse(body.executionTarget);
        if (targetResult && !targetResult.success) {
          return invalidBody(executionTargetIssue(targetResult.error) ?? "Employee work destination is invalid.");
        }
        const requestedTarget = targetResult?.success ? targetResult.data : undefined;
        if (requestedTarget?.kind === "connected-app") {
          return invalidBody("Connected-app room work is not supported yet.");
        }
        const runtime: "local" | "sandbox" = personalExecution || body.runtime === "local" ? "local" : "sandbox";
        if (body.computer !== undefined && typeof body.computer !== "boolean") {
          return invalidBody("computer must be a boolean.");
        }
        const computer = body.computer === true;
        if (computer && runtime !== "sandbox") {
          return invalidBody("A cloud computer needs the cloud sandbox.");
        }
        if (requestedTarget?.kind === "artifact-workspace" && runtime === "local" && (personalExecution || !requestedTarget.expectedDeliverables.length)) {
          return invalidBody("Local artifact work requires nonempty approved deliverables and cannot use a personal repository grant.");
        }
        const repoUrl = personalExecution ? personalExecution.repoUrl : requestedTarget?.kind === "artifact-workspace"
          ? ""
          : requestedTarget?.kind === "repository"
            ? requestedTarget.repoUrl
            : typeof body.repoUrl === "string" && body.repoUrl.trim()
              ? body.repoUrl.trim()
              : (profile.config.defaultRepoUrl ?? "");
        if (requestedTarget?.kind === "artifact-workspace" && (typeof body.repoUrl === "string" && body.repoUrl.trim())) {
          return invalidBody("Choose either a repository or an artifact workspace, not both.");
        }
        if (requestedTarget?.kind !== "artifact-workspace" && !repoUrl) {
          return invalidBody("Choose a repository, an artifact workspace, or configure a default repository on the employee profile.");
        }
        if (requestedTarget?.kind === "repository" && typeof body.repoUrl === "string" && body.repoUrl.trim() && body.repoUrl.trim() !== requestedTarget.repoUrl) {
          return invalidBody("Repository URL must match the explicit repository destination.");
        }
        const targetMachineId = personalExecution?.machineId ?? (typeof body.targetMachineId === "string" ? body.targetMachineId.trim() : "");
        if (runtime === "local" && !targetMachineId) {
          return invalidBody("Choose a paired computer for local employee work.");
        }
        return { task, customAgentId, profile, personalExecution, runtime, computer, requestedTarget, repoUrl, targetMachineId };
      };
      const prior = recipient.actorKind === "agent"
        ? await getCollaborationHandoff(env, scope, input.handoffId)
        : null;
      if (prior && !matchesHandoff(prior)) return handoffConflict();
      const work = recipient.actorKind === "agent" && !prior?.approvalId ? await prepareEmployeeWork() : null;
      if (work instanceof Response) return work;
      let saved = prior;
      if (!saved) {
        const contextWrite = work
          ? await prepareCollaborationEmployeeContext(env, scope, roomId, input.handoffId, work.task, body.contextMessageIds, body.memoryRefs)
          : await prepareHumanWrite();
        saved = input.parentHandoffId
          ? await createChildCollaborationHandoff(env, scope, input, contextWrite)
          : await createRootCollaborationHandoff(env, scope, input, contextWrite);
        if (!saved) {
          const winner = await getCollaborationHandoff(env, scope, input.handoffId);
          if (!matchesHandoff(winner)) return handoffConflict();
          saved = winner;
        }
      }
      if (work && !saved.approvalId) {
        const { task, customAgentId, profile, personalExecution, runtime, computer, requestedTarget, repoUrl, targetMachineId } = work;
        let executorAgentName = saved.executorAgentName ?? mintCollaborationExecutor(scope, resolvedUserId);
        if (!collaborationExecutorIdentity({ ...saved, executorAgentName })) {
          return json({ error: "This handoff has no safe executor. Create a new room request." }, 409);
        }
        // Pin before any DO lookup. Concurrent retries must adopt the winning immutable pin.
        if (!(await pinCollaborationHandoffExecutor(env, scope, saved.handoffId, executorAgentName))) {
          const winner = await getCollaborationHandoff(env, scope, saved.handoffId);
          const identity = winner && collaborationExecutorIdentity(winner);
          if (!winner || !identity || winner.status !== "active" || winner.roomId !== saved.roomId ||
              winner.senderUserId !== scope.userId || winner.senderActorId !== saved.senderActorId ||
              winner.recipientActorId !== saved.recipientActorId || winner.recipientUserId !== saved.recipientUserId ||
              winner.profileVersion !== saved.profileVersion || winner.taskId !== saved.taskId ||
              !await pinCollaborationHandoffExecutor(env, scope, winner.handoffId, identity.agentName)) {
            return json({ error: "Handoff executor changed. Reload the room before retrying." }, 409);
          }
          saved = winner;
          executorAgentName = identity.agentName;
        }
        saved.executorAgentName = executorAgentName;
        const frozenContext = await freezeCollaborationContext(env, scope, roomId, saved.handoffId, task, body.contextMessageIds, body.memoryRefs);
        const queued = await queueCollaborationRun(request, env, {
          executorAgentName,
          task: frozenContext.task,
          ...(repoUrl ? { repoUrl } : {}),
          ...(requestedTarget ? { executionTarget: requestedTarget } : {}),
          customAgentId,
          profileVersion: profile.version,
          commandId: saved.handoffId,
          collaborationHandoffId: saved.handoffId,
          ...(personalExecution ? { personalExecution } : {}),
          runtime,
          ...(computer ? { computer } : {}),
          ...(runtime === "local" ? { targetMachineId } : {}),
        });
        if (!queued?.ok) {
          const detail = (await queued?.json().catch(() => ({}))) as { error?: string } | undefined;
          return json(
            { error: detail?.error ?? "Could not queue the employee approval.", handoffId: saved.handoffId, retryable: true },
            queued?.status ?? 503,
          );
        }
        const approval = (await queued.json().catch(() => ({}))) as { approvalId?: unknown; task?: unknown };
        if (typeof approval.approvalId !== "string" || !approval.approvalId) {
          return json({ error: "The approval queue returned no approval identity.", handoffId: saved.handoffId, retryable: true }, 502);
        }
        const runId = `agent-tool:${approval.approvalId}`;
        // A pending approval cannot dispatch until both this binding and the handoff link exist.
        if (!await bindSlackCoworkerApproval(env, saved.handoffId, approval.approvalId, approval.task)) {
          await cancelCreatedCollaborationHandoff(env, scope, saved.handoffId, Date.now());
          return json({ error: "Slack coworker approval source changed.", handoffId: saved.handoffId, retryable: false }, 409);
        }
        await bindCollaborationContextApproval(env, saved.handoffId, approval.approvalId, approval.task);
        if (
          !(await linkCollaborationHandoffRun(
            env,
            scope,
            saved.handoffId,
            approval.approvalId,
            runId,
          ))
        ) {
          // Cancellation/removal can win while queueCollaborationRun is
          // awaiting the orchestrator. The D1 row is already fenced, but the
          // approval/run identity was not available when the cancellation
          // callback first ran. Now that it is known, propagate cancellation
          // directly so the durable pending approval cannot be stranded.
          await cancelCreatedCollaborationHandoff(env, scope, saved.handoffId, Date.now()).catch(() => false);
          const cleanup = await cancelLinkedHandoffExecutors(env, [{
            ...saved,
            status: "cancelled",
            approvalId: approval.approvalId,
            runId,
          }], resolvedUserId);
          return json(
            {
              error: cleanup.executorCancellationPending || cleanup.outcomeUnknown
                ? "Room access changed while the approval was being queued; executor cancellation is still pending."
                : "Room access changed while the approval was being queued; the approval was cancelled.",
              handoffId: saved.handoffId,
              retryable: false,
              ...cleanup,
            },
            cleanup.executorCancellationPending || cleanup.outcomeUnknown ? 202 : 409,
          );
        }
        saved.approvalId = approval.approvalId;
        saved.runId = runId;
      } else if (recipient.actorKind === "agent" && saved.approvalId) {
        saved.runId = saved.runId ?? `agent-tool:${saved.approvalId}`;
      }
      const humanRequest = humanTask === undefined ? null : await readCollaborationHumanAssignment(env, scope, roomId, saved.handoffId);
      if (humanTask !== undefined && !humanRequest) return json({ error: "Human assignment context changed. Reload the room before requesting a new handoff." }, 409);
      return json({ handoff: { ...saved, ...(humanRequest ? { humanRequest } : {}) } }, 201);
    }

    if (
      path[0] === "handoffs" &&
      path.length === 3 &&
      path[2] === "cancel" &&
      request.method === "POST"
    ) {
      const handoffId = path[1] ?? "";
      const target = await getCollaborationHandoff(env, scope, handoffId);
      if (!target) return json({ error: "Handoff not found." }, 404);
      const access = await authorizeRoomAction(
        env,
        scope,
        target.roomId,
        humanActorId(scope.userId),
        "task.cancel",
      );
      if ("response" in access && access.response) return access.response;
      const cancellation = {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        roomId: target.roomId,
        taskId: target.taskId,
        targetHandoffId: target.handoffId,
        rootHandoffId: target.rootHandoffId,
        ancestorHandoffIds: target.ancestorHandoffIds,
      };
      const valid = validateHandoffCancellation(cancellation, envelopeForHandoff(target));
      if (!valid.valid) return invalidBody("Stored handoff lineage is invalid.");
      if ((target.approvalId || target.runId) && scope.userId !== target.senderUserId)
        return json({ error: "Only the request owner can cancel its linked employee run." }, 403);
      const changed = await cancelCollaborationHandoff(env, scope, handoffId, Date.now());
      if (changed) await cancelHandoffReturn(env, scope, handoffId, Date.now());
      if (!changed && target.status !== "cancelled")
        return json({ error: "Handoff could not be cancelled." }, 409);
      const lineage = await listCollaborationHandoffsForRoot(
        env,
        scope,
        target.roomId,
        target.rootHandoffId,
      );
      const { executorCancellationPending, outcomeUnknown } = await cancelLinkedHandoffExecutors(env, lineage, resolvedUserId);
      if (executorCancellationPending || outcomeUnknown) {
        return json({ roomId: target.roomId, cancelled: !executorCancellationPending && !outcomeUnknown, executorCancellationPending, outcomeUnknown }, 202);
      }
      return json({ roomId: target.roomId, cancelled: true, executorCancellationPending: false, outcomeUnknown: false });
    }

    if (
      path[0] === "rooms" &&
      path.length === 3 &&
      path[2] === "coordination-deliveries" &&
      (request.method === "GET" || request.method === "POST")
    ) {
      const roomId = path[1] ?? "";
      const access = await authorizeRoomAction(
        env,
        scope,
        roomId,
        humanActorId(scope.userId),
        request.method === "GET" ? "room.read" : "message.send",
      );
      if ("response" in access && access.response) return access.response;
      if (request.method === "GET") {
        return json({ deliveries: await listCoordinationDeliveries(env, scope, roomId) });
      }
      const body = await bodyObject(request);
      if (body.actorId !== undefined && body.actorId !== humanActorId(scope.userId)) {
        return json({ error: "Agent identities are not callable from a human session." }, 403);
      }
      const outcome = await deliverCoordinationResult(env, scope, roomId, body.deliveryId);
      if (!outcome.ok) {
        if (outcome.reason === "invalid_id") return invalidBody("A valid coordination deliveryId is required.");
        if (outcome.reason === "not_found") return json({ error: "Coordination result not found." }, 404);
        if (outcome.reason === "forbidden") return json({ error: "Only the requesting member can deliver this result." }, 403);
        if (outcome.reason === "message_conflict") return json({
          error: "A room message already uses the reserved coordination result ID.",
          code: "coordination_delivery_message_conflict",
        }, 409);
        return json({ error: "A member, profile, or room source changed. The retained result was not delivered." }, 409);
      }
      return json({ delivery: outcome.delivery }, 201);
    }

    return json({ error: "Collaboration route or method not found." }, 404);
  } catch (error) {
    if (error instanceof CollabV2StoreError)
      return json({ error: error.message }, error.status);
    if (error instanceof CollaborationStoreError)
      return json({ error: error.message }, error.status);
    const message = error instanceof Error ? error.message : String(error);
    if (/UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(message))
      return json({ error: "Duplicate collaboration id." }, 409);
    log.error("collaboration route failed", message);
    return json({ error: "Collaboration operation failed." }, 503);
  }
}
