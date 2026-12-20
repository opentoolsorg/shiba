/**
 * `brain.rooms` scheduled job: for each synced Slack or Teams room, queue one brain
 * extraction job for the human messages that arrived since the last read. The cursor
 * (`brain_source_cursors`) only moves after the job is queued or has run.
 */
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { enqueue } from "../platform/queues.js";
import { brainWorkspaceForCollaboration } from "./brain-access.js";
import { BRAIN_EXTRACT_MAX_INPUT_CHARS } from "./brain-extract.js";
import {
  BRAIN_ROOM_BATCH_MESSAGES,
  companyBrainEnabled,
  runBrainExtraction,
} from "./brain-ingest.js";
import { BrainStore } from "./brain-store.js";

export const BRAIN_ROOMS_PER_TICK = 25;
/** Leave the newest minute alone so messages with the same timestamp land in one window. */
export const BRAIN_ROOM_SETTLE_MS = 60_000;
/** Room for the date and author name the extraction text puts before each message. */
const LINE_OVERHEAD_CHARS = 80;

/**
 * The last message time a window can take within the extraction budget. Messages that share a
 * time stay in one window, because the cursor is a time: if the budget would split them, the
 * window ends before them (or, when they are the first messages, takes them all). The same holds
 * at the message limit: callers pass one row more than the limit, so a split there shows.
 */
export function roomWindowEnd(
  rows: Array<{ created_at: number; chars: number }>,
  budgetChars: number,
  maxRows = BRAIN_ROOM_BATCH_MESSAGES,
): number | undefined {
  let budget = budgetChars;
  let fitted = 0;
  for (const row of rows) {
    const cost = Number(row.chars) + LINE_OVERHEAD_CHARS;
    if (fitted >= maxRows || (fitted > 0 && cost > budget)) break;
    budget -= cost;
    fitted += 1;
  }
  if (!fitted) return undefined;
  const end = rows[fitted - 1]!.created_at;
  if (fitted === rows.length || rows[fitted]!.created_at !== end) return end;
  const earlier = rows
    .slice(0, fitted)
    .filter((row) => row.created_at < end)
    .at(-1);
  return earlier ? earlier.created_at : end;
}

export async function tickBrainRooms(env: Env, now = Date.now()): Promise<number> {
  if (!companyBrainEnabled(env) || !env.AGENT_AUDIT) return 0;
  const store = new BrainStore(env.AGENT_AUDIT, () => now);
  // Only rooms whose backfill is done: backfill writes older messages after newer ones, and the
  // cursor is a message time, so it would skip them. A room that finishes backfill starts from
  // its first message. The least recently read rooms go first, so quiet rooms cannot fill
  // every tick.
  const links = await env.AGENT_AUDIT.prepare(
    `SELECT l.workspace_id, l.room_id FROM sync_channel_links l
     LEFT JOIN brain_source_cursors c ON c.room_id = l.room_id
     WHERE l.active=1 AND l.state='syncing'
     GROUP BY l.workspace_id, l.room_id
     ORDER BY MIN(COALESCE(c.updated_at, 0)), l.room_id LIMIT ?`,
  )
    .bind(BRAIN_ROOMS_PER_TICK)
    .all<{ workspace_id: string; room_id: string }>();
  let queued = 0;
  for (const link of links.results) {
    const workspaceId = brainWorkspaceForCollaboration(link.workspace_id);
    const since = await store.roomCursor(workspaceId, link.room_id);
    const settled = now - BRAIN_ROOM_SETTLE_MS;
    const window = await env.AGENT_AUDIT.prepare(
      `SELECT created_at, length(body) AS chars FROM collaboration_messages
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND deleted_at IS NULL AND sender_kind='human'
         AND created_at > ? AND created_at <= ?
       ORDER BY created_at LIMIT ?`,
    )
      .bind(
        COLLAB_TENANT_ID,
        link.workspace_id,
        link.room_id,
        since,
        settled,
        // One extra row shows whether the last message's time continues past the batch.
        BRAIN_ROOM_BATCH_MESSAGES + 1,
      )
      .all<{ created_at: number; chars: number }>();
    // Stop the window where the extraction text would be cut, so no message is skipped: the
    // cursor moves only past messages the model reads. A window always takes its first message.
    const until = roomWindowEnd(window.results, BRAIN_EXTRACT_MAX_INPUT_CHARS);
    if (until === undefined) {
      // Nothing new: note the visit so this room goes to the back of the queue.
      await store.setRoomCursor(workspaceId, link.room_id, since);
      continue;
    }
    const message = {
      type: "brain-extract" as const,
      workspaceId,
      sourceKind: "room" as const,
      sourceId: link.room_id,
      version: until,
      since,
      until,
    };
    try {
      if (env.INGEST_QUEUE) await enqueue("INGEST_QUEUE", message, env);
      else await runBrainExtraction(env, message);
    } catch (error) {
      console.error(
        "brain room extraction could not be queued",
        error instanceof Error ? error.message : String(error),
      );
      continue;
    }
    await store.setRoomCursor(workspaceId, link.room_id, until);
    queued += 1;
  }
  return queued;
}
