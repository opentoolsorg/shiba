/**
 * Freshness rules for brain claims. Pure: no I/O, so every rule has a plain unit test.
 *
 * - Single-value predicates (role, team, reports_to, status, deadline) keep one current value.
 *   A newer `statedAt` invalidates the older claim (status `history`, `invalidAt` = the newer
 *   claim's `statedAt`). Nothing is deleted.
 * - Two different values from different sources stated less than 24 hours apart become `conflict`
 *   and stay visible until a human picks one.
 * - Multi-value predicates (works_on, owns, customer_of, decision, contact, note) never invalidate.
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
