import { COLLABORATION_CAPABILITIES, isTeamWorkspaceId } from "@shiba/shared";
import {
  COLLAB_TENANT_ID,
  CollaborationStoreError,
  ensureCollaborationSchema,
  ensureCollaborationScopeSchema,
  humanActorId,
  isCollaborationWorkspaceMember,
  type CollaborationScope,
} from "./collaboration-store.js";
import { rowExists } from "./d1-write-check.js";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";

export type CollabRoomKind = "room" | "channel" | "dm";

export class CollabV2StoreError extends Error {
  constructor(
    message: string,
    readonly status = 503,
  ) {
    super(message);
    this.name = "CollabV2StoreError";
  }
}

const V2_MARKERS = ["collaboration_task_threads", "collaboration_room_archives"] as const;

/** Databases that have the marker tables. Migrations never drop them, so only a missing table is read again. */
const migrated = new WeakSet<D1Database>();

export async function ensureCollabV2Migrated(env: Pick<Env, "AGENT_AUDIT">): Promise<void> {
  if (!env.AGENT_AUDIT) throw new CollabV2StoreError("Collaboration storage is unavailable.", 503);
  if (migrated.has(env.AGENT_AUDIT)) return;
  const names = new Set(
    (await env.AGENT_AUDIT.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?)",
    )
      .bind(...V2_MARKERS)
      .all<{ name: string }>()).results?.map((row) => row.name) ?? [],
  );
  if (V2_MARKERS.some((table) => !names.has(table))) {
    throw new CollabV2StoreError("Multiplayer chat storage is not migrated.", 503);
  }
  migrated.add(env.AGENT_AUDIT);
}

export interface CollabV2RoomRow {
  roomId: string;
  tenantId: string;
  workspaceId: string;
  title: string;
  visibility: "private" | "shared";
  kind: CollabRoomKind;
  topic: string | null;
  isPrivate: boolean;
  dmKey: string | null;
  slackImportChannelId: string | null;
  createdByUserId: string;
  createdAt: number;
  unreadCount: number;
  lastMessageSeq: number;
  memberCount: number;
  archivedAt: number | null;
}

function rowRoom(row: Record<string, unknown>): CollabV2RoomRow {
  return {
    roomId: String(row.room_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    visibility: row.visibility as "private" | "shared",
    kind: (row.kind as CollabRoomKind) ?? "room",
    topic: typeof row.topic === "string" ? row.topic : null,
    isPrivate: Number(row.is_private ?? 0) === 1,
    dmKey: typeof row.dm_key === "string" ? row.dm_key : null,
    slackImportChannelId:
      typeof row.slack_import_channel_id === "string" ? row.slack_import_channel_id : null,
    createdByUserId: String(row.created_by_user_id),
    createdAt: Number(row.created_at),
    unreadCount: Number(row.unread_count ?? 0),
    lastMessageSeq: Number(row.last_message_seq ?? 0),
    memberCount: Number(row.member_count ?? 0),
    archivedAt: typeof row.archived_at === "number" ? row.archived_at : null,
  };
}

const ALL_HUMAN_CAPABILITIES = COLLABORATION_CAPABILITIES;

function teamMemberSql(scope: Pick<CollaborationScope, "workspaceId">, alias: string): string {
  if (!isTeamWorkspaceId(scope.workspaceId)) {
    return scope.workspaceId === "default" ? "1=1" : "0=1";
  }
  return `EXISTS (SELECT 1 FROM team_workspace_memberships team_member
    WHERE team_member.tenant_id=${alias}.tenant_id AND team_member.workspace_id=${alias}.workspace_id
      AND team_member.user_id=${alias}.user_id AND team_member.status='active')`;
}

export async function ensureMember(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
): Promise<void> {
  await ensureCollaborationSchema(env);
  await ensureCollabV2Migrated(env);
  await ensureCollaborationScopeSchema(env, scope);
  const allowed = await env.AGENT_AUDIT.prepare(
    `SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.user_id=? AND m.status='active' AND ${teamMemberSql(scope, "m")}`,
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, scope.userId)
    .first();
  if (!allowed) throw new CollaborationStoreError("Room not found.", 404);
}

export async function createChannel(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: { roomId: string; title: string; topic?: string; isPrivate?: boolean; createdAt: number },
): Promise<CollabV2RoomRow> {
  await ensureCollabV2Migrated(env);
  await ensureCollaborationSchema(env);
  await ensureCollaborationScopeSchema(env, scope);
  const db = env.AGENT_AUDIT;
  const isPrivate = input.isPrivate ? 1 : 0;
  const visibility = isPrivate ? "private" : "shared";
  await db.batch([
    db.prepare(
      `INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,topic,is_private)
       SELECT ?,?,?,?,?,?,?,'channel',?,? ${isTeamWorkspaceId(scope.workspaceId) ? "WHERE EXISTS (SELECT 1 FROM team_workspace_memberships creator WHERE creator.tenant_id=? AND creator.workspace_id=? AND creator.user_id=? AND creator.status='active')" : ""}`,
    ).bind(
      input.roomId,
      scope.tenantId,
      scope.workspaceId,
      input.title,
      visibility,
      scope.userId,
      input.createdAt,
      input.topic ?? null,
      isPrivate,
      ...(isTeamWorkspaceId(scope.workspaceId) ? [scope.tenantId, scope.workspaceId, scope.userId] : []),
    ),
    db.prepare(
      `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
       SELECT ?,?,?,?,?,?,'human','owner','active',?,NULL,? WHERE EXISTS (SELECT 1 FROM collaboration_rooms r WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=? AND r.created_by_user_id=?)`,
    ).bind(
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
  return (await getCollabRoom(env, scope, input.roomId))!;
}

export async function joinChannel(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  createdAt: number,
): Promise<boolean> {
  await ensureCollabV2Migrated(env);
  const channel = await env.AGENT_AUDIT.prepare(
    "SELECT room_id FROM collaboration_rooms WHERE tenant_id=? AND workspace_id=? AND room_id=? AND kind='channel'",
  )
    .bind(scope.tenantId, scope.workspaceId, roomId)
    .first();
  if (!channel) throw new CollaborationStoreError("Channel not found.", 404);
  const inserted = await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     SELECT ?,?,?,?,?,?,'human','member','active',?,NULL,? WHERE EXISTS (SELECT 1 FROM collaboration_rooms r WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=? AND r.kind='channel')
       AND NOT EXISTS (SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.actor_id=? AND m.status='active') RETURNING actor_id`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
      scope.userId,
      humanActorId(scope.userId),
      JSON.stringify(ALL_HUMAN_CAPABILITIES),
      createdAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      humanActorId(scope.userId),
    )
    .all();
  return inserted.results.length === 1;
}

export async function leaveChannel(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  removedAt: number,
): Promise<boolean> {
  await ensureMember(env, scope, roomId);
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_memberships SET status='removed', removed_at=? WHERE tenant_id=? AND workspace_id=? AND room_id=? AND user_id=? AND actor_id=? AND status='active'
     AND EXISTS (SELECT 1 FROM collaboration_rooms r WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=? AND r.kind='channel' AND r.created_by_user_id<>?) RETURNING actor_id`,
  )
    .bind(
      removedAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
      humanActorId(scope.userId),
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
    )
    .all();
  return result.results.length === 1;
}

export async function listPublicChannels(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
): Promise<CollabV2RoomRow[]> {
  await ensureCollabV2Migrated(env);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT r.*, 0 AS last_message_seq, 0 AS unread_count
     FROM collaboration_rooms r
     WHERE r.tenant_id=? AND r.workspace_id=? AND r.kind='channel' AND r.is_private=0
     ORDER BY r.created_at DESC LIMIT 100`,
  )
    .bind(scope.tenantId, scope.workspaceId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowRoom);
}

export function dmKeyFor(userA: string, userB: string): string {
  const pair = [userA.trim().toLowerCase(), userB.trim().toLowerCase()].sort();
  return `dm:${pair[0]}:${pair[1]}`;
}

export async function openDm(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  peerUserId: string,
  createdAt: number,
): Promise<CollabV2RoomRow> {
  await ensureCollabV2Migrated(env);
  if (!await isCollaborationWorkspaceMember(env, scope, peerUserId)) {
    throw new CollaborationStoreError("Choose a current workspace member.", 403);
  }
  const key = dmKeyFor(scope.userId, peerUserId);
  const existing = await env.AGENT_AUDIT.prepare(
    "SELECT room_id FROM collaboration_rooms WHERE tenant_id=? AND workspace_id=? AND dm_key=?",
  )
    .bind(scope.tenantId, scope.workspaceId, key)
    .first<{ room_id: string }>();
  if (existing?.room_id) {
    await ensureDmMembership(env, scope, existing.room_id, peerUserId, createdAt);
    return (await getCollabRoom(env, scope, existing.room_id))!;
  }
  const roomId = `dm_${randomHex(10)}`;
  const title = `DM: ${scope.userId}, ${peerUserId}`;
  const db = env.AGENT_AUDIT;
  await db.batch([
    db.prepare(
      `INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private,dm_key)
       VALUES (?,?,?,?,?,?,?,'dm',1,?)`,
    ).bind(roomId, scope.tenantId, scope.workspaceId, title, "private", scope.userId, createdAt, key),
    db.prepare(
      `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
       VALUES (?,?,?,?,?,?,'human','owner','active',?,NULL,?)`,
    ).bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
      scope.userId,
      humanActorId(scope.userId),
      JSON.stringify(ALL_HUMAN_CAPABILITIES),
      createdAt,
    ),
    db.prepare(
      `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
       VALUES (?,?,?,?,?,?,'human','member','active',?,NULL,?)`,
    ).bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      peerUserId,
      peerUserId,
      humanActorId(peerUserId),
      JSON.stringify(ALL_HUMAN_CAPABILITIES),
      createdAt,
    ),
  ]);
  return (await getCollabRoom(env, scope, roomId))!;
}

async function ensureDmMembership(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  peerUserId: string,
  createdAt: number,
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     SELECT ?,?,?,?,?,?,'human','member','active',?,NULL,? WHERE NOT EXISTS (
       SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.user_id=? AND m.status='active'
     )`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
      scope.userId,
      humanActorId(scope.userId),
      JSON.stringify(ALL_HUMAN_CAPABILITIES),
      createdAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      scope.userId,
    )
    .run();
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     SELECT ?,?,?,?,?,?,'human','member','active',?,NULL,? WHERE NOT EXISTS (
       SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.user_id=? AND m.status='active'
     )`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      roomId,
      peerUserId,
      peerUserId,
      humanActorId(peerUserId),
      JSON.stringify(ALL_HUMAN_CAPABILITIES),
      createdAt,
      scope.tenantId,
      scope.workspaceId,
      roomId,
      peerUserId,
    )
    .run();
}

/** Unread means newer than the reader's mark and not written by the reader. An employee's message still counts for its owner. */
export async function listRoomsByKind(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  kind: CollabRoomKind,
  options: { publicOnly?: boolean; includeArchived?: boolean } = {},
): Promise<CollabV2RoomRow[]> {
  await ensureCollabV2Migrated(env);
  const publicFilter = options.publicOnly ? " AND r.is_private=0 " : "";
  const archiveFilter = options.includeArchived ? "" : " AND archive.room_id IS NULL ";
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT r.*,
      COALESCE((SELECT MAX(m.seq) FROM collaboration_messages m WHERE m.tenant_id=r.tenant_id AND m.workspace_id=r.workspace_id AND m.room_id=r.room_id),0) AS last_message_seq,
      (SELECT COUNT(*) FROM collaboration_messages m WHERE m.tenant_id=r.tenant_id AND m.workspace_id=r.workspace_id AND m.room_id=r.room_id
        AND NOT (m.sender_kind='human' AND m.sender_user_id=?)
        AND m.seq>COALESCE(mark.last_read_seq,0)) AS unread_count,
      (SELECT COUNT(DISTINCT members.actor_id) FROM collaboration_memberships members WHERE members.tenant_id=r.tenant_id AND members.workspace_id=r.workspace_id AND members.room_id=r.room_id AND members.status='active') AS member_count,
      archive.archived_at AS archived_at
     FROM collaboration_rooms r
     LEFT JOIN collaboration_read_cursors mark ON mark.tenant_id=r.tenant_id AND mark.workspace_id=r.workspace_id AND mark.room_id=r.room_id AND mark.user_id=? AND mark.thread_root_id=''
     LEFT JOIN collaboration_room_archives archive ON archive.tenant_id=r.tenant_id AND archive.workspace_id=r.workspace_id AND archive.room_id=r.room_id AND archive.user_id=?
     WHERE r.tenant_id=? AND r.workspace_id=? AND r.kind=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships mine WHERE mine.tenant_id=r.tenant_id AND mine.workspace_id=r.workspace_id AND mine.room_id=r.room_id AND mine.user_id=? AND mine.status='active')${publicFilter}${archiveFilter}
     ORDER BY r.created_at DESC LIMIT 100`,
  )
    .bind(scope.userId, scope.userId, scope.userId, scope.tenantId, scope.workspaceId, kind, scope.userId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowRoom);
}

async function getCollabRoom(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
): Promise<CollabV2RoomRow | null> {
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT r.*,
      COALESCE((SELECT MAX(m.seq) FROM collaboration_messages m WHERE m.tenant_id=r.tenant_id AND m.workspace_id=r.workspace_id AND m.room_id=r.room_id),0) AS last_message_seq,
      0 AS unread_count,
      archive.archived_at AS archived_at
     FROM collaboration_rooms r
     LEFT JOIN collaboration_room_archives archive ON archive.tenant_id=r.tenant_id AND archive.workspace_id=r.workspace_id AND archive.room_id=r.room_id AND archive.user_id=?
     WHERE r.tenant_id=? AND r.workspace_id=? AND r.room_id=?
       AND EXISTS (SELECT 1 FROM collaboration_memberships m WHERE m.tenant_id=r.tenant_id AND m.workspace_id=r.workspace_id AND m.room_id=r.room_id AND m.user_id=? AND m.status='active')`,
  )
    .bind(scope.userId, scope.tenantId, scope.workspaceId, roomId, scope.userId)
    .first<Record<string, unknown>>();
  return row ? rowRoom(row) : null;
}

export async function setRoomArchived(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  archived: boolean,
  now: number,
): Promise<number | null> {
  await ensureMember(env, scope, roomId);
  if (!archived) {
    await env.AGENT_AUDIT.prepare(
      "DELETE FROM collaboration_room_archives WHERE tenant_id=? AND workspace_id=? AND room_id=? AND user_id=?",
    )
      .bind(scope.tenantId, scope.workspaceId, roomId, scope.userId)
      .run();
    return null;
  }
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_room_archives (tenant_id,workspace_id,room_id,user_id,archived_at,updated_at)
     VALUES (?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,room_id,user_id) DO UPDATE SET updated_at=excluded.updated_at`,
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, scope.userId, now, now)
    .run();
  return now;
}

/**
 * Numbers the message inside the write, so messages saved at one moment never share a number.
 * A message keeps its first number: a repeated Slack or Teams delivery must not make it unread again.
 */
export async function finalizeMessageV2(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  messageId: string,
  input: {
    roomId: string;
    threadRootMessageId?: string | null;
    messageKind?: string | null;
    alsoInChannel?: boolean;
  },
): Promise<number> {
  await ensureCollabV2Migrated(env);
  const row = await env.AGENT_AUDIT.prepare(
    `UPDATE collaboration_messages SET seq=COALESCE(seq,(SELECT COALESCE(MAX(m.seq),0)+1 FROM collaboration_messages m WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=?)), thread_root_id=?, message_kind=COALESCE(?, message_kind), also_in_channel=?
     WHERE tenant_id=? AND workspace_id=? AND message_id=? AND room_id=? RETURNING seq`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      input.roomId,
      input.threadRootMessageId ?? null,
      input.messageKind ?? null,
      input.alsoInChannel ? 1 : 0,
      scope.tenantId,
      scope.workspaceId,
      messageId,
      input.roomId,
    )
    .first<{ seq: number }>();
  return Number(row?.seq ?? 0);
}

const PRESENCE_FRESH_MS = 5 * 60 * 1000;

export async function listRoomPresence(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  now = Date.now(),
): Promise<Array<{ actorId: string; label: string; state: "online" | "away" | "working" }>> {
  await ensureMember(env, scope, roomId);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT m.actor_id, m.display_name, m.actor_kind, p.state AS presence_state, p.updated_at
     FROM collaboration_memberships m
     LEFT JOIN collaboration_presence p
       ON p.tenant_id=m.tenant_id AND p.workspace_id=m.workspace_id AND p.actor_id=m.actor_id
     WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.status='active'`,
  ).bind(scope.tenantId, scope.workspaceId, roomId).all<Record<string, unknown>>();
  return (rows.results ?? []).map((row) => {
    const updated = row.updated_at == null ? 0 : Number(row.updated_at);
    const stored = row.presence_state === "online" || row.presence_state === "working" ? row.presence_state : "away";
    const fresh = now - updated < PRESENCE_FRESH_MS;
    const state = stored === "working" ? "working" : fresh && stored === "online" ? "online" : "away";
    return { actorId: String(row.actor_id), label: String(row.display_name), state };
  });
}

export async function touchRoomPresence(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  state: "online" | "away" | "working",
  now = Date.now(),
): Promise<void> {
  await ensureMember(env, scope, roomId);
  const actorId = humanActorId(scope.userId);
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_presence (tenant_id,workspace_id,user_id,actor_id,state,updated_at)
     VALUES (?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,actor_id)
     DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at, user_id=excluded.user_id`,
  ).bind(scope.tenantId, scope.workspaceId, scope.userId, actorId, state, now).run();
}

/** The newest message number in a room. The caller checks room access. */
export async function latestCollaborationMessageSeq(env: Pick<Env, "AGENT_AUDIT">, scope: CollaborationScope, roomId: string): Promise<number> {
  await ensureCollabV2Migrated(env);
  const row = await env.AGENT_AUDIT.prepare("SELECT COALESCE(MAX(seq),0) AS seq FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND room_id=?")
    .bind(scope.tenantId, scope.workspaceId, roomId)
    .first<{ seq: number }>();
  return Number(row?.seq ?? 0);
}

export { COLLAB_TENANT_ID };
