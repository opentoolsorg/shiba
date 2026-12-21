import type { CollabMessageReaction } from "@shiba/shared";
import { CollaborationStoreError, type CollaborationScope } from "./collaboration-store.js";
import { ensureCollabV2Migrated, ensureMember } from "./collaboration-v2-store.js";
import type { Env } from "./env.js";

/** A reaction or pin belongs to a message that this room still shows. */
async function requireRoomMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageId: string,
): Promise<void> {
  await ensureMember(env, scope, roomId);
  const message = await env.AGENT_AUDIT.prepare(
    "SELECT 1 FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=? AND deleted_at IS NULL",
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, messageId)
    .first();
  if (!message) throw new CollaborationStoreError("Message not found.", 404);
}

export interface CollabMessageMarks {
  reactions?: CollabMessageReaction[];
  pinned?: true;
}

const MESSAGE_MARKS_LIMIT = 2_000;

/** Reactions and pins for one page of messages, in one read. The caller checks room access. */
export async function listMessageMarks(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageIds: string[],
): Promise<Map<string, CollabMessageMarks>> {
  const marks = new Map<string, CollabMessageMarks>();
  if (!messageIds.length) return marks;
  const ids = JSON.stringify(messageIds);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT message_id, NULL AS emoji, 0 AS count, 0 AS mine, 0 AS first_at FROM collaboration_pins
      WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id IN (SELECT value FROM json_each(?))
     UNION ALL
     SELECT message_id, emoji, COUNT(*), MAX(user_id=?), MIN(created_at) FROM collaboration_reactions
      WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id IN (SELECT value FROM json_each(?))
      GROUP BY message_id, emoji
     ORDER BY first_at, emoji LIMIT ${MESSAGE_MARKS_LIMIT}`,
  )
    .bind(
      scope.tenantId, scope.workspaceId, roomId, ids,
      scope.userId, scope.tenantId, scope.workspaceId, roomId, ids,
    )
    .all<{ message_id: string; emoji: string | null; count: number; mine: number }>();
  for (const row of rows.results ?? []) {
    const mark = marks.get(row.message_id) ?? {};
    marks.set(row.message_id, mark);
    if (row.emoji === null) mark.pinned = true;
    else (mark.reactions ??= []).push({ emoji: row.emoji, count: Number(row.count), mine: Number(row.mine) === 1 });
  }
  return marks;
}

export async function toggleReaction(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: { roomId: string; messageId: string; emoji: string; createdAt: number },
): Promise<{ added: boolean }> {
  await requireRoomMessage(env, scope, input.roomId, input.messageId);
  const existing = await env.AGENT_AUDIT.prepare(
    "SELECT 1 FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND message_id=? AND user_id=? AND emoji=?",
  )
    .bind(scope.tenantId, scope.workspaceId, input.messageId, scope.userId, input.emoji)
    .first();
  if (existing) {
    await env.AGENT_AUDIT.prepare(
      "DELETE FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND message_id=? AND user_id=? AND emoji=?",
    )
      .bind(scope.tenantId, scope.workspaceId, input.messageId, scope.userId, input.emoji)
      .run();
    return { added: false };
  }
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_reactions (tenant_id,workspace_id,room_id,message_id,user_id,emoji,created_at)
     VALUES (?,?,?,?,?,?,?)`,
  )
    .bind(scope.tenantId, scope.workspaceId, input.roomId, input.messageId, scope.userId, input.emoji, input.createdAt)
    .run();
  return { added: true };
}


export async function removeReaction(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: { roomId: string; messageId: string; emoji: string },
): Promise<{ removed: boolean }> {
  await ensureMember(env, scope, input.roomId);
  const result = await env.AGENT_AUDIT.prepare(
    "DELETE FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=? AND user_id=? AND emoji=?",
  )
    .bind(scope.tenantId, scope.workspaceId, input.roomId, input.messageId, scope.userId, input.emoji)
    .run();
  return { removed: Number(result.meta?.changes ?? 0) === 1 };
}

export async function pinMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageId: string,
  createdAt: number,
): Promise<void> {
  await requireRoomMessage(env, scope, roomId, messageId);
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_pins (tenant_id,workspace_id,room_id,message_id,pinned_by_user_id,created_at)
     VALUES (?,?,?,?,?,?) ON CONFLICT(tenant_id,workspace_id,room_id,message_id) DO NOTHING`,
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, messageId, scope.userId, createdAt)
    .run();
}

export async function unpinMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageId: string,
): Promise<boolean> {
  await ensureMember(env, scope, roomId);
  const result = await env.AGENT_AUDIT.prepare(
    "DELETE FROM collaboration_pins WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=?",
  )
    .bind(scope.tenantId, scope.workspaceId, roomId, messageId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function saveMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  messageId: string,
  savedAt: number,
): Promise<void> {
  await ensureMember(env, scope, roomId);
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_saved (tenant_id,workspace_id,user_id,room_id,message_id,saved_at)
     VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
  )
    .bind(scope.tenantId, scope.workspaceId, scope.userId, roomId, messageId, savedAt)
    .run();
}

export async function unsaveMessage(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  messageId: string,
): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare(
    "DELETE FROM collaboration_saved WHERE tenant_id=? AND workspace_id=? AND user_id=? AND message_id=?",
  )
    .bind(scope.tenantId, scope.workspaceId, scope.userId, messageId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function listSavedMessages(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
): Promise<Array<{ roomId: string; messageId: string; savedAt: number }>> {
  await ensureCollabV2Migrated(env);
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT room_id, message_id, saved_at FROM collaboration_saved WHERE tenant_id=? AND workspace_id=? AND user_id=? ORDER BY saved_at DESC LIMIT 200",
  )
    .bind(scope.tenantId, scope.workspaceId, scope.userId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((row) => ({
    roomId: String(row.room_id),
    messageId: String(row.message_id),
    savedAt: Number(row.saved_at),
  }));
}

export async function followThread(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  threadRootMessageId: string,
  createdAt: number,
): Promise<void> {
  await ensureMember(env, scope, roomId);
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_thread_follows (tenant_id,workspace_id,user_id,room_id,thread_root_id,created_at)
     VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
  )
    .bind(scope.tenantId, scope.workspaceId, scope.userId, roomId, threadRootMessageId, createdAt)
    .run();
}

export async function unfollowThread(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  roomId: string,
  threadRootMessageId: string,
): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare(
    "DELETE FROM collaboration_thread_follows WHERE tenant_id=? AND workspace_id=? AND user_id=? AND room_id=? AND thread_root_id=?",
  )
    .bind(scope.tenantId, scope.workspaceId, scope.userId, roomId, threadRootMessageId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

/** A read mark only moves forward, so a second tab with an older view cannot make read messages unread. */
export async function upsertReadCursor(
  env: Pick<Env, "AGENT_AUDIT">,
  scope: CollaborationScope,
  input: { roomId: string; lastReadSeq: number; threadRootMessageId?: string; updatedAt: number },
): Promise<void> {
  await ensureMember(env, scope, input.roomId);
  const threadKey = input.threadRootMessageId ?? "";
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_read_cursors (tenant_id,workspace_id,user_id,room_id,thread_root_id,last_read_seq,updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,user_id,room_id,thread_root_id)
     DO UPDATE SET last_read_seq=MAX(collaboration_read_cursors.last_read_seq, excluded.last_read_seq), updated_at=excluded.updated_at`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      scope.userId,
      input.roomId,
      threadKey,
      input.lastReadSeq,
      input.updatedAt,
    )
    .run();
}
