/**
 * `brain.rooms` scheduled job: for each synced Slack or Teams room, queue one brain extraction
 * job for human messages the brain has not read yet. Reads go by message id, not by time:
 * a Slack retry can store an older message after newer ones, so each visit looks back a day
 * from the newest message read and skips only the ids already read (`brain_room_reads`).
 * The ids are recorded only after the extraction write succeeds, so a failed job loses nothing.
 */
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { enqueue } from "../platform/queues.js";
import { brainWorkspaceForCollaboration } from "./brain-access.js";
import { BRAIN_ROOM_BATCH_MESSAGES, BRAIN_ROOM_LATE_MS, companyBrainEnabled } from "./brain-ingest.js";
import { BrainSourceReads } from "./brain-source-reads.js";

export const BRAIN_ROOMS_PER_TICK = 25;
/** Message text that one room job takes, about four model calls. */
const ROOM_WINDOW_CHARS = 24_000;
/** Leave the newest minute alone, so a message edited right after it was sent is read once. */
export const BRAIN_ROOM_SETTLE_MS = 60_000;
/**
 * How long a queued window keeps its room out of the next visits, so no second job reads the same
 * messages. A job that finishes ends this at once. The tries of a job that fails normally end
 * within this time. Then the room is read again.
 */
export const BRAIN_ROOM_JOB_MS = 60 * 60 * 1000;
/** Room for the date and author name the extraction text puts before each message. */
const LINE_OVERHEAD_CHARS = 80;

/**
 * How many of these messages (oldest first) one job takes: as many as fit `budgetChars`, and
 * always the first one. A first message longer than the budget goes alone, and the job reads it
 * in parts, so no text is cut.
 */
export function roomWindowSize(
  rows: Array<{ chars: number }>,
  budgetChars: number,
  maxRows = BRAIN_ROOM_BATCH_MESSAGES,
): number {
  let budget = budgetChars;
  let fitted = 0;
  for (const row of rows) {
    const cost = Number(row.chars) + LINE_OVERHEAD_CHARS;
    if (fitted >= maxRows || (fitted > 0 && cost > budget)) break;
    budget -= cost;
    fitted += 1;
  }
  return fitted;
}

export async function tickBrainRooms(env: Env, now = Date.now()): Promise<number> {
  if (!companyBrainEnabled(env) || !env.AGENT_AUDIT) return 0;
  const reads = new BrainSourceReads(env.AGENT_AUDIT, () => now);
  // Only rooms whose backfill is done: backfill brings in a room's whole history, older than the
  // look-back, so a room that finishes backfill starts from its first message. The least
  // recently visited rooms go first, so quiet rooms cannot fill every tick. Only workspaces that
  // turned the brain on take part; the join filters them in SQL, so rooms of workspaces that are
  // off cannot fill the tick. The CASE maps a room's workspace to the brain id the way
  // `brainWorkspaceForCollaboration` does (team `ws_…` ids stay, the rest are "self-hosted").
  const links = await env.AGENT_AUDIT.prepare(
    `SELECT l.workspace_id, l.room_id FROM sync_channel_links l
     JOIN brain_workspace_settings s ON s.enabled = 1
       AND s.workspace_id = CASE WHEN substr(l.workspace_id, 1, 3) = 'ws_' THEN l.workspace_id ELSE 'self-hosted' END
     LEFT JOIN brain_source_cursors c ON c.room_id = l.room_id
     WHERE l.active=1 AND l.state='syncing' AND COALESCE(c.updated_at, 0) <= ?
     GROUP BY l.workspace_id, l.room_id
     ORDER BY MIN(COALESCE(c.updated_at, 0)), l.room_id LIMIT ?`,
  )
    .bind(now, BRAIN_ROOMS_PER_TICK)
    .all<{ workspace_id: string; room_id: string }>();
  let queued = 0;
  for (const link of links.results) {
    const workspaceId = brainWorkspaceForCollaboration(link.workspace_id);
    const newestRead = await reads.roomCursor(workspaceId, link.room_id);
    const unread = await env.AGENT_AUDIT.prepare(
      `SELECT m.message_id, m.created_at, length(m.body) AS chars FROM collaboration_messages m
       WHERE m.tenant_id=? AND m.workspace_id=? AND m.room_id=? AND m.deleted_at IS NULL AND m.sender_kind='human'
         AND m.created_at > ? AND m.created_at <= ?
         AND NOT EXISTS (SELECT 1 FROM brain_room_reads r
           WHERE r.workspace_id=? AND r.room_id=? AND r.message_id=m.message_id)
       ORDER BY m.created_at, m.message_id LIMIT ?`,
    )
      .bind(
        COLLAB_TENANT_ID,
        link.workspace_id,
        link.room_id,
        Math.max(0, newestRead - BRAIN_ROOM_LATE_MS),
        now - BRAIN_ROOM_SETTLE_MS,
        workspaceId,
        link.room_id,
        BRAIN_ROOM_BATCH_MESSAGES,
      )
      .all<{ message_id: string; created_at: number; chars: number }>();
    const window = unread.results.slice(0, roomWindowSize(unread.results, ROOM_WINDOW_CHARS));
    if (!window.length) {
      // Nothing new: note the visit so this room goes to the back of the queue.
      await reads.setNextRoomVisit(workspaceId, link.room_id, now);
      continue;
    }
    const message = {
      type: "brain-extract" as const,
      workspaceId,
      sourceKind: "room" as const,
      sourceId: link.room_id,
      version: Math.max(1, ...window.map((row) => row.created_at)),
      messageIds: window.map((row) => row.message_id),
    };
    try {
      if (env.INGEST_QUEUE) {
        // Before the job is sent: a fast job can finish before the next line runs.
        await reads.setNextRoomVisit(workspaceId, link.room_id, now + BRAIN_ROOM_JOB_MS);
        await enqueue("INGEST_QUEUE", message, env);
      } else {
        // With no queue the job runs now, still through the workspace's writer.
        await (await import("./brain-writer.js")).runBrainExtractionWrite(env, message);
        await reads.setNextRoomVisit(workspaceId, link.room_id, now);
      }
    } catch (error) {
      console.error(
        "brain room extraction could not be queued",
        error instanceof Error ? error.message : String(error),
      );
      await reads.setNextRoomVisit(workspaceId, link.room_id, now);
      continue;
    }
    queued += 1;
  }
  return queued;
}
