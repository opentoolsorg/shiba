import { teamDisplayNameSql } from "./team-display-name.js";
import {
  COLLABORATION_CAPABILITIES,
  isTeamWorkspaceId,
  type CollaborationActorKind,
  type CollaborationCapability,
  type CollaborationHandoffBudgetState,
  type CollaborationRole,
  type CollaborationVisibility,
} from "@shiba/shared";
import { rowExists } from "./d1-write-check.js";
import type { Env } from "./env.js";
import { parseSlackCanvasOwners } from "./slack-canvas.js";
import { collaborationExecutorIdentity } from "./collaboration-executor.js";
import { filterEmployeesByAccess } from "./governance/employee-access.js";

type SlackCollaborationEnv = Pick<Env, "AGENT_AUDIT" | "SLACK_CANVAS_OWNERS">;

/** A signed observation proves origin, never permission to disclose its content. */
function slackSourceAuthoritySql(source: string, room: string, linkOwner = false, checkWorkspace = false): string {
  return `EXISTS (
    SELECT 1 FROM json_each(?) policy
    WHERE json_extract(policy.value,'$.teamId')=${source}.team_id
      AND json_extract(policy.value,'$.channelId')=${source}.channel_id
      ${linkOwner ? `AND json_extract(policy.value,'$.ownerId')=${source}.owner_user_id` : ""}
      AND EXISTS (SELECT 1 FROM collaboration_memberships origin_owner
        WHERE origin_owner.tenant_id=${room}.tenant_id AND origin_owner.workspace_id=${room}.workspace_id
          AND origin_owner.room_id=${room}.room_id AND origin_owner.actor_kind='human'
          AND origin_owner.role='owner' AND origin_owner.status='active'
          AND origin_owner.user_id=json_extract(policy.value,'$.ownerId')
          ${checkWorkspace ? `AND (origin_owner.workspace_id='default' OR EXISTS (SELECT 1 FROM team_workspace_memberships source_owner WHERE source_owner.tenant_id=origin_owner.tenant_id AND source_owner.workspace_id=origin_owner.workspace_id AND source_owner.user_id=origin_owner.user_id AND source_owner.status='active'))` : ''})
      AND NOT EXISTS (SELECT 1 FROM collaboration_memberships audience
        WHERE audience.tenant_id=${room}.tenant_id AND audience.workspace_id=${room}.workspace_id
          AND audience.room_id=${room}.room_id AND audience.status='active'
          AND EXISTS (SELECT 1 FROM json_each(audience.capabilities_json) capability WHERE capability.value='room.read')
          AND audience.user_id<>json_extract(policy.value,'$.ownerId')
          AND NOT EXISTS (SELECT 1 FROM json_each(json_extract(policy.value,'$.viewerIds')) viewer WHERE viewer.value=audience.user_id))
  )`;
}

function slackPolicies(env: Pick<Env, "SLACK_CANVAS_OWNERS">): string {
  return JSON.stringify(parseSlackCanvasOwners(env.SLACK_CANVAS_OWNERS));
}

/** Retained Slack context keeps its original audience even after a link is revoked. */
export async function isCollaborationSlackRoomAudienceAuthorized(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
  proposedUserId?: string,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  if (scope.workspaceId === COLLAB_WORKSPACE_ID) return !await slackAudienceViolation(env, scope, roomId, proposedUserId).first();
  const [member, violation] = await env.AGENT_AUDIT.batch([
    workspaceMemberStatement(env, scope), slackAudienceViolation(env, scope, roomId, proposedUserId),
  ]);
  return member?.results.length === 1 && violation?.results.length === 0;
}

/**
 * Everything that decides what this person may do in one room, from one D1 call. Each part means the
 * same as its own function: `isCollaborationWorkspaceMember`, `getCollaborationRoom`,
 * `getCollaborationMembership` and `isCollaborationSlackRoomAudienceAuthorized`.
 */
export async function readCollaborationRoomAccess(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
  actorId: string,
): Promise<{ workspaceMember: boolean; room: CollaborationRoomRow | null; membership: CollaborationMembershipRow | null; audienceAuthorized: boolean }> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const [room, membership, violation, member] = await env.AGENT_AUDIT.batch<Record<string, unknown>>([
    roomStatement(env, scope, roomId),
    membershipStatement(env, scope, roomId, actorId),
    slackAudienceViolation(env, scope, roomId),
    ...(scope.workspaceId === COLLAB_WORKSPACE_ID ? [] : [workspaceMemberStatement(env, scope)]),
  ]);
  const workspaceMember = scope.workspaceId === COLLAB_WORKSPACE_ID || member?.results.length === 1;
  const [roomRow] = room?.results ?? [], [membershipRow] = membership?.results ?? [];
  return {
    workspaceMember,
    room: roomRow ? rowRoom(roomRow) : null,
    membership: membershipRow ? rowMembership(membershipRow) : null,
    audienceAuthorized: workspaceMember && violation?.results.length === 0,
  };
}

/** The rooms this member may still read, checked in one D1 call for the whole list. */
export async function filterSlackAudienceAuthorizedRooms<T extends { roomId: string }>(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  rooms: T[],
): Promise<T[]> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  if (rooms.length === 0) return [];
  const [member, violations] = await Promise.all([
    isCollaborationWorkspaceMember(env, scope),
    env.AGENT_AUDIT.batch(rooms.map((room) => slackAudienceViolation(env, scope, room.roomId))),
  ]);
  return member ? rooms.filter((_, index) => violations[index]?.results.length === 0) : [];
}

/** Returns a row when the room has a Slack link whose audience is no longer allowed. */
function slackAudienceViolation(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
  proposedUserId?: string,
): D1PreparedStatement {
  return env.AGENT_AUDIT.prepare(
    `SELECT 1 FROM collaboration_slack_room_links l
     WHERE l.tenant_id=? AND l.workspace_id=? AND l.room_id=?
       AND (NOT ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))}
         OR (? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM json_each(?) policy
           WHERE json_extract(policy.value,'$.teamId')=l.team_id AND json_extract(policy.value,'$.channelId')=l.channel_id
             AND (json_extract(policy.value,'$.ownerId')=? OR EXISTS (SELECT 1 FROM json_each(json_extract(policy.value,'$.viewerIds')) viewer WHERE viewer.value=?)))))
     LIMIT 1`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, slackPolicies(env), proposedUserId ?? null,
    slackPolicies(env), proposedUserId ?? null, proposedUserId ?? null);
}

/** Of these rooms, the ones whose linked Slack channel still allows this audience. A room without a link always passes. */
export async function slackAudienceRoomIds(env: SlackCollaborationEnv, scope: CollaborationScope, roomIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(roomIds)];
  if (ids.length === 0) return new Set();
  const linked = await env.AGENT_AUDIT.prepare(
    `SELECT DISTINCT room_id FROM collaboration_slack_room_links
     WHERE tenant_id=? AND workspace_id=? AND room_id IN (SELECT value FROM json_each(?))`,
  ).bind(scope.tenantId, scope.workspaceId, JSON.stringify(ids)).all<{ room_id: string }>();
  const refused = new Set<string>();
  await Promise.all(linked.results.map(async ({ room_id: roomId }) => {
    if (!await isCollaborationSlackRoomAudienceAuthorized(env, scope, roomId)) refused.add(roomId);
  }));
  return new Set(ids.filter((id) => !refused.has(id)));
}

export const COLLAB_TENANT_ID = "self-hosted";
export const COLLAB_WORKSPACE_ID = "default";
export const COLLAB_MESSAGE_LIMIT = 200;
export const COLLAB_MESSAGE_PAGE_DEFAULT = 50;
export const COLLAB_MESSAGE_PAGE_MAX = 100;
export const COLLAB_SLACK_SOURCE_LIMIT = 1_000;
export const COLLAB_SLACK_LINK_LIMIT_PER_ROOM = 10;
export const COLLAB_SLACK_MESSAGES_PER_THREAD = 200;

const ALL_HUMAN_CAPABILITIES = COLLABORATION_CAPABILITIES;
const AGENT_CAPABILITIES: readonly CollaborationCapability[] = [
  "room.read",
  "message.send",
  "handoff.create",
  "task.cancel",
];

export interface CollaborationScope {
  tenantId: string;
  workspaceId: string;
  userId: string;
}

/** Explicit workspace selection never grants room access or employee capabilities. */
export function collaborationEmployeeOrgId(scope: Pick<CollaborationScope, "workspaceId">): string {
  return isTeamWorkspaceId(scope.workspaceId) ? `team:${scope.workspaceId}` : "self-hosted";
}

export async function ensureCollaborationScopeSchema(env: Pick<Env, "AGENT_AUDIT">, scope: Pick<CollaborationScope, "workspaceId">): Promise<void> {
  if (scope.workspaceId === COLLAB_WORKSPACE_ID) return;
  if (!isTeamWorkspaceId(scope.workspaceId)) throw new CollaborationStoreError("Workspace not found.", 404);
  // Imported lazily: the workspace store uses the collaboration schema during atomic revocation.
  const { ensureTeamWorkspacesSchema } = await import("./team-workspaces-store.js");
  await ensureTeamWorkspacesSchema(env);
}

/** These predicates are inside the same statement as the existing room/source authorization. */
export function teamMemberSql(scope: Pick<CollaborationScope, "workspaceId">, alias: string): string {
  if (!isTeamWorkspaceId(scope.workspaceId)) return scope.workspaceId === COLLAB_WORKSPACE_ID ? "1=1" : "0=1";
  return `EXISTS (SELECT 1 FROM team_workspace_memberships team_member
    WHERE team_member.tenant_id=${alias}.tenant_id AND team_member.workspace_id=${alias}.workspace_id
      AND team_member.user_id=${alias}.user_id AND team_member.status='active')`;
}

/**
 * A room owner manages the room. When no active owner is left, a workspace owner or admin who is
 * already in the room does. Never in a direct message: a third person would see a private exchange.
 */
function roomManagerSql(scope: Pick<CollaborationScope, "workspaceId">, alias: string): string {
  if (!isTeamWorkspaceId(scope.workspaceId)) return `${alias}.role='owner'`;
  return `(${alias}.role='owner' OR (${alias}.actor_kind='human'
    AND EXISTS (SELECT 1 FROM team_workspace_memberships admin WHERE admin.tenant_id=${alias}.tenant_id AND admin.workspace_id=${alias}.workspace_id
      AND admin.user_id=${alias}.user_id AND admin.status='active' AND admin.role IN ('owner','admin'))
    AND EXISTS (SELECT 1 FROM collaboration_rooms managed WHERE managed.tenant_id=${alias}.tenant_id AND managed.workspace_id=${alias}.workspace_id
      AND managed.room_id=${alias}.room_id AND managed.kind<>'dm')
    AND NOT EXISTS (SELECT 1 FROM collaboration_memberships holder WHERE holder.tenant_id=${alias}.tenant_id AND holder.workspace_id=${alias}.workspace_id
      AND holder.room_id=${alias}.room_id AND holder.role='owner' AND holder.status='active' AND ${teamMemberSql(scope, "holder")})))`;
}

export async function canManageCollaborationRoom(env: Pick<Env, "AGENT_AUDIT">, scope: CollaborationScope, roomId: string): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  return Boolean(await env.AGENT_AUDIT.prepare(
    `SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.user_id=? AND m.status='active' AND ${teamMemberSql(scope, "m")} AND ${roomManagerSql(scope, "m")}`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, scope.userId).first());
}

export async function isCollaborationWorkspaceMember(env: Pick<Env, "AGENT_AUDIT">, scope: CollaborationScope, userId = scope.userId): Promise<boolean> {
  if (scope.workspaceId === COLLAB_WORKSPACE_ID) return true;
  if (!isTeamWorkspaceId(scope.workspaceId)) return false;
  await ensureCollaborationScopeSchema(env, scope);
  return Boolean(await workspaceMemberStatement(env, scope, userId).first());
}

function workspaceMemberStatement(env: Pick<Env, "AGENT_AUDIT">, scope: CollaborationScope, userId = scope.userId): D1PreparedStatement {
  return env.AGENT_AUDIT.prepare(`SELECT 1 FROM team_workspace_memberships WHERE tenant_id=? AND workspace_id=? AND user_id=? AND status='active'`)
    .bind(scope.tenantId, scope.workspaceId, userId.trim().toLowerCase());
}

export interface CollaborationRoomRow {
  roomId: string;
  tenantId: string;
  workspaceId: string;
  title: string;
  visibility: CollaborationVisibility;
  createdByUserId: string;
  createdAt: number;
  memberCount?: number;
}

export interface CollaborationMembershipRow {
  roomId: string;
  tenantId: string;
  workspaceId: string;
  userId: string;
  displayName: string;
  actorId: string;
  actorKind: CollaborationActorKind;
  role: CollaborationRole;
  status: "active" | "removed";
  capabilities: CollaborationCapability[];
  profileVersion: number | null;
  createdAt: number;
  removedAt: number | null;
}

export interface CollaborationMessageRow {
  messageId: string;
  tenantId: string;
  workspaceId: string;
  roomId: string;
  senderUserId: string;
  senderActorId: string;
  senderKind: CollaborationActorKind;
  body: string;
  profileVersion: number | null;
  sourceRunId?: string | null;
  sourceHandoffId?: string | null;
  sourceArtifactRefs?: CollaborationSourceArtifactRef[];
  sourceSlackEventId?: string | null;
  sourceSlackTeamId?: string | null;
  sourceSlackChannelId?: string | null;
  sourceSlackThreadTs?: string | null;
  sourceSlackUserId?: string | null;
  threadRootId?: string | null;
  messageKind?: string | null;
  payloadJson?: string | null;
  alsoInChannel?: boolean;
  editedAt?: number | null;
  deletedAt?: number | null;
  mirroredFrom?: MirroredProvider | null;
  /** The name in Slack or Teams. The author of a mirrored message is not always a member here. */
  senderName?: string;
  createdAt: number;
}

export type MirroredProvider = "slack" | "teams";

export interface CollaborationSourceArtifactRef {
  index: number;
  path: string;
  artifactId?: string;
  version?: number;
  sha256?: string;
}

export interface CollaborationSlackSourceRow {
  teamId: string;
  channelId: string;
  threadTs: string;
  lastSeenAt: number;
  lastUserId: string;
  mappedRoomId?: string;
}

export interface CollaborationSlackLinkRow {
  linkId: string;
  roomId: string;
  ownerUserId: string;
  teamId: string;
  channelId: string;
  threadTs: string;
  status: "active" | "revoked";
  createdAt: number;
  revokedAt: number | null;
}

export interface CollaborationSlackDeliveryIntentRow {
  intentId: string;
  roomId: string;
  linkId: string;
  messageId: string;
  createdByUserId: string;
  channelId: string;
  teamId: string;
  threadTs: string;
  content: string;
  contentHash: string;
  status: "pending" | "blocked";
  deliveryStatus: "awaiting_approval" | "approved" | "sending" | "sent" | "blocked" | "failed" | "unknown";
  createdAt: number;
  approvedByUserId: string | null;
  approvedAt: number | null;
  receiptTs: string | null;
  outcomeDetail: string | null;
}

export interface CollaborationHandoffRow {
  handoffId: string;
  tenantId: string;
  workspaceId: string;
  roomId: string;
  taskId: string;
  senderUserId: string;
  senderActorId: string;
  recipientUserId: string;
  recipientActorId: string;
  parentHandoffId: string | null;
  rootHandoffId: string;
  depth: number;
  ancestorHandoffIds: string[];
  remainingBudget: number;
  grantedCapabilities: CollaborationCapability[];
  profileVersion: number | null;
  status: "active" | "cancelled";
  createdAt: number;
  cancelledAt: number | null;
  approvalId?: string | null;
  runId?: string | null;
  /** Exact historical owner DO; collaboration actor identities remain normalized. */
  executorAgentName?: string | null;
}

export class CollaborationStoreError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "CollaborationStoreError";
  }
}

function rowRoom(row: Record<string, unknown>): CollaborationRoomRow {
  return {
    roomId: String(row.room_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    visibility: row.visibility as CollaborationVisibility,
    createdByUserId: String(row.created_by_user_id),
    createdAt: Number(row.created_at),
    ...(row.member_count !== undefined ? { memberCount: Number(row.member_count) } : {}),
  };
}

function rowMembership(row: Record<string, unknown>): CollaborationMembershipRow {
  let capabilities: CollaborationCapability[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.capabilities_json));
    if (Array.isArray(parsed))
      capabilities = parsed.filter((item): item is CollaborationCapability =>
        (COLLABORATION_CAPABILITIES as readonly unknown[]).includes(item),
      );
  } catch {
    /* Invalid stored grants fail closed. */
  }
  return {
    roomId: String(row.room_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    userId: String(row.user_id),
    displayName: (typeof row.person_name === "string" && row.person_name.trim()) || String(row.display_name),
    actorId: String(row.actor_id),
    actorKind: row.actor_kind as CollaborationActorKind,
    role: row.role as CollaborationRole,
    status: row.status as "active" | "removed",
    capabilities,
    profileVersion: row.profile_version === null ? null : Number(row.profile_version),
    createdAt: Number(row.created_at),
    removedAt: row.removed_at === null ? null : Number(row.removed_at),
  };
}

function rowMessage(row: Record<string, unknown>): CollaborationMessageRow {
  let sourceArtifactRefs: CollaborationSourceArtifactRef[] | undefined;
  if (typeof row.source_artifact_refs_json === "string") {
    try {
      const parsed: unknown = JSON.parse(row.source_artifact_refs_json);
      if (Array.isArray(parsed)) {
        sourceArtifactRefs = parsed.filter(
          (item): item is CollaborationSourceArtifactRef =>
            typeof item === "object" && item !== null &&
            Number.isSafeInteger((item as CollaborationSourceArtifactRef).index) &&
            typeof (item as CollaborationSourceArtifactRef).path === "string",
        );
      }
    } catch {
      /* Stored source references are optional; malformed metadata is hidden. */
    }
  }
  return {
    messageId: String(row.message_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    roomId: String(row.room_id),
    senderUserId: String(row.sender_user_id),
    senderActorId: String(row.sender_actor_id),
    senderKind: row.sender_kind as CollaborationActorKind,
    body: String(row.body),
    profileVersion: row.profile_version === null ? null : Number(row.profile_version),
    ...(typeof row.source_run_id === "string" ? { sourceRunId: row.source_run_id } : {}),
    ...(typeof row.source_handoff_id === "string" ? { sourceHandoffId: row.source_handoff_id } : {}),
    ...(sourceArtifactRefs ? { sourceArtifactRefs } : {}),
    ...(typeof row.source_slack_event_id === "string"
      ? {
          sourceSlackEventId: row.source_slack_event_id,
          sourceSlackTeamId: String(row.source_slack_team_id ?? ""),
          sourceSlackChannelId: String(row.source_slack_channel_id ?? ""),
          sourceSlackThreadTs: String(row.source_slack_thread_ts ?? ""),
          sourceSlackUserId: String(row.source_slack_user_id ?? ""),
        }
      : {}),
    ...(typeof row.thread_root_id === "string" ? { threadRootId: row.thread_root_id } : {}),
    ...(typeof row.message_kind === "string" ? { messageKind: row.message_kind } : {}),
    ...(typeof row.payload_json === "string" ? { payloadJson: row.payload_json } : {}),
    ...(row.also_in_channel ? { alsoInChannel: true } : {}),
    ...(typeof row.edited_at === "number" ? { editedAt: row.edited_at } : {}),
    ...(typeof row.deleted_at === "number" ? { deletedAt: row.deleted_at } : {}),
    ...(row.mirrored_provider === "slack" || row.mirrored_provider === "teams" ? { mirroredFrom: row.mirrored_provider, ...(typeof row.author_name === "string" ? { senderName: row.author_name } : {}) } : {}),
    createdAt: Number(row.created_at),
  };
}

function rowSlackLink(row: Record<string, unknown>): CollaborationSlackLinkRow {
  return {
    linkId: String(row.link_id),
    roomId: String(row.room_id),
    ownerUserId: String(row.owner_user_id),
    teamId: String(row.team_id),
    channelId: String(row.channel_id),
    threadTs: String(row.thread_ts),
    status: row.status as "active" | "revoked",
    createdAt: Number(row.created_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
  };
}

function rowSlackSource(row: Record<string, unknown>): CollaborationSlackSourceRow {
  return {
    teamId: String(row.team_id),
    channelId: String(row.channel_id),
    threadTs: String(row.thread_ts),
    lastSeenAt: Number(row.last_seen_at),
    lastUserId: String(row.last_user_id),
    ...(typeof row.mapped_room_id === "string" ? { mappedRoomId: row.mapped_room_id } : {}),
  };
}

function rowSlackIntent(row: Record<string, unknown>): CollaborationSlackDeliveryIntentRow {
  return {
    intentId: String(row.intent_id),
    roomId: String(row.room_id),
    linkId: String(row.link_id),
    messageId: String(row.message_id),
    createdByUserId: String(row.created_by_user_id),
    channelId: String(row.channel_id),
    teamId: String(row.team_id ?? ""),
    threadTs: String(row.thread_ts),
    content: String(row.content ?? ""),
    contentHash: String(row.content_hash ?? ""),
    status: row.status as "pending" | "blocked",
    deliveryStatus: row.delivery_status as CollaborationSlackDeliveryIntentRow["deliveryStatus"],
    createdAt: Number(row.created_at),
    approvedByUserId: typeof row.approved_by_user_id === "string" ? row.approved_by_user_id : null,
    approvedAt: row.approved_at == null ? null : Number(row.approved_at),
    receiptTs: typeof row.receipt_ts === "string" ? row.receipt_ts : null,
    outcomeDetail: typeof row.outcome_detail === "string" ? row.outcome_detail : null,
  };
}

function rowHandoff(row: Record<string, unknown>): CollaborationHandoffRow {
  let ancestors: string[] = [];
  let grants: CollaborationCapability[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.ancestor_handoff_ids_json));
    if (Array.isArray(parsed)) ancestors = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    /* fail closed */
  }
  try {
    const parsed: unknown = JSON.parse(String(row.granted_capabilities_json));
    if (Array.isArray(parsed))
      grants = parsed.filter((x): x is CollaborationCapability =>
        (COLLABORATION_CAPABILITIES as readonly unknown[]).includes(x),
      );
  } catch {
    /* fail closed */
  }
  return {
    handoffId: String(row.handoff_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    roomId: String(row.room_id),
    taskId: String(row.task_id),
    senderUserId: String(row.sender_user_id),
    senderActorId: String(row.sender_actor_id),
    recipientUserId: String(row.recipient_user_id),
    recipientActorId: String(row.recipient_actor_id),
    parentHandoffId: row.parent_handoff_id === null ? null : String(row.parent_handoff_id),
    rootHandoffId: String(row.root_handoff_id),
    depth: Number(row.depth),
    ancestorHandoffIds: ancestors,
    remainingBudget: Number(row.remaining_budget),
    grantedCapabilities: grants,
    profileVersion: row.profile_version === null ? null : Number(row.profile_version),
    status: row.status as "active" | "cancelled",
    createdAt: Number(row.created_at),
    cancelledAt: row.cancelled_at === null ? null : Number(row.cancelled_at),
    ...(typeof row.approval_id === "string" ? { approvalId: row.approval_id } : {}),
    ...(typeof row.run_id === "string" ? { runId: row.run_id } : {}),
    ...(typeof row.executor_agent_name === "string" ? { executorAgentName: row.executor_agent_name } : {}),
  };
}

export async function createCollaborationRoom(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: { roomId: string; title: string; visibility: CollaborationVisibility; createdAt: number },
): Promise<CollaborationRoomRow> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const db = env.AGENT_AUDIT;
  await db.batch([
    db
      .prepare(
        `INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at) SELECT ?,?,?,?,?,?,? ${isTeamWorkspaceId(scope.workspaceId) ? "WHERE EXISTS (SELECT 1 FROM team_workspace_memberships creator WHERE creator.tenant_id=? AND creator.workspace_id=? AND creator.user_id=? AND creator.status='active')" : ""}`,
      )
      .bind(
        input.roomId,
        scope.tenantId,
        scope.workspaceId,
        input.title,
        input.visibility,
        scope.userId,
        input.createdAt,
        ...(isTeamWorkspaceId(scope.workspaceId) ? [scope.tenantId, scope.workspaceId, scope.userId] : []),
      ),
    db
      .prepare(
        `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at) SELECT ?,?,?,?,?,?,'human','owner','active',?,NULL,? WHERE EXISTS (SELECT 1 FROM collaboration_rooms r WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=? AND r.created_by_user_id=?)`,
      )
      .bind(
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        scope.userId,
        scope.userId,
        humanActorId(scope.userId),
        JSON.stringify(ALL_HUMAN_CAPABILITIES),
        input.createdAt,
        scope.tenantId, scope.workspaceId, input.roomId, scope.userId,
      ),
  ]);
  if (!await rowExists(db,
    `SELECT 1 FROM collaboration_memberships m
     JOIN collaboration_rooms r ON r.tenant_id=m.tenant_id AND r.workspace_id=m.workspace_id AND r.room_id=m.room_id
     WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.actor_id=?
       AND m.role='owner' AND m.status='active'`,
    [scope.tenantId, scope.workspaceId, input.roomId, humanActorId(scope.userId)],
  )) {
    throw new CollaborationStoreError("Workspace not found.", 404);
  }
  return {
    roomId: input.roomId,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    title: input.title,
    visibility: input.visibility,
    createdByUserId: scope.userId,
    createdAt: input.createdAt,
    memberCount: 1,
  };
}

export function humanActorId(userId: string): string {
  return `human:${userId}`;
}

export async function listCollaborationRooms(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
): Promise<CollaborationRoomRow[]> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT DISTINCT r.*, (SELECT COUNT(*) FROM collaboration_memberships m WHERE m.tenant_id=r.tenant_id AND m.workspace_id=r.workspace_id AND m.room_id=r.room_id AND m.status='active' AND ${teamMemberSql(scope, 'm')}) AS member_count FROM collaboration_rooms r JOIN collaboration_memberships mine ON mine.tenant_id=r.tenant_id AND mine.workspace_id=r.workspace_id AND mine.room_id=r.room_id WHERE r.tenant_id=? AND r.workspace_id=? AND mine.user_id=? AND mine.status='active' AND ${teamMemberSql(scope, 'mine')} ORDER BY r.created_at DESC LIMIT 100`,
  )
    .bind(scope.tenantId, scope.workspaceId, scope.userId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowRoom);
}

export async function getCollaborationRoom(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
): Promise<CollaborationRoomRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await roomStatement(env, scope, roomId).first<Record<string, unknown>>();
  return row ? rowRoom(row) : null;
}

function roomStatement(env: Pick<Env, "AGENT_AUDIT">, scope: CollaborationScope, roomId: string): D1PreparedStatement {
  return env.AGENT_AUDIT.prepare(
    `SELECT r.* FROM collaboration_rooms r WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=? AND EXISTS (SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=r.tenant_id AND m.workspace_id=r.workspace_id AND m.room_id=r.room_id AND m.user_id=? AND m.status='active' AND ${teamMemberSql(scope, 'm')})`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, scope.userId);
}

export async function getCollaborationMembership(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  actorId: string,
): Promise<CollaborationMembershipRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await membershipStatement(env, scope, roomId, actorId).first<Record<string, unknown>>();
  return row ? rowMembership(row) : null;
}

function membershipStatement(env: Pick<Env, "AGENT_AUDIT">, scope: CollaborationScope, roomId: string, actorId: string): D1PreparedStatement {
  return env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_memberships WHERE tenant_id=? AND workspace_id=? AND room_id=? AND actor_id=? AND user_id=? AND status='active' AND ${teamMemberSql(scope, 'collaboration_memberships')}`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, actorId, scope.userId);
}

export async function getActiveCollaborationMembership(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: Omit<CollaborationScope, "userId">,
  roomId: string,
  actorId: string,
): Promise<CollaborationMembershipRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_memberships WHERE tenant_id=? AND workspace_id=? AND room_id=? AND actor_id=? AND status='active' AND ${teamMemberSql(scope, 'collaboration_memberships')}`,
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, actorId)
    .first<Record<string, unknown>>();
  return row ? rowMembership(row) : null;
}

export async function listCollaborationMemberships(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
): Promise<CollaborationMembershipRow[]> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT *,CASE WHEN actor_kind='human' THEN ${teamDisplayNameSql("collaboration_memberships.user_id")} END AS person_name FROM collaboration_memberships WHERE tenant_id=? AND workspace_id=? AND room_id=? AND status='active' AND ${teamMemberSql(scope, 'collaboration_memberships')} AND EXISTS (SELECT 1 FROM collaboration_memberships reader WHERE reader.tenant_id=? AND reader.workspace_id=? AND reader.room_id=? AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')}) ORDER BY role,created_at`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
    )
    .all<Record<string, unknown>>();
  return filterEmployeesByAccess(env, scope, (rows.results ?? []).map(rowMembership), "view", (row) => row.actorKind === "agent" ? row.actorId : null);
}

/** Provider a room message was mirrored in from, or NULL for a message authored in Shiba. */
const MIRRORED_PROVIDER_SQL = `COALESCE(
  (SELECT s.provider FROM sync_message_map s WHERE s.tenant_id=collaboration_messages.tenant_id AND s.workspace_id=collaboration_messages.workspace_id
     AND s.room_id=collaboration_messages.room_id AND s.message_id=collaboration_messages.message_id AND s.direction='inbound' LIMIT 1),
  CASE WHEN collaboration_messages.source_slack_event_id IS NOT NULL OR collaboration_messages.message_id LIKE 'smsg\\_%' ESCAPE '\\'
         OR collaboration_messages.message_id LIKE 'slack\\_evt\\_%' ESCAPE '\\' THEN 'slack'
       WHEN collaboration_messages.message_id LIKE 'tmsg\\_%' ESCAPE '\\' OR collaboration_messages.message_id LIKE 'tdmmsg\\_%' ESCAPE '\\' THEN 'teams' END)`;
const AUTHOR_NAME_SQL = `(SELECT author.display_name FROM collaboration_memberships author WHERE author.tenant_id=collaboration_messages.tenant_id
  AND author.workspace_id=collaboration_messages.workspace_id AND author.room_id=collaboration_messages.room_id AND author.actor_id=collaboration_messages.sender_actor_id)`;

/** A message's place in room order: created_at, then message_id to break ties. */
export interface CollaborationMessagePosition {
  createdAt: number;
  messageId: string;
}

export interface CollaborationMessagePage {
  messages: CollaborationMessageRow[];
  /** Reads the page before the oldest message here; null when this page reaches the room's first message. */
  olderCursor: string | null;
}

export function encodeCollaborationMessageCursor(position: CollaborationMessagePosition): string {
  return Buffer.from(JSON.stringify([position.createdAt, position.messageId]), "utf8").toString("base64url");
}

export function parseCollaborationMessageCursor(cursor: string): CollaborationMessagePosition | null {
  if (!cursor || cursor.length > 512) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(decoded) || decoded.length !== 2) return null;
    const [createdAt, messageId] = decoded as [unknown, unknown];
    if (!Number.isSafeInteger(createdAt) || (createdAt as number) < 0) return null;
    if (typeof messageId !== "string" || !messageId || messageId.length > 256) return null;
    return { createdAt: createdAt as number, messageId };
  } catch {
    return null;
  }
}

/** Newest `limit` messages strictly before `before` (or the newest overall), oldest first. */
export async function listCollaborationMessagePage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  page: { before?: CollaborationMessagePosition; limit: number },
): Promise<CollaborationMessagePage> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const before = page.before;
  // The "+" keeps EXISTS a plain check. Without it, SQLite reads and sorts the whole room for one page.
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT collaboration_messages.*, ${MIRRORED_PROVIDER_SQL} AS mirrored_provider, ${AUTHOR_NAME_SQL} AS author_name FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND room_id=?${before ? " AND (created_at<? OR (created_at=? AND message_id<?))" : ""} AND +EXISTS (SELECT 1 FROM collaboration_memberships reader WHERE reader.tenant_id=? AND reader.workspace_id=? AND reader.room_id=? AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')}) ORDER BY created_at DESC,message_id DESC LIMIT ?`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      ...(before ? [before.createdAt, before.createdAt, before.messageId] : []),
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
      page.limit + 1,
    )
    .all<Record<string, unknown>>();
  const newestFirst = (rows.results ?? []).slice(0, page.limit).map(rowMessage);
  const oldest = newestFirst.at(-1);
  return {
    messages: newestFirst.reverse(),
    olderCursor: (rows.results ?? []).length > page.limit && oldest
      ? encodeCollaborationMessageCursor({ createdAt: oldest.createdAt, messageId: oldest.messageId })
      : null,
  };
}

export async function listCollaborationMessages(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
): Promise<CollaborationMessageRow[]> {
  return (await listCollaborationMessagePage(env, scope, roomId, { limit: COLLAB_MESSAGE_LIMIT })).messages;
}

export async function listCollaborationHandoffs(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
): Promise<Array<CollaborationHandoffRow & CollaborationHandoffBudgetState>> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT h.*, COALESCE(b.remaining, 0) AS current_root_budget
     FROM collaboration_handoffs h LEFT JOIN collaboration_handoff_budgets b
       ON b.tenant_id=h.tenant_id AND b.workspace_id=h.workspace_id AND b.room_id=h.room_id
       AND b.task_id=h.task_id AND b.root_handoff_id=h.root_handoff_id
     WHERE h.tenant_id=? AND h.workspace_id=? AND h.room_id=? AND EXISTS (
       SELECT 1 FROM collaboration_memberships reader WHERE reader.tenant_id=? AND reader.workspace_id=?
         AND reader.room_id=? AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')})
     ORDER BY h.created_at DESC LIMIT 100`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
    )
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((row) => ({
    ...rowHandoff(row),
    currentRootBudget: Number(row.current_root_budget),
  }));
}

/** Room ids only, to skip rooms without work. The caller still checks each room before it shows anything. */
export async function listRoomIdsWithHandoffs(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: Pick<CollaborationScope, "tenantId" | "workspaceId">,
): Promise<Set<string>> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT r.room_id FROM collaboration_rooms r WHERE r.tenant_id=? AND r.workspace_id=? AND EXISTS (
       SELECT 1 FROM collaboration_handoffs h WHERE h.tenant_id=r.tenant_id AND h.workspace_id=r.workspace_id AND h.room_id=r.room_id)`,
  ).bind(scope.tenantId, scope.workspaceId).all<{ room_id: string }>();
  return new Set(rows.results.map((row) => row.room_id));
}

/** Fetch every record in one bounded handoff tree, independent of the UI's recent-history cap. */
export async function listCollaborationHandoffsForRoot(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  rootHandoffId: string,
): Promise<CollaborationHandoffRow[]> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_handoffs h
     WHERE h.tenant_id=? AND h.workspace_id=? AND h.room_id=? AND h.root_handoff_id=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships reader
         WHERE reader.tenant_id=h.tenant_id AND reader.workspace_id=h.workspace_id
           AND reader.room_id=h.room_id AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')})
     ORDER BY h.depth ASC,h.created_at ASC,h.handoff_id ASC`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, rootHandoffId, scope.userId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowHandoff);
}

export async function addCollaborationMember(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
  input: {
    userId: string;
    displayName: string;
    actorId: string;
    kind: CollaborationActorKind;
    profileVersion?: number;
    createdAt: number;
  },
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  if (!await isCollaborationWorkspaceMember(env, scope) || !await isCollaborationWorkspaceMember(env, scope, input.userId)) return false;
  const caps = input.kind === "human" ? ALL_HUMAN_CAPABILITIES : AGENT_CAPABILITIES;
  const role = input.kind === "human" ? "member" : "agent";
  const result = await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at) SELECT ?,?,?,?,?,?,?,?,'active',?,?,? WHERE EXISTS (SELECT 1 FROM collaboration_memberships manager WHERE manager.tenant_id=? AND manager.workspace_id=? AND manager.room_id=? AND manager.user_id=? AND ${roomManagerSql(scope, 'manager')} AND manager.status='active' AND ${teamMemberSql(scope, 'manager')}) AND EXISTS (SELECT 1 FROM collaboration_rooms r WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=?)
      ${isTeamWorkspaceId(scope.workspaceId) ? "AND EXISTS (SELECT 1 FROM team_workspace_memberships target WHERE target.tenant_id=? AND target.workspace_id=? AND target.user_id=? AND target.status='active')" : ""}
      AND NOT EXISTS (SELECT 1 FROM collaboration_slack_room_links l
        WHERE l.tenant_id=? AND l.workspace_id=? AND l.room_id=?
          AND (NOT ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))}
            OR NOT EXISTS (SELECT 1 FROM json_each(?) policy
              WHERE json_extract(policy.value,'$.teamId')=l.team_id AND json_extract(policy.value,'$.channelId')=l.channel_id
                AND (json_extract(policy.value,'$.ownerId')=? OR EXISTS (SELECT 1 FROM json_each(json_extract(policy.value,'$.viewerIds')) viewer WHERE viewer.value=?)))))
      ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET user_id=excluded.user_id, display_name=excluded.display_name, actor_kind=excluded.actor_kind, role=excluded.role, status='active', capabilities_json=excluded.capabilities_json, profile_version=excluded.profile_version, removed_at=NULL WHERE collaboration_memberships.status='removed' RETURNING actor_id`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      input.userId,
      input.displayName,
      input.actorId,
      input.kind,
      role,
      JSON.stringify(caps),
      input.kind === "agent" ? (input.profileVersion ?? 1) : null,
      input.createdAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      ...(isTeamWorkspaceId(scope.workspaceId) ? [scope.tenantId, scope.workspaceId, input.userId] : []),
      scope.tenantId,
      scope.workspaceId,
      roomId,
      slackPolicies(env),
      slackPolicies(env),
      input.userId,
      input.userId,
    )
    .all();
  return result.results.length === 1;
}

/** CAS-pin an owner-bound executor; team addresses are isolated and never private-session registrations. */
export async function pinCollaborationHandoffExecutor(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: Pick<CollaborationScope, "tenantId" | "workspaceId">,
  handoffId: string,
  executorAgentName: string,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const handoff = await env.AGENT_AUDIT.prepare(`SELECT sender_user_id FROM collaboration_handoffs
    WHERE tenant_id=? AND workspace_id=? AND handoff_id=?
      AND (SELECT COUNT(*) FROM collaboration_handoffs duplicate WHERE duplicate.handoff_id=collaboration_handoffs.handoff_id)=1`)
    .bind(scope.tenantId, scope.workspaceId, handoffId).first<{ sender_user_id: string }>();
  if (!handoff) return false;
  const identity = collaborationExecutorIdentity({ ...scope, senderUserId: handoff.sender_user_id, executorAgentName });
  if (!identity) return false;
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_handoffs SET executor_agent_name=?
     WHERE tenant_id=? AND workspace_id=? AND handoff_id=? AND sender_user_id=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships current_sender WHERE current_sender.tenant_id=collaboration_handoffs.tenant_id AND current_sender.workspace_id=collaboration_handoffs.workspace_id AND current_sender.room_id=collaboration_handoffs.room_id AND current_sender.user_id=collaboration_handoffs.sender_user_id AND current_sender.actor_id=collaboration_handoffs.sender_actor_id AND current_sender.status='active' AND ${teamMemberSql(scope, 'current_sender')})
       AND EXISTS (SELECT 1 FROM collaboration_memberships current_recipient WHERE current_recipient.tenant_id=collaboration_handoffs.tenant_id AND current_recipient.workspace_id=collaboration_handoffs.workspace_id AND current_recipient.room_id=collaboration_handoffs.room_id AND current_recipient.user_id=collaboration_handoffs.recipient_user_id AND current_recipient.actor_id=collaboration_handoffs.recipient_actor_id AND current_recipient.status='active' AND ${teamMemberSql(scope, 'current_recipient')})
       AND (executor_agent_name IS NULL OR executor_agent_name=?)`,
  ).bind(executorAgentName, scope.tenantId, scope.workspaceId, handoffId, identity.ownerId.trim().toLowerCase(), executorAgentName).run();
  return Number(result.meta?.changes ?? 0) === 1;
}

/** Atomically attach the normal approval-gated run pointer to a room handoff. */
export async function linkCollaborationHandoffRun(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  handoffId: string,
  approvalId: string,
  runId: string,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_handoffs SET approval_id=?,run_id=?
     WHERE tenant_id=? AND workspace_id=? AND handoff_id=? AND sender_user_id=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships current_sender WHERE current_sender.tenant_id=collaboration_handoffs.tenant_id AND current_sender.workspace_id=collaboration_handoffs.workspace_id AND current_sender.room_id=collaboration_handoffs.room_id AND current_sender.user_id=collaboration_handoffs.sender_user_id AND current_sender.actor_id=collaboration_handoffs.sender_actor_id AND current_sender.status='active' AND ${teamMemberSql(scope, 'current_sender')})
       AND EXISTS (SELECT 1 FROM collaboration_memberships current_recipient WHERE current_recipient.tenant_id=collaboration_handoffs.tenant_id AND current_recipient.workspace_id=collaboration_handoffs.workspace_id AND current_recipient.room_id=collaboration_handoffs.room_id AND current_recipient.user_id=collaboration_handoffs.recipient_user_id AND current_recipient.actor_id=collaboration_handoffs.recipient_actor_id AND current_recipient.status='active' AND ${teamMemberSql(scope, 'current_recipient')})
       AND status='active' AND (approval_id IS NULL OR approval_id=?) AND (run_id IS NULL OR run_id=?)`,
  )
    .bind(
      approvalId,
      runId,
      scope.tenantId,
      scope.workspaceId,
      handoffId,
      scope.userId,
      approvalId,
      runId,
    )
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function removeCollaborationMember(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  actorId: string,
  removedAt: number,
): Promise<{ changed: boolean; affectedRootIds: string[] }> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const results = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_memberships SET status='removed',removed_at=? WHERE tenant_id=? AND workspace_id=? AND room_id=? AND actor_id=? AND role<>'owner' AND status='active' AND EXISTS (SELECT 1 FROM collaboration_memberships manager WHERE manager.tenant_id=? AND manager.workspace_id=? AND manager.room_id=? AND manager.user_id=? AND ${roomManagerSql(scope, 'manager')} AND manager.status='active' AND ${teamMemberSql(scope, 'manager')}) RETURNING actor_id`,
    ).bind(
      removedAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      actorId,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
    ),
    env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_slack_delivery_intents
         SET status='blocked',delivery_status='blocked',outcome_detail='A message author or approver was removed from this room.'
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND status='pending'
         AND delivery_status IN ('awaiting_approval','approved')
         AND EXISTS (SELECT 1 FROM collaboration_memberships removed WHERE removed.tenant_id=? AND removed.workspace_id=? AND removed.room_id=? AND removed.actor_id=? AND removed.actor_kind='human' AND removed.status='removed' AND removed.removed_at=?)
         AND (created_by_user_id=(SELECT user_id FROM collaboration_memberships removed WHERE removed.tenant_id=? AND removed.workspace_id=? AND removed.room_id=? AND removed.actor_id=? AND removed.actor_kind='human' AND removed.status='removed' AND removed.removed_at=?)
           OR approved_by_user_id=(SELECT user_id FROM collaboration_memberships removed WHERE removed.tenant_id=? AND removed.workspace_id=? AND removed.room_id=? AND removed.actor_id=? AND removed.actor_kind='human' AND removed.status='removed' AND removed.removed_at=?))`,
    ).bind(
      scope.tenantId, scope.workspaceId, roomId,
      scope.tenantId, scope.workspaceId, roomId, actorId, removedAt,
      scope.tenantId, scope.workspaceId, roomId, actorId, removedAt,
      scope.tenantId, scope.workspaceId, roomId, actorId, removedAt,
    ),
    env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_handoffs SET status='cancelled',cancelled_at=?
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND status='active'
         AND root_handoff_id IN (
           SELECT affected.root_handoff_id FROM collaboration_handoffs affected
           WHERE affected.tenant_id=? AND affected.workspace_id=? AND affected.room_id=?
             AND affected.status='active' AND (affected.sender_actor_id=? OR affected.recipient_actor_id=?)
         ) RETURNING root_handoff_id`,
    ).bind(removedAt, scope.tenantId, scope.workspaceId, roomId,
      scope.tenantId, scope.workspaceId, roomId, actorId, actorId),
  ]);
  const changedHandoffs = (results[2]?.results ?? []) as Array<{ root_handoff_id?: unknown }>;
  return {
    changed: results[0]?.results.length === 1,
    affectedRootIds: [...new Set(changedHandoffs.flatMap((row) =>
      typeof row.root_handoff_id === "string" ? [row.root_handoff_id] : []))],
  };
}

export async function createCollaborationMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: CollaborationMessageRow,
): Promise<CollaborationMessageRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,profile_version,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.user_id=? AND m.actor_id=? AND m.actor_kind=? AND m.status='active' AND ${teamMemberSql(scope, 'm')} AND EXISTS (SELECT 1 FROM collaboration_rooms r WHERE r.tenant_id=m.tenant_id AND r.workspace_id=m.workspace_id AND r.room_id=m.room_id)) RETURNING *`,
  )
    .bind(
      input.messageId,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      scope.userId,
      input.senderActorId,
      input.senderKind,
      input.body,
      input.profileVersion,
      input.createdAt,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      scope.userId,
      input.senderActorId,
      input.senderKind,
    )
    .first<Record<string, unknown>>();
  return row ? rowMessage(row) : null;
}

/** Persist a deterministic employee reply only for its active, linked, pinned run. */
export async function createCollaborationAgentReply(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: {
    messageId: string;
    roomId: string;
    handoffId: string;
    runId: string;
    agentUserId: string;
    agentActorId: string;
    profileVersion: number;
    body: string;
    sourceArtifactRefs: CollaborationSourceArtifactRef[];
    createdAt: number;
  },
): Promise<CollaborationMessageRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,profile_version,source_run_id,source_handoff_id,source_artifact_refs_json,created_at)
     SELECT ?,?,?,?,?,?,'agent',?,?,?,?,?,?
     WHERE EXISTS (
       SELECT 1 FROM collaboration_handoffs h
       JOIN collaboration_handoffs root ON root.tenant_id=h.tenant_id AND root.workspace_id=h.workspace_id AND root.handoff_id=h.root_handoff_id
       JOIN collaboration_memberships current_sender ON current_sender.tenant_id=h.tenant_id AND current_sender.workspace_id=h.workspace_id AND current_sender.room_id=h.room_id AND current_sender.user_id=h.sender_user_id AND current_sender.actor_id=h.sender_actor_id AND current_sender.status='active' AND ${teamMemberSql(scope, 'current_sender')}
       JOIN collaboration_memberships agent ON agent.tenant_id=h.tenant_id AND agent.workspace_id=h.workspace_id AND agent.room_id=h.room_id AND agent.user_id=h.recipient_user_id AND agent.actor_id=h.recipient_actor_id AND agent.actor_kind='agent' AND agent.profile_version=h.profile_version AND agent.status='active' AND ${teamMemberSql(scope, 'agent')}
       JOIN collaboration_memberships reader ON reader.tenant_id=h.tenant_id AND reader.workspace_id=h.workspace_id AND reader.room_id=h.room_id AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')}
       WHERE h.tenant_id=? AND h.workspace_id=? AND h.room_id=? AND h.handoff_id=? AND h.run_id=? AND h.recipient_actor_id=? AND h.profile_version=? AND h.status='active' AND root.status='active'
     ) ON CONFLICT DO NOTHING RETURNING *`,
  )
    .bind(
      input.messageId,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      input.agentUserId,
      input.agentActorId,
      input.body,
      input.profileVersion,
      input.runId,
      input.handoffId,
      JSON.stringify(input.sourceArtifactRefs),
      input.createdAt,
      scope.userId,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      input.handoffId,
      input.runId,
      input.agentActorId,
      input.profileVersion,
    )
    .first<Record<string, unknown>>();
  if (row) return rowMessage(row);
  const existing = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND room_id=? AND source_run_id=? AND EXISTS (SELECT 1 FROM collaboration_memberships reader WHERE reader.tenant_id=? AND reader.workspace_id=? AND reader.room_id=? AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')})`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      input.runId,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      scope.userId,
    )
    .first<Record<string, unknown>>();
  return existing ? rowMessage(existing) : null;
}

/** Record only the signed event's identifiers, never unlinked Slack message text. */
export async function observeCollaborationSlackThread(
  env: Pick<Env, "AGENT_AUDIT">,
  input: {
    teamId: string;
    channelId: string;
    threadTs: string;
    eventId: string;
    userId: string;
    seenAt: number;
  },
): Promise<void> {
  await ensureCollaborationSchema(env);
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_slack_observations (tenant_id,workspace_id,team_id,channel_id,thread_ts,last_event_id,last_user_id,last_seen_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,team_id,channel_id,thread_ts) DO UPDATE SET
       last_event_id=excluded.last_event_id,last_user_id=excluded.last_user_id,last_seen_at=excluded.last_seen_at`,
  )
    .bind(
      COLLAB_TENANT_ID,
      COLLAB_WORKSPACE_ID,
      input.teamId,
      input.channelId,
      input.threadTs,
      input.eventId,
      input.userId,
      input.seenAt,
    )
    .run();
  await env.AGENT_AUDIT.prepare(
    `DELETE FROM collaboration_slack_observations AS o
     WHERE o.tenant_id=? AND o.workspace_id=?
       AND NOT EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=o.tenant_id AND l.team_id=o.team_id AND l.channel_id=o.channel_id AND l.thread_ts=o.thread_ts AND l.status='active')
       AND (o.last_seen_at<? OR (o.team_id,o.channel_id,o.thread_ts) NOT IN (
         SELECT recent.team_id,recent.channel_id,recent.thread_ts FROM collaboration_slack_observations recent
         WHERE recent.tenant_id=o.tenant_id AND recent.workspace_id=o.workspace_id
           AND NOT EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=recent.tenant_id AND l.team_id=recent.team_id AND l.channel_id=recent.channel_id AND l.thread_ts=recent.thread_ts AND l.status='active')
         ORDER BY recent.last_seen_at DESC LIMIT ?
       ))`,
  )
    .bind(COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID, input.seenAt - 30 * 24 * 60 * 60 * 1000, COLLAB_SLACK_SOURCE_LIMIT)
    .run();
}

/** Owner-visible signed Slack sources; IDs alone are stored until an owner maps a thread. */
export async function listCollaborationSlackSources(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
): Promise<CollaborationSlackSourceRow[]> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT o.*,l.room_id AS mapped_room_id
     FROM collaboration_slack_observations o
     JOIN collaboration_rooms r ON r.tenant_id=o.tenant_id AND r.workspace_id=? AND r.room_id=?
     LEFT JOIN collaboration_slack_room_links l ON l.tenant_id=o.tenant_id AND l.workspace_id=r.workspace_id AND l.team_id=o.team_id AND l.channel_id=o.channel_id AND l.thread_ts=o.thread_ts AND l.status='active'
     WHERE o.tenant_id=? AND o.workspace_id=?
       AND (l.room_id=? OR l.room_id IS NULL)
       AND EXISTS (SELECT 1 FROM collaboration_memberships owner WHERE owner.tenant_id=? AND owner.workspace_id=? AND owner.room_id=? AND owner.user_id=? AND owner.role='owner' AND owner.status='active' AND ${teamMemberSql(scope, 'owner')})
     AND ${slackSourceAuthoritySql("o", "r", false, isTeamWorkspaceId(scope.workspaceId))}
     ORDER BY o.last_seen_at DESC LIMIT 100`,
  )
    .bind(
      scope.workspaceId,
      roomId,
      scope.tenantId,
      COLLAB_WORKSPACE_ID,
      roomId,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
      slackPolicies(env),
    )
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowSlackSource);
}

export async function listCollaborationSlackLinks(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
): Promise<CollaborationSlackLinkRow[]> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_slack_room_links l WHERE tenant_id=? AND workspace_id=? AND room_id=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships reader WHERE reader.tenant_id=l.tenant_id AND reader.workspace_id=l.workspace_id AND reader.room_id=l.room_id AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')})
     AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))}
     ORDER BY created_at DESC LIMIT 50`,
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, scope.userId, slackPolicies(env))
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowSlackLink);
}

export async function createCollaborationSlackLink(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  input: {
    linkId: string;
    roomId: string;
    teamId: string;
    channelId: string;
    threadTs: string;
    createdAt: number;
  },
): Promise<CollaborationSlackLinkRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_slack_room_links (link_id,tenant_id,workspace_id,room_id,owner_user_id,team_id,channel_id,thread_ts,status,created_at,revoked_at)
     SELECT ?,?,?,?,?,?,?,?,'active',?,NULL
     WHERE EXISTS (SELECT 1 FROM collaboration_memberships owner WHERE owner.tenant_id=? AND owner.workspace_id=? AND owner.room_id=? AND owner.user_id=? AND owner.role='owner' AND owner.status='active' AND ${teamMemberSql(scope, 'owner')})
       AND EXISTS (SELECT 1 FROM collaboration_slack_observations o JOIN collaboration_rooms r ON r.tenant_id=o.tenant_id AND r.workspace_id=? AND r.room_id=? WHERE o.tenant_id=? AND o.workspace_id=? AND o.team_id=? AND o.channel_id=? AND o.thread_ts=? AND ${slackSourceAuthoritySql("o", "r", false, isTeamWorkspaceId(scope.workspaceId))})
       AND (SELECT COUNT(*) FROM collaboration_slack_room_links active WHERE active.tenant_id=? AND active.workspace_id=? AND active.room_id=? AND active.status='active')<?
     ON CONFLICT DO NOTHING RETURNING *`,
  )
    .bind(
      input.linkId,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      scope.userId,
      input.teamId,
      input.channelId,
      input.threadTs,
      input.createdAt,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      scope.userId,
      scope.workspaceId,
      input.roomId,
      scope.tenantId,
      COLLAB_WORKSPACE_ID,
      input.teamId,
      input.channelId,
      input.threadTs,
      slackPolicies(env),
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      COLLAB_SLACK_LINK_LIMIT_PER_ROOM,
    )
    .first<Record<string, unknown>>();
  if (row) return rowSlackLink(row);
  const existing = await env.AGENT_AUDIT.prepare(
    `SELECT l.* FROM collaboration_slack_room_links l WHERE tenant_id=? AND workspace_id=? AND room_id=? AND team_id=? AND channel_id=? AND thread_ts=? AND status='active' AND owner_user_id=? AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))}`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      input.teamId,
      input.channelId,
      input.threadTs,
      scope.userId,
      slackPolicies(env),
    )
    .first<Record<string, unknown>>();
  return existing ? rowSlackLink(existing) : null;
}

export async function revokeCollaborationSlackLink(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  linkId: string,
  revokedAt: number,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const results = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_slack_room_links SET status='revoked',revoked_at=?
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND link_id=? AND status='active'
         AND EXISTS (SELECT 1 FROM collaboration_memberships owner WHERE owner.tenant_id=? AND owner.workspace_id=? AND owner.room_id=? AND owner.user_id=? AND owner.role='owner' AND owner.status='active' AND ${teamMemberSql(scope, 'owner')}) RETURNING link_id`,
    ).bind(
      revokedAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      linkId,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
    ),
    env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_memberships SET status='removed',removed_at=?
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND substr(actor_id,1,?)=? AND actor_id LIKE 'slack:%' AND status='active'
         AND EXISTS (SELECT 1 FROM collaboration_slack_room_links l JOIN collaboration_memberships owner ON owner.tenant_id=l.tenant_id AND owner.workspace_id=l.workspace_id AND owner.room_id=l.room_id WHERE l.tenant_id=? AND l.workspace_id=? AND l.room_id=? AND l.link_id=? AND l.status='revoked' AND l.revoked_at=? AND owner.user_id=? AND owner.role='owner' AND owner.status='active' AND ${teamMemberSql(scope, 'owner')})`,
    ).bind(
      revokedAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      `slack:${linkId}:`.length,
      `slack:${linkId}:`,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      linkId,
      revokedAt,
      scope.userId,
    ),
    env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_slack_delivery_intents SET status='blocked',delivery_status='blocked' WHERE tenant_id=? AND workspace_id=? AND room_id=? AND link_id=? AND status='pending' AND delivery_status IN ('awaiting_approval','approved')`,
    ).bind(scope.tenantId, scope.workspaceId, roomId, linkId),
  ]);
  return results[0]?.results.length === 1;
}

/** Signed Slack event ingestion is limited to an active exact-thread room link. */
export async function ingestCollaborationSlackMessage(
  env: SlackCollaborationEnv,
  input: {
    eventId: string;
    teamId: string;
    channelId: string;
    threadTs: string;
    userId: string;
    text: string;
    createdAt: number;
  },
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  const { ensureTeamWorkspacesSchema } = await import("./team-workspaces-store.js");
  await ensureTeamWorkspacesSchema(env);
  const links = await env.AGENT_AUDIT.prepare(
    `SELECT link_id,room_id,workspace_id FROM collaboration_slack_room_links l WHERE tenant_id=? AND team_id=? AND channel_id=? AND thread_ts=? AND status='active' AND ${slackSourceAuthoritySql("l", "l", true, true)} LIMIT 101`,
  )
    .bind(COLLAB_TENANT_ID, input.teamId, input.channelId, input.threadTs, slackPolicies(env))
    .all<{ link_id: string; room_id: string; workspace_id: string }>();
  if (links.results.length > 100) return false;
  let delivered = false;
  for (const link of links.results) {
  if (link.workspace_id !== COLLAB_WORKSPACE_ID && !isTeamWorkspaceId(link.workspace_id)) continue;
  const actorId = `slack:${link.link_id}:${input.userId}`;
  const userId = `slack:${input.teamId}:${input.userId}`;
  const safeBody = input.text.slice(0, 5_000);
  if (!safeBody.trim()) return false;
  const results = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `INSERT OR IGNORE INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at,removed_at)
       SELECT ?,?,?,?,?,?,'human','member','active','["message.send"]',NULL,?,NULL
       WHERE EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=? AND l.workspace_id=? AND l.room_id=? AND l.link_id=? AND l.team_id=? AND l.channel_id=? AND l.thread_ts=? AND l.status='active' AND ${slackSourceAuthoritySql("l", "l", true, true)})`,
    ).bind(
      COLLAB_TENANT_ID,
      link.workspace_id,
      link.room_id,
      userId,
      `Slack user ${input.userId}`,
      actorId,
      input.createdAt,
      COLLAB_TENANT_ID,
      link.workspace_id,
      link.room_id,
      link.link_id,
      input.teamId,
      input.channelId,
      input.threadTs,
      slackPolicies(env),
    ),
    env.AGENT_AUDIT.prepare(
      `INSERT OR IGNORE INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,profile_version,source_slack_event_id,source_slack_team_id,source_slack_channel_id,source_slack_thread_ts,source_slack_user_id,created_at)
       SELECT ?,?,?,?,?,?,'human',?,NULL,?,?,?,?,?,?
       WHERE EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=? AND l.workspace_id=? AND l.room_id=? AND l.link_id=? AND l.team_id=? AND l.channel_id=? AND l.thread_ts=? AND l.status='active' AND ${slackSourceAuthoritySql("l", "l", true, true)})
         AND EXISTS (SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.actor_id=? AND m.status='active')
         AND (SELECT COUNT(*) FROM collaboration_messages existing WHERE existing.tenant_id=? AND existing.workspace_id=? AND existing.room_id=? AND existing.source_slack_channel_id=? AND existing.source_slack_thread_ts=?)<? RETURNING message_id`,
    ).bind(
      `slack_evt_${input.teamId}_${input.eventId}`,
      COLLAB_TENANT_ID,
      link.workspace_id,
      link.room_id,
      userId,
      actorId,
      safeBody,
      input.eventId,
      input.teamId,
      input.channelId,
      input.threadTs,
      input.userId,
      input.createdAt,
      COLLAB_TENANT_ID,
      link.workspace_id,
      link.room_id,
      link.link_id,
      input.teamId,
      input.channelId,
      input.threadTs,
      slackPolicies(env),
      COLLAB_TENANT_ID,
      link.workspace_id,
      link.room_id,
      actorId,
      COLLAB_TENANT_ID,
      link.workspace_id,
      link.room_id,
      input.channelId,
      input.threadTs,
      COLLAB_SLACK_MESSAGES_PER_THREAD,
    ),
  ]);
  delivered = results[1]?.results.length === 1 || delivered;
  }
  return delivered;
}

export async function listCollaborationSlackDeliveryIntents(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
): Promise<CollaborationSlackDeliveryIntentRow[]> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_slack_delivery_intents i WHERE tenant_id=? AND workspace_id=? AND room_id=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships reader WHERE reader.tenant_id=i.tenant_id AND reader.workspace_id=i.workspace_id AND reader.room_id=i.room_id AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')})
     AND EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=i.tenant_id AND l.workspace_id=i.workspace_id AND l.room_id=i.room_id AND l.link_id=i.link_id AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))})
     ORDER BY created_at DESC LIMIT 100`,
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, scope.userId, slackPolicies(env))
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowSlackIntent);
}

export async function createCollaborationSlackDeliveryIntent(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  input: {
    intentId: string;
    roomId: string;
    linkId: string;
    messageId: string;
    channelId: string;
    threadTs: string;
    contentHash: string;
    createdAt: number;
  },
): Promise<CollaborationSlackDeliveryIntentRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_slack_delivery_intents (intent_id,tenant_id,workspace_id,room_id,link_id,message_id,created_by_user_id,channel_id,thread_ts,team_id,content,content_hash,status,created_at)
     SELECT ?,?,?,?,?,?,?,?, ?,l.team_id,m.body,?,'pending',?
       FROM collaboration_messages m
       JOIN collaboration_slack_room_links l ON l.tenant_id=m.tenant_id AND l.workspace_id=m.workspace_id AND l.room_id=m.room_id AND l.link_id=?
       JOIN collaboration_memberships reader ON reader.tenant_id=l.tenant_id AND reader.workspace_id=l.workspace_id AND reader.room_id=l.room_id
       WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.message_id=?
         AND l.channel_id=? AND l.thread_ts=? AND l.status='active'
         AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))}
         AND reader.user_id=? AND reader.status='active' AND ${teamMemberSql(scope, 'reader')} AND m.sender_user_id=? AND m.sender_kind='human' AND m.source_slack_event_id IS NULL AND m.source_run_id IS NULL
     ON CONFLICT DO NOTHING RETURNING *`,
  )
    .bind(
      input.intentId,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      input.linkId,
      input.messageId,
      scope.userId,
      input.channelId,
      input.threadTs,
      input.contentHash,
      input.createdAt,
      input.linkId,
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      input.messageId,
      input.channelId,
      input.threadTs,
      slackPolicies(env),
      scope.userId,
      scope.userId,
    )
    .first<Record<string, unknown>>();
  if (row) return rowSlackIntent(row);
  const existing = await env.AGENT_AUDIT.prepare(
    `SELECT i.* FROM collaboration_slack_delivery_intents i WHERE tenant_id=? AND workspace_id=? AND room_id=? AND link_id=? AND message_id=? AND created_by_user_id=? AND EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=i.tenant_id AND l.workspace_id=i.workspace_id AND l.room_id=i.room_id AND l.link_id=i.link_id AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))})`,
  )
    .bind(scope.tenantId, scope.workspaceId, input.roomId, input.linkId, input.messageId, scope.userId, slackPolicies(env))
    .first<Record<string, unknown>>();
  return existing ? rowSlackIntent(existing) : null;
}

export async function approveCollaborationSlackDeliveryIntent(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
  intentId: string,
  approvedAt: number,
): Promise<CollaborationSlackDeliveryIntentRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_slack_delivery_intents SET delivery_status='approved',approved_by_user_id=?,approved_at=?
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND intent_id=? AND status='pending' AND delivery_status='awaiting_approval'
         AND EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=? AND l.workspace_id=? AND l.room_id=? AND l.link_id=collaboration_slack_delivery_intents.link_id AND l.status='active' AND l.team_id=collaboration_slack_delivery_intents.team_id AND l.channel_id=collaboration_slack_delivery_intents.channel_id AND l.thread_ts=collaboration_slack_delivery_intents.thread_ts AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))})
         AND EXISTS (SELECT 1 FROM collaboration_memberships author WHERE author.tenant_id=collaboration_slack_delivery_intents.tenant_id AND author.workspace_id=collaboration_slack_delivery_intents.workspace_id AND author.room_id=collaboration_slack_delivery_intents.room_id AND author.user_id=collaboration_slack_delivery_intents.created_by_user_id AND author.actor_kind='human' AND author.status='active' AND ${teamMemberSql(scope, 'author')})
         AND EXISTS (SELECT 1 FROM collaboration_memberships approver WHERE approver.tenant_id=collaboration_slack_delivery_intents.tenant_id AND approver.workspace_id=collaboration_slack_delivery_intents.workspace_id AND approver.room_id=collaboration_slack_delivery_intents.room_id AND approver.user_id=? AND approver.actor_kind='human' AND approver.status='active' AND ${teamMemberSql(scope, 'approver')})
       RETURNING *`,
  )
    .bind(scope.userId, approvedAt, scope.tenantId, scope.workspaceId, roomId, intentId,
      scope.tenantId, scope.workspaceId, roomId, slackPolicies(env), scope.userId)
    .first<Record<string, unknown>>();
  if (row) return rowSlackIntent(row);
  const existing = await env.AGENT_AUDIT.prepare(
    `SELECT i.* FROM collaboration_slack_delivery_intents i WHERE tenant_id=? AND workspace_id=? AND room_id=? AND intent_id=? AND EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=i.tenant_id AND l.workspace_id=i.workspace_id AND l.room_id=i.room_id AND l.link_id=i.link_id AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))})`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, intentId, slackPolicies(env)).first<Record<string, unknown>>();
  return existing ? rowSlackIntent(existing) : null;
}

/** Atomically claim an approved intent only while its exact link and content still exist. */
export async function claimCollaborationSlackDeliveryIntent(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
  intentId: string,
): Promise<CollaborationSlackDeliveryIntentRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_slack_delivery_intents SET delivery_status='sending'
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND intent_id=? AND status='pending' AND delivery_status='approved'
         AND EXISTS (SELECT 1 FROM collaboration_slack_room_links l WHERE l.tenant_id=? AND l.workspace_id=? AND l.room_id=? AND l.link_id=collaboration_slack_delivery_intents.link_id AND l.team_id=collaboration_slack_delivery_intents.team_id AND l.channel_id=collaboration_slack_delivery_intents.channel_id AND l.thread_ts=collaboration_slack_delivery_intents.thread_ts AND l.status='active' AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))})
         AND EXISTS (SELECT 1 FROM collaboration_messages m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.message_id=collaboration_slack_delivery_intents.message_id AND m.sender_user_id=collaboration_slack_delivery_intents.created_by_user_id AND m.sender_kind='human' AND m.source_slack_event_id IS NULL AND m.source_run_id IS NULL AND m.body=collaboration_slack_delivery_intents.content)
         AND EXISTS (SELECT 1 FROM collaboration_memberships author WHERE author.tenant_id=collaboration_slack_delivery_intents.tenant_id AND author.workspace_id=collaboration_slack_delivery_intents.workspace_id AND author.room_id=collaboration_slack_delivery_intents.room_id AND author.user_id=collaboration_slack_delivery_intents.created_by_user_id AND author.actor_kind='human' AND author.status='active' AND ${teamMemberSql(scope, 'author')})
         AND EXISTS (SELECT 1 FROM collaboration_memberships approver WHERE approver.tenant_id=collaboration_slack_delivery_intents.tenant_id AND approver.workspace_id=collaboration_slack_delivery_intents.workspace_id AND approver.room_id=collaboration_slack_delivery_intents.room_id AND approver.user_id=collaboration_slack_delivery_intents.approved_by_user_id AND approver.actor_kind='human' AND approver.status='active' AND ${teamMemberSql(scope, 'approver')})
       RETURNING *`,
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, intentId,
      scope.tenantId, scope.workspaceId, roomId, slackPolicies(env),
      scope.tenantId, scope.workspaceId, roomId)
    .first<Record<string, unknown>>();
  if (row) return rowSlackIntent(row);
  return null;
}

export async function isCollaborationSlackDeliverySendable(
  env: SlackCollaborationEnv,
  scope: CollaborationScope,
  roomId: string,
  intentId: string,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT 1 FROM collaboration_slack_delivery_intents i
       JOIN collaboration_slack_room_links l ON l.tenant_id=i.tenant_id AND l.workspace_id=i.workspace_id AND l.room_id=i.room_id AND l.link_id=i.link_id
       JOIN collaboration_messages m ON m.tenant_id=i.tenant_id AND m.workspace_id=i.workspace_id AND m.room_id=i.room_id AND m.message_id=i.message_id
       WHERE i.tenant_id=? AND i.workspace_id=? AND i.room_id=? AND i.intent_id=? AND i.delivery_status='sending' AND i.status='pending'
         AND l.status='active' AND l.team_id=i.team_id AND l.channel_id=i.channel_id AND l.thread_ts=i.thread_ts
         AND ${slackSourceAuthoritySql("l", "l", true, isTeamWorkspaceId(scope.workspaceId))}
         AND m.sender_user_id=i.created_by_user_id AND m.sender_kind='human' AND m.source_slack_event_id IS NULL AND m.source_run_id IS NULL AND m.body=i.content
         AND EXISTS (SELECT 1 FROM collaboration_memberships author WHERE author.tenant_id=i.tenant_id AND author.workspace_id=i.workspace_id AND author.room_id=i.room_id AND author.user_id=i.created_by_user_id AND author.actor_kind='human' AND author.status='active' AND ${teamMemberSql(scope, 'author')})
         AND EXISTS (SELECT 1 FROM collaboration_memberships approver WHERE approver.tenant_id=i.tenant_id AND approver.workspace_id=i.workspace_id AND approver.room_id=i.room_id AND approver.user_id=i.approved_by_user_id AND approver.actor_kind='human' AND approver.status='active' AND ${teamMemberSql(scope, 'approver')})`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, intentId, slackPolicies(env)).first();
  return Boolean(row);
}

export async function finishCollaborationSlackDeliveryIntent(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: { intentId: string; roomId: string; status: "sent" | "failed" | "unknown" | "blocked"; receiptTs?: string; detail?: string },
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_slack_delivery_intents SET status=CASE WHEN ?='blocked' THEN 'blocked' ELSE status END,delivery_status=?,receipt_ts=?,outcome_detail=?
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND intent_id=? AND delivery_status='sending'`,
  ).bind(input.status, input.status, input.receiptTs ?? null, input.detail?.slice(0, 500) ?? null,
    scope.tenantId, scope.workspaceId, input.roomId, input.intentId).run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function getCollaborationHandoff(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  handoffId: string,
): Promise<CollaborationHandoffRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_handoffs WHERE tenant_id=? AND workspace_id=? AND handoff_id=? AND (SELECT COUNT(*) FROM collaboration_handoffs duplicate WHERE duplicate.handoff_id=collaboration_handoffs.handoff_id)=1 ${isTeamWorkspaceId(scope.workspaceId) ? "AND EXISTS (SELECT 1 FROM team_workspace_memberships reader WHERE reader.tenant_id=collaboration_handoffs.tenant_id AND reader.workspace_id=collaboration_handoffs.workspace_id AND reader.user_id=? AND reader.status='active')" : ""}`,
  )
    .bind(scope.tenantId, scope.workspaceId, handoffId, ...(isTeamWorkspaceId(scope.workspaceId) ? [scope.userId] : []))
    .first<Record<string, unknown>>();
  return row ? rowHandoff(row) : null;
}

/** Resolve the unique handoff bound to one approval inside a collaboration workspace. */
export async function getCollaborationHandoffForApproval(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: Pick<CollaborationScope, "tenantId" | "workspaceId">,
  approvalId: string,
): Promise<CollaborationHandoffRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM collaboration_handoffs WHERE tenant_id=? AND workspace_id=? AND approval_id=? LIMIT 2`,
  )
    .bind(scope.tenantId, scope.workspaceId, approvalId)
    .all<Record<string, unknown>>();
  return rows.results?.length === 1 ? rowHandoff(rows.results[0]!) : null;
}

/** Dispatch fence for a linked employee approval/run; reads current room authority at execution time. */
export async function isCollaborationHandoffDispatchable(
  env: Pick<Env, "AGENT_AUDIT">,
  input: { handoffId: string; approvalId: string; employeeId: string; employeeVersion: number },
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  const { ensureTeamWorkspacesSchema } = await import("./team-workspaces-store.js");
  await ensureTeamWorkspacesSchema(env);
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT 1 AS active FROM collaboration_handoffs h
     JOIN collaboration_memberships sender ON sender.tenant_id=h.tenant_id AND sender.workspace_id=h.workspace_id
       AND sender.room_id=h.room_id AND sender.actor_id=h.sender_actor_id AND sender.user_id=h.sender_user_id
     JOIN collaboration_memberships recipient ON recipient.tenant_id=h.tenant_id AND recipient.workspace_id=h.workspace_id
       AND recipient.room_id=h.room_id AND recipient.actor_id=h.recipient_actor_id AND recipient.user_id=h.recipient_user_id
     WHERE h.handoff_id=? AND (SELECT COUNT(*) FROM collaboration_handoffs duplicate WHERE duplicate.handoff_id=h.handoff_id)=1 AND h.status='active' AND h.approval_id=?
       AND h.profile_version=? AND h.recipient_actor_id=? AND sender.status='active'
       AND recipient.status='active' AND recipient.actor_kind='agent'
       AND recipient.profile_version=h.profile_version
       AND (h.workspace_id='default' OR (h.tenant_id='self-hosted'
         AND EXISTS (SELECT 1 FROM team_workspace_memberships team_sender WHERE team_sender.tenant_id=h.tenant_id AND team_sender.workspace_id=h.workspace_id AND team_sender.user_id=sender.user_id AND team_sender.status='active')
         AND EXISTS (SELECT 1 FROM team_workspace_memberships team_recipient WHERE team_recipient.tenant_id=h.tenant_id AND team_recipient.workspace_id=h.workspace_id AND team_recipient.user_id=recipient.user_id AND team_recipient.status='active'))) LIMIT 1`,
  ).bind(
    input.handoffId,
    input.approvalId,
    input.employeeVersion,
    `agent:${input.employeeId}`,
  ).first<{ active: number }>();
  return row?.active === 1;
}

async function commitCollaborationHandoff(db: D1Database, statements: D1PreparedStatement[]) {
  try { return await db.batch(statements); }
  catch (error) {
    if (error instanceof Error && /NOT NULL constraint failed: collaboration_context_snapshots\.snapshot_json/i.test(error.message)) {
      throw new CollaborationStoreError("Selected room sources changed before saving. Reload the room and create a new handoff.", 409);
    }
    throw error;
  }
}

export async function createRootCollaborationHandoff(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: CollaborationHandoffRow,
  contextWrite?: D1PreparedStatement,
): Promise<CollaborationHandoffRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const db = env.AGENT_AUDIT;
  const results = await commitCollaborationHandoff(db, [
    db
      .prepare(
        `INSERT INTO collaboration_handoffs (handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,recipient_user_id,recipient_actor_id,parent_handoff_id,root_handoff_id,depth,ancestor_handoff_ids_json,remaining_budget,granted_capabilities_json,profile_version,status,created_at) SELECT ?,?,?,?,?,?,?,?,?,NULL,?,0,'[]',?,?,?,'active',? WHERE EXISTS (SELECT 1 FROM collaboration_memberships s WHERE s.tenant_id=? AND s.workspace_id=? AND s.room_id=? AND s.user_id=? AND s.actor_id=? AND s.status='active' AND ${teamMemberSql(scope, 's')} AND EXISTS (SELECT 1 FROM collaboration_memberships r WHERE r.tenant_id=s.tenant_id AND r.workspace_id=s.workspace_id AND r.room_id=s.room_id AND r.actor_id=? AND r.status='active' AND ${teamMemberSql(scope, 'r')})) AND NOT EXISTS (SELECT 1 FROM collaboration_handoffs duplicate WHERE duplicate.handoff_id=?) ON CONFLICT DO NOTHING`,
      )
      .bind(
        input.handoffId,
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        input.taskId,
        scope.userId,
        input.senderActorId,
        input.recipientUserId,
        input.recipientActorId,
        input.rootHandoffId,
        input.remainingBudget,
        JSON.stringify(input.grantedCapabilities),
        input.profileVersion,
        input.createdAt,
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        scope.userId,
        input.senderActorId,
        input.recipientActorId,
        input.handoffId,
      ),
    db
      .prepare(
        `INSERT INTO collaboration_handoff_budgets (tenant_id,workspace_id,room_id,task_id,root_handoff_id,remaining,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1 AND EXISTS (SELECT 1 FROM collaboration_handoffs h WHERE h.tenant_id=? AND h.workspace_id=? AND h.handoff_id=? AND h.status='active') ON CONFLICT DO NOTHING`,
      )
      .bind(
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        input.taskId,
        input.rootHandoffId,
        input.remainingBudget,
        input.createdAt,
        scope.tenantId,
        scope.workspaceId,
        input.handoffId,
      ),
    ...(contextWrite ? [contextWrite] : []),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) return null;
  return getCollaborationHandoff(env, scope, input.handoffId);
}

export async function createChildCollaborationHandoff(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: CollaborationHandoffRow,
  contextWrite?: D1PreparedStatement,
): Promise<CollaborationHandoffRow | null> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const db = env.AGENT_AUDIT;
  const results = await commitCollaborationHandoff(db, [
    db
      .prepare(
        `UPDATE collaboration_handoff_budgets SET remaining=remaining-1,last_spend_id=? WHERE tenant_id=? AND workspace_id=? AND room_id=? AND task_id=? AND root_handoff_id=? AND remaining>0 AND NOT EXISTS (SELECT 1 FROM collaboration_handoffs duplicate WHERE duplicate.handoff_id=?) AND EXISTS (SELECT 1 FROM collaboration_handoffs parent JOIN collaboration_memberships sender ON sender.tenant_id=parent.tenant_id AND sender.workspace_id=parent.workspace_id AND sender.room_id=parent.room_id AND sender.actor_id=? AND sender.user_id=? AND sender.status='active' AND ${teamMemberSql(scope, 'sender')} JOIN collaboration_memberships recipient ON recipient.tenant_id=parent.tenant_id AND recipient.workspace_id=parent.workspace_id AND recipient.room_id=parent.room_id AND recipient.actor_id=? AND recipient.user_id=? AND recipient.status='active' AND ${teamMemberSql(scope, 'recipient')} WHERE parent.tenant_id=? AND parent.workspace_id=? AND parent.handoff_id=? AND parent.status='active' AND parent.room_id=? AND parent.task_id=?)`,
      )
      .bind(
        input.handoffId,
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        input.taskId,
        input.rootHandoffId,
        input.handoffId,
        input.senderActorId,
        scope.userId,
        input.recipientActorId,
        input.recipientUserId,
        scope.tenantId,
        scope.workspaceId,
        input.parentHandoffId,
        input.roomId,
        input.taskId,
      ),
    db
      .prepare(
        `INSERT INTO collaboration_handoffs (handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,recipient_user_id,recipient_actor_id,parent_handoff_id,root_handoff_id,depth,ancestor_handoff_ids_json,remaining_budget,granted_capabilities_json,profile_version,status,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,MIN(?, (SELECT remaining FROM collaboration_handoff_budgets WHERE tenant_id=? AND workspace_id=? AND room_id=? AND task_id=? AND root_handoff_id=?)),?,?,'active',? WHERE changes()=1 AND EXISTS (SELECT 1 FROM collaboration_handoff_budgets b WHERE b.tenant_id=? AND b.workspace_id=? AND b.room_id=? AND b.task_id=? AND b.root_handoff_id=? AND b.last_spend_id=?) AND EXISTS (SELECT 1 FROM collaboration_handoffs parent JOIN collaboration_memberships sender ON sender.tenant_id=parent.tenant_id AND sender.workspace_id=parent.workspace_id AND sender.room_id=parent.room_id AND sender.actor_id=? AND sender.user_id=? AND sender.status='active' AND ${teamMemberSql(scope, 'sender')} JOIN collaboration_memberships recipient ON recipient.tenant_id=parent.tenant_id AND recipient.workspace_id=parent.workspace_id AND recipient.room_id=parent.room_id AND recipient.actor_id=? AND recipient.user_id=? AND recipient.status='active' AND ${teamMemberSql(scope, 'recipient')} WHERE parent.tenant_id=? AND parent.workspace_id=? AND parent.handoff_id=? AND parent.status='active' AND parent.room_id=? AND parent.task_id=?) ON CONFLICT DO NOTHING`,
      )
      .bind(
        input.handoffId,
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        input.taskId,
        scope.userId,
        input.senderActorId,
        input.recipientUserId,
        input.recipientActorId,
        input.parentHandoffId,
        input.rootHandoffId,
        input.depth,
        JSON.stringify(input.ancestorHandoffIds),
        input.remainingBudget,
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        input.taskId,
        input.rootHandoffId,
        JSON.stringify(input.grantedCapabilities),
        input.profileVersion,
        input.createdAt,
        scope.tenantId,
        scope.workspaceId,
        input.roomId,
        input.taskId,
        input.rootHandoffId,
        input.handoffId,
        input.senderActorId,
        scope.userId,
        input.recipientActorId,
        input.recipientUserId,
        scope.tenantId,
        scope.workspaceId,
        input.parentHandoffId,
        input.roomId,
        input.taskId,
      ),
    ...(contextWrite ? [contextWrite] : []),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1 || Number(results[1]?.meta?.changes ?? 0) !== 1)
    return null;
  return getCollaborationHandoff(env, scope, input.handoffId);
}

export async function cancelCollaborationHandoff(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  handoffId: string,
  cancelledAt: number,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const result = await env.AGENT_AUDIT.prepare(`WITH target_root AS (
      SELECT root.tenant_id,root.workspace_id,root.room_id,root.root_handoff_id,root.sender_user_id,root.recipient_user_id
      FROM collaboration_handoffs target
      JOIN collaboration_handoffs root ON root.tenant_id=target.tenant_id AND root.workspace_id=target.workspace_id
        AND root.handoff_id=target.root_handoff_id AND root.parent_handoff_id IS NULL
      WHERE target.tenant_id=? AND target.workspace_id=? AND target.handoff_id=?
    )
    UPDATE collaboration_handoffs SET status='cancelled',cancelled_at=?
    WHERE tenant_id=? AND workspace_id=?
      AND root_handoff_id=(SELECT root_handoff_id FROM target_root)
      AND status='active'
      AND EXISTS (
        SELECT 1 FROM target_root root
        JOIN collaboration_memberships member ON member.tenant_id=root.tenant_id
          AND member.workspace_id=root.workspace_id AND member.room_id=root.room_id
          AND member.user_id=? AND member.status='active' AND ${teamMemberSql(scope, 'member')}
        WHERE root.sender_user_id=member.user_id OR root.recipient_user_id=member.user_id
      )`)
    .bind(
      scope.tenantId,
      scope.workspaceId,
      handoffId,
      cancelledAt,
      scope.tenantId,
      scope.workspaceId,
      scope.userId,
    )
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

/** Closes exactly the rejected handoff; a child decision must not cancel its parent or siblings. */
export async function cancelRejectedCollaborationHandoff(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  handoffId: string,
  cancelledAt: number,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const result = await env.AGENT_AUDIT.prepare(
    `WITH RECURSIVE subtree(handoff_id) AS (
       SELECT handoff_id FROM collaboration_handoffs
       WHERE tenant_id=? AND workspace_id=? AND handoff_id=? AND sender_user_id=?
       UNION
       SELECT child.handoff_id FROM collaboration_handoffs child
       JOIN subtree ON child.tenant_id=? AND child.workspace_id=? AND child.parent_handoff_id=subtree.handoff_id
     )
     UPDATE collaboration_handoffs SET status='cancelled',cancelled_at=?
     WHERE tenant_id=? AND workspace_id=? AND handoff_id IN (SELECT handoff_id FROM subtree) AND status='active'`,
  )
    .bind(scope.tenantId, scope.workspaceId, handoffId, scope.userId, scope.tenantId, scope.workspaceId, cancelledAt, scope.tenantId, scope.workspaceId)
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

/** Rejects an unlinked request without cancelling its still-active ancestors. */
export async function cancelCreatedCollaborationHandoff(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  handoffId: string,
  cancelledAt: number,
): Promise<boolean> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const db = env.AGENT_AUDIT;
  const [result] = await db.batch([
    db.prepare(`UPDATE collaboration_handoffs SET status='cancelled',cancelled_at=?
      WHERE tenant_id=? AND workspace_id=? AND handoff_id=? AND sender_user_id=?
        AND status='active' AND approval_id IS NULL AND run_id IS NULL`)
      .bind(cancelledAt, scope.tenantId, scope.workspaceId, handoffId, scope.userId),
    db.prepare(`UPDATE collaboration_handoff_budgets AS b SET remaining=remaining+1
      WHERE changes()=1 AND EXISTS (
        SELECT 1 FROM collaboration_handoffs h
        WHERE h.tenant_id=b.tenant_id AND h.workspace_id=b.workspace_id AND h.room_id=b.room_id
          AND h.task_id=b.task_id AND h.root_handoff_id=b.root_handoff_id
          AND h.tenant_id=? AND h.workspace_id=? AND h.handoff_id=? AND h.parent_handoff_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM collaboration_handoffs child
            WHERE child.tenant_id=h.tenant_id AND child.workspace_id=h.workspace_id
              AND child.parent_handoff_id=h.handoff_id))`)
      .bind(scope.tenantId, scope.workspaceId, handoffId),
  ]);
  return Number(result?.meta?.changes ?? 0) > 0;
}

export type OwnMessageChangeRefusal = "not-found" | "not-author" | "not-text" | "not-editable" | "mirrored" | "deleted";

export type OwnMessageChange =
  | { ok: true; messageId: string; body: string; editedAt: number | null }
  | { ok: false; reason: OwnMessageChangeRefusal; provider?: MirroredProvider };

/**
 * Every condition lives in the UPDATE so a removed member or a racing delete can never write.
 * Editing rewrites the visible text, so it stays limited to plain text. Deleting withholds the
 * body whatever the kind, so an author keeps control of a message they sent with an attachment.
 */
function ownMessageWriteGuard(scope: CollaborationScope, change: "edit" | "delete"): string {
  return `tenant_id=? AND workspace_id=? AND room_id=? AND message_id=? AND deleted_at IS NULL
    AND sender_user_id=? AND sender_actor_id=? AND sender_kind='human'
    AND source_run_id IS NULL AND source_handoff_id IS NULL AND source_artifact_refs_json IS NULL
    ${change === "edit" ? "AND (message_kind IS NULL OR message_kind='text')" : ""}
    AND ${MIRRORED_PROVIDER_SQL} IS NULL
    AND EXISTS (SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=collaboration_messages.tenant_id
      AND m.workspace_id=collaboration_messages.workspace_id AND m.room_id=collaboration_messages.room_id
      AND m.user_id=? AND m.actor_id=? AND m.actor_kind='human' AND m.status='active' AND ${teamMemberSql(scope, "m")})`;
}

function ownMessageGuardBindings(scope: CollaborationScope, roomId: string, messageId: string): string[] {
  const actorId = humanActorId(scope.userId);
  return [scope.tenantId, scope.workspaceId, roomId, messageId, scope.userId, actorId, scope.userId, actorId];
}

async function diagnoseOwnMessageChange(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageId: string,
  change: "edit" | "delete",
): Promise<OwnMessageChange> {
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT collaboration_messages.*, ${MIRRORED_PROVIDER_SQL} AS mirrored_provider FROM collaboration_messages
     WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=?`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, messageId).first<Record<string, unknown>>();
  if (!row) return { ok: false, reason: "not-found" };
  const mirrored = row.mirrored_provider === "slack" || row.mirrored_provider === "teams" ? row.mirrored_provider : null;
  if (mirrored) return { ok: false, reason: "mirrored", provider: mirrored };
  if (row.sender_user_id !== scope.userId || row.sender_actor_id !== humanActorId(scope.userId) || row.sender_kind !== "human")
    return { ok: false, reason: "not-author" };
  if (typeof row.deleted_at === "number") return { ok: false, reason: "deleted" };
  if (change === "edit" && typeof row.message_kind === "string" && row.message_kind !== "text")
    return { ok: false, reason: "not-text" };
  return { ok: false, reason: "not-editable" };
}

export async function editOwnCollaborationMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageId: string,
  body: string,
  now: number,
): Promise<OwnMessageChange> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const updated = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_messages SET body=?, edited_at=?, version=version+1 WHERE ${ownMessageWriteGuard(scope, "edit")} AND body<>?`,
  ).bind(body, now, ...ownMessageGuardBindings(scope, roomId, messageId), body).run();
  if (updated.meta?.changes === 1) return { ok: true, messageId, body, editedAt: now };
  const unchanged = await env.AGENT_AUDIT.prepare(
    `SELECT edited_at FROM collaboration_messages WHERE ${ownMessageWriteGuard(scope, "edit")} AND body=?`,
  ).bind(...ownMessageGuardBindings(scope, roomId, messageId), body).first<{ edited_at: number | null }>();
  if (unchanged) return { ok: true, messageId, body, editedAt: unchanged.edited_at };
  return diagnoseOwnMessageChange(env, scope, roomId, messageId, "edit");
}

export async function deleteOwnCollaborationMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageId: string,
  now: number,
): Promise<OwnMessageChange> {
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const deleted = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_messages SET body='', payload_json=NULL, deleted_at=?, version=version+1 WHERE ${ownMessageWriteGuard(scope, "delete")}`,
  ).bind(now, ...ownMessageGuardBindings(scope, roomId, messageId)).run();
  if (deleted.meta?.changes === 1) {
    await env.AGENT_AUDIT.prepare(
      "UPDATE sync_attachments SET status='deleted', updated_at=? WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=? AND status<>'deleted'",
    ).bind(now, scope.tenantId, scope.workspaceId, roomId, messageId).run();
    return { ok: true, messageId, body: "", editedAt: null };
  }
  const diagnosis = await diagnoseOwnMessageChange(env, scope, roomId, messageId, "delete");
  if (!diagnosis.ok && diagnosis.reason === "deleted") return { ok: true, messageId, body: "", editedAt: null };
  return diagnosis;
}

export async function ensureCollaborationSchema(env: Pick<Env, "AGENT_AUDIT">): Promise<void> {
  if (!env.AGENT_AUDIT) throw new CollaborationStoreError("Collaboration storage is unavailable.", 503);
}
