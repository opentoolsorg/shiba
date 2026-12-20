/**
 * `brain.rooms` scheduled job: for each synced Slack or Teams room, queue one brain
 * extraction job for the human messages that arrived since the last read. The cursor
 * (`brain_source_cursors`) only moves after the job is queued or has run.
 */
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { enqueue } from "../platform/queues.js";
import { brainWorkspaceForCollaboration } from "./brain-access.js";
import {
  BRAIN_ROOM_BATCH_MESSAGES,
  companyBrainEnabled,
  runBrainExtraction,
} from "./brain-ingest.js";
import { BrainStore } from "./brain-store.js";

export const BRAIN_ROOMS_PER_TICK = 25;
/** Leave the newest minute alone so messages with the same timestamp land in one window. */
export const BRAIN_ROOM_SETTLE_MS = 60_000;

export async function tickBrainRooms(env: Env, now = Date.now()): Promise<number> {
  if (!companyBrainEnabled(env) || !env.AGENT_AUDIT) return 0;
  const store = new BrainStore(env.AGENT_AUDIT, () => now);
  const links = await env.AGENT_AUDIT.prepare(
    `SELECT DISTINCT workspace_id, room_id FROM sync_channel_links
     WHERE active=1 AND state IN ('syncing','history','catching-up') ORDER BY updated_at LIMIT ?`,
  )
    .bind(BRAIN_ROOMS_PER_TICK)
    .all<{ workspace_id: string; room_id: string }>();
  let queued = 0;
  for (const link of links.results) {
    const workspaceId = brainWorkspaceForCollaboration(link.workspace_id);
    const since = await store.roomCursor(workspaceId, link.room_id);
    const settled = now - BRAIN_ROOM_SETTLE_MS;
    const window = await env.AGENT_AUDIT.prepare(
      `SELECT created_at FROM collaboration_messages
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
        BRAIN_ROOM_BATCH_MESSAGES,
      )
      .all<{ created_at: number }>();
    const until = window.results.at(-1)?.created_at;
    if (until === undefined) continue;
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
