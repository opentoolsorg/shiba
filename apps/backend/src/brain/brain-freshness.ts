/**
 * Freshness rules for brain claims. Pure: no I/O, so every rule has a plain unit test.
 *
 * - Single-value predicates (role, team, reports_to, status, deadline) keep one current value.
 *   A newer `statedAt` invalidates the older claim (status `history`, `invalidAt` = the newer
 *   claim's `statedAt`). Nothing is deleted.
 * - Two different values from different sources stated less than 24 hours apart become `conflict`
 *   and stay visible until a human picks one.
 * - Multi-value predicates (works_on, owns, customer_of, decision, contact, note) never invalidate.
 *   Only a person's answer ends an `owns` fact (`brain-handover.ts`).
 */
import {
  BRAIN_SINGLE_VALUE_PREDICATES,
  type BrainClaimStatus,
  type BrainPredicate,
} from "@shiba/shared";
import { brainNameKey } from "./brain-text.js";

export const BRAIN_CONFLICT_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface FreshnessClaim {
  id: string;
  predicate: BrainPredicate;
  value: string;
  statedAt: number;
  sourceKind: string;
  sourceId: string;
  status: BrainClaimStatus;
}

export interface FreshnessDecision {
  status: Extract<BrainClaimStatus, "current" | "history" | "conflict">;
  invalidAt: number | null;
  supersedes: string | null;
  /** Changes to existing claims of the same entity and predicate. */
  updates: Array<{ id: string; status: "history" | "conflict"; invalidAt: number | null }>;
}

export function isSingleValuePredicate(predicate: BrainPredicate): boolean {
  return (BRAIN_SINGLE_VALUE_PREDICATES as readonly string[]).includes(predicate);
}

function sameValue(a: string, b: string): boolean {
  return brainNameKey(a) === brainNameKey(b);
}

/**
 * Decide the status of `incoming` against the live (`current` or `conflict`) claims that share
 * its entity and predicate. `existing` must not contain claims from the same source version.
 */
export function decideFreshness(
  incoming: Omit<FreshnessClaim, "id" | "status">,
  existing: FreshnessClaim[],
): FreshnessDecision {
  const decision: FreshnessDecision = {
    status: "current",
    invalidAt: null,
    supersedes: null,
    updates: [],
  };
  if (!isSingleValuePredicate(incoming.predicate)) return decision;
  const live = existing.filter(
    (claim) =>
      claim.predicate === incoming.predicate &&
      (claim.status === "current" || claim.status === "conflict"),
  );
  let newestOlder: FreshnessClaim | null = null;
  let newestNewer: FreshnessClaim | null = null;
  for (const claim of live) {
    if (sameValue(claim.value, incoming.value)) continue;
    const sameSource =
      claim.sourceKind === incoming.sourceKind && claim.sourceId === incoming.sourceId;
    const gap = Math.abs(incoming.statedAt - claim.statedAt);
    if (!sameSource && gap < BRAIN_CONFLICT_WINDOW_MS) {
      decision.status = "conflict";
      if (claim.status !== "conflict")
        decision.updates.push({ id: claim.id, status: "conflict", invalidAt: null });
      continue;
    }
    if (claim.statedAt <= incoming.statedAt) {
      decision.updates.push({ id: claim.id, status: "history", invalidAt: incoming.statedAt });
      if (!newestOlder || claim.statedAt > newestOlder.statedAt) newestOlder = claim;
    } else if (!newestNewer || claim.statedAt < newestNewer.statedAt) {
      newestNewer = claim;
    }
  }
  if (newestNewer) {
    // A newer statement already exists: the incoming claim is history from the start,
    // and it must not invalidate anything.
    return { status: "history", invalidAt: newestNewer.statedAt, supersedes: null, updates: [] };
  }
  if (newestOlder && decision.status === "current") decision.supersedes = newestOlder.id;
  return decision;
}

/**
 * Recompute the statuses of one entity's live claims for one single-value predicate from
 * scratch. `decideFreshness` handles one new claim; this handles any order of changes
 * (two acceptances at once, a dismissed conflict, a merge, an edit), so every path ends in
 * the same state for the same claims. Returns only the claims whose status or invalidAt
 * changes. Multi-value predicates are never changed.
 */
export function reconcileSingleValue(
  claims: Array<FreshnessClaim & { invalidAt: number | null }>,
): Array<{ id: string; status: "current" | "history" | "conflict"; invalidAt: number | null }> {
  const live = claims.filter(
    (claim) =>
      isSingleValuePredicate(claim.predicate) &&
      (claim.status === "current" || claim.status === "conflict"),
  );
  if (live.length < 2) {
    return live
      .filter((claim) => claim.status !== "current" || claim.invalidAt !== null)
      .map((claim) => ({ id: claim.id, status: "current" as const, invalidAt: null }));
  }
  const ordered = [...live].sort((a, b) => b.statedAt - a.statedAt || a.id.localeCompare(b.id));
  const newest = ordered[0]!;
  // A source that later states a different value has replaced its own older value, so that
  // older value is out of any dispute, even when another source repeats it.
  const replaced = new Set(
    ordered
      .filter((claim) =>
        ordered.some(
          (other) =>
            other.statedAt > claim.statedAt &&
            other.sourceKind === claim.sourceKind &&
            other.sourceId === claim.sourceId &&
            !sameValue(other.value, claim.value),
        ),
      )
      .map((claim) => claim.id),
  );
  // Values in dispute: the newest value, plus differing values from other sources stated
  // within the conflict window of it.
  const disputed = ordered.filter(
    (claim) =>
      !replaced.has(claim.id) &&
      (sameValue(claim.value, newest.value) ||
        (newest.statedAt - claim.statedAt < BRAIN_CONFLICT_WINDOW_MS &&
          !(claim.sourceKind === newest.sourceKind && claim.sourceId === newest.sourceId))),
  );
  const conflict = disputed.some((claim) => !sameValue(claim.value, newest.value));
  const disputedIds = new Set(disputed.map((claim) => claim.id));
  const changes: Array<{
    id: string;
    status: "current" | "history" | "conflict";
    invalidAt: number | null;
  }> = [];
  for (const claim of ordered) {
    let status: "current" | "history" | "conflict";
    let invalidAt: number | null = null;
    if (disputedIds.has(claim.id)) {
      status = conflict ? "conflict" : "current";
    } else {
      status = "history";
      // It stopped being true when the next newer, different value was stated.
      const newer = ordered.filter(
        (other) => other.statedAt > claim.statedAt && !sameValue(other.value, claim.value),
      );
      invalidAt = newer.length
        ? Math.min(...newer.map((other) => other.statedAt))
        : newest.statedAt;
    }
    if (status !== claim.status || invalidAt !== claim.invalidAt)
      changes.push({ id: claim.id, status, invalidAt });
  }
  return changes;
}

/**
 * Who can read a claim's source. "workspace" is a source every member can read; a room or a
 * personal source is read by fewer people: `room:<id>` or `person:<user id>`.
 */
export function brainAudience(claim: {
  sourceKind: string;
  sourceId: string;
  sourceScope: string;
  sourceCreatedBy: string;
}): string {
  if (claim.sourceKind === "room") return `room:${claim.sourceId}`;
  if (claim.sourceScope === "personal") return `person:${claim.sourceCreatedBy}`;
  return "workspace";
}

/** Every reader of `narrower` can also read `wider`. */
export function audienceCovers(wider: string, narrower: string): boolean {
  return wider === "workspace" || wider === narrower;
}

/**
 * `reconcileSingleValue` for a group whose claims have different readers. Each claim is decided
 * only against the claims every one of its readers can also read, so a fact from a narrower
 * source (a private room, someone's personal note) can never move a fact that more people read
 * into history or conflict. Those readers would lose their answer without being able to see why.
 * A reader who sees facts from several audiences gets one view of them from `reconcileSingleValue`
 * at read time.
 */
export function reconcileByAudience(
  claims: Array<FreshnessClaim & { invalidAt: number | null; audience: string }>,
): Array<{ id: string; status: "current" | "history" | "conflict"; invalidAt: number | null }> {
  const changes: Array<{
    id: string;
    status: "current" | "history" | "conflict";
    invalidAt: number | null;
  }> = [];
  for (const claim of claims) {
    const peers = claims.filter((other) => audienceCovers(other.audience, claim.audience));
    const own = reconcileSingleValue(peers).find((change) => change.id === claim.id);
    if (own) changes.push(own);
  }
  return changes;
}
