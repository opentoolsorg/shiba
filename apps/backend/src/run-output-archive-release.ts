import { isTerminalStatus, type RunStatus } from "@shiba/shared";
import type { Env } from "./env.js";
import { runRoomName, type RunRoomIdentity } from "./run-room-events.js";
import { releaseRunOutputArchiveReservation } from "./run-output-archive-reservations.js";

export async function releaseRunOutputArchiveCapacity(
  env: Pick<Env, "AGENT_AUDIT" | "ConversationRoom">,
  value: RunRoomIdentity & { ownerAccountId: string; status: RunStatus },
): Promise<void> {
  if (value.status === "completed" || !isTerminalStatus(value.status)) return;
  const releases = [
    releaseRunOutputArchiveReservation(env, value),
    Promise.resolve().then(() => env.ConversationRoom.getByName(runRoomName(value.ownerId, value.sessionId)).releaseRunOutputArchive(value)),
  ];
  const results = await Promise.allSettled(releases);
  if (results.some((result) => result.status === "rejected")) throw new Error("Output archive capacity release failed.");
}
