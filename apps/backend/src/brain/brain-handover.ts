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

/** Names one question. A new accept of either fact gives a new key, so an old answer does not count. */
export function ownershipPairKey({ older, newer }: Handover): string {
  return JSON.stringify([older.id, older.confirmed_at, newer.id, newer.confirmed_at]);
}

/**
 * The questions these facts raise, newest first. Each older owner comes once, next to the newest
 * later owner. Pass only facts the reader can see. `kept` holds the pairs a person already kept.
 */
export function openHandovers(claims: BrainClaimRow[], kept = new Set<string>()): Handover[] {
  // Newer evidence from a narrower audience cannot replace older evidence seen by a wider
  // audience. Retain the newest applicable claim for an owner within each audience.
  const newestFirst = [...claims]
    .filter((row) => row.predicate === "owns" && row.status === "current" && row.object_entity_id)
    .sort((a, b) => b.stated_at - a.stated_at || b.id.localeCompare(a.id));
  const byOwner = new Map<string, BrainClaimRow[]>();
  const keyOf = (row: BrainClaimRow) => JSON.stringify([row.object_entity_id, row.entity_id]);
  for (const claim of newestFirst) {
    const key = keyOf(claim);
    const evidence = byOwner.get(key) ?? [];
    if (evidence.some((other) => audienceCovers(claimAudience(other), claimAudience(claim)))) continue;
    evidence.push(claim);
    byOwner.set(key, evidence);
  }
  const owners = [...byOwner.values()].flat().sort((a, b) => b.stated_at - a.stated_at);
  // One question per older owner/object. A narrower answer never ends evidence it cannot cover.
  const asked = new Set<string>();
  return owners
    .flatMap((older) => {
      const key = keyOf(older);
      if (asked.has(key)) return [];
      const newer = owners.find(
        (claim) => canEndOwnership({ older, newer: claim }) && !bothOwnIt({ older, newer: claim }),
      );
      if (!newer || kept.has(ownershipPairKey({ older, newer }))) return [];
      asked.add(key);
      return [{ older, newer }];
    })
    .sort((a, b) => b.newer.stated_at - a.newer.stated_at);
}
