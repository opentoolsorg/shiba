import type { RunStatus } from "@shiba/shared";
import type { Env } from "./env.js";
import { runRoomName, type RunRoomIdentity } from "./run-room-events.js";
import { fetchRunOutputArchiveReservationIds, releaseRunOutputArchiveReservations } from "./run-output-archive-reservations.js";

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
  // Order matters: the room-side writer is frozen FIRST, with bounded retry, and only
  // then is the D1 reservation refunded. If the room freeze never succeeds the refund
  // simply never happens — the lease stays counted until expiry, so capacity can only
  // ever be under-released, never over-admitted while a writer may still be alive.
  const identity = { ownerId: value.ownerId, sessionId: value.sessionId, runId: value.runId };
  const reservationIds = await fetchRunOutputArchiveReservationIds(env, value);
  if (!reservationIds.length) return;
  const room = env.ConversationRoom.getByName(runRoomName(value.ownerId, value.sessionId));
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await room.releaseRunOutputArchive(identity, reservationIds);
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 250 * 4 ** attempt));
    }
  }
  if (lastError !== undefined) throw lastError instanceof Error ? lastError : new Error(String(lastError));
  await releaseRunOutputArchiveReservations(env, value);
}
