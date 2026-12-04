import type { RunStatus } from "@shiba/shared";
import type { Env } from "./env.js";
import { runRoomName, type RunRoomIdentity } from "./run-room-events.js";
import { releaseRunOutputArchiveReservations } from "./run-output-archive-reservations.js";

/**
 * Only runs that ended without success and can no longer write may hand back archive capacity. `completed` keeps its
 * committed archive, and `unknown` work may still be in flight, so it never releases early.
 */
export function canReleaseOutputArchiveCapacity(status: RunStatus): boolean {
  return status === "error" || status === "cancelled" || status === "aborted";
}

/**
 * Frees owner and room archive capacity for a run that ended without success. The archived output itself is kept
 * and stays readable until its original lease expires; the room's maintenance alarm prunes it then.
 */
export async function releaseRunOutputArchiveCapacity(
  env: Pick<Env, "AGENT_AUDIT" | "ConversationRoom">,
  value: RunRoomIdentity & { ownerAccountId: string; status: RunStatus },
): Promise<void> {
  if (!canReleaseOutputArchiveCapacity(value.status)) return;
  const reservationIds = await releaseRunOutputArchiveReservations(env, value);
  if (!reservationIds.length) return;
  const identity = { ownerId: value.ownerId, sessionId: value.sessionId, runId: value.runId };
  await env.ConversationRoom.getByName(runRoomName(value.ownerId, value.sessionId))
    .releaseRunOutputArchive(identity, reservationIds);
}
