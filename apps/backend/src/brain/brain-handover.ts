/**
 * Changed owners. Several people can own one thing, so a newer `owns` fact never ends an older
 * one by itself. The review list asks a person. One rule, `canEndOwnership`, decides which
 * questions the list asks and which answers the API saves. Pure, like `brain-freshness.ts`.
 */
import { audienceCovers } from "./brain-freshness.js";
import { type BrainClaimRow, claimAudience } from "./brain-store.js";

export interface Handover {
  older: BrainClaimRow;
  newer: BrainClaimRow;
}

/** `newer` names a later, other owner of the same thing, and every reader of `older` can see it. */
export function canEndOwnership({ older, newer }: Handover): boolean {
  return (
    older.object_entity_id !== null &&
    older.object_entity_id === newer.object_entity_id &&
    older.entity_id !== newer.entity_id &&
    older.stated_at < newer.stated_at &&
    [older, newer].every((claim) => claim.predicate === "owns" && claim.status === "current") &&
    // Otherwise some readers of the older fact lose their answer without being able to see why.
    audienceCovers(claimAudience(newer), claimAudience(older))
  );
}

/**
 * A person said "both own it": they checked the older fact after the newer one was accepted.
 * An accept also sets the check time, to `confirmed_at`. That is no answer.
 */
function bothOwnIt({ older, newer }: Handover): boolean {
  const checkedAt = older.verified_at ?? 0;
  return checkedAt > (older.confirmed_at ?? 0) && checkedAt >= (newer.confirmed_at ?? 0);
}

/**
 * The questions these facts raise, newest first. Each older owner comes once, next to the newest
 * later owner. Pass only facts the reader can see.
 */
export function openHandovers(claims: BrainClaimRow[]): Handover[] {
  const newestFirst = [...claims].sort((a, b) => b.stated_at - a.stated_at);
  return newestFirst
    .flatMap((older) => {
      const newer = newestFirst.find(
        (claim) => canEndOwnership({ older, newer: claim }) && !bothOwnIt({ older, newer: claim }),
      );
      return newer ? [{ older, newer }] : [];
    })
    .sort((a, b) => b.newer.stated_at - a.newer.stated_at);
}
