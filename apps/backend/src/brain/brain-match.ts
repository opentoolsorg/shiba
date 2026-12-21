/**
 * Same-entity matching. Exact aliases first, then the normalized name, then partial
 * (first-name) candidates. Two close candidates leave the claim unresolved for a human:
 * nothing merges silently. Human merges and aliases are stored state, so they stick.
 */
import type { BrainEntityKind } from "@shiba/shared";
import { brainNameKey, brainNameTokens } from "./brain-text.js";

export interface MatchEntity {
  id: string;
  kind: BrainEntityKind;
  name: string;
}

export type MatchDecision =
  | { type: "match"; entityId: string }
  | { type: "unresolved"; candidates: MatchEntity[] }
  | { type: "create" };

export interface MatchInputs {
  kind: BrainEntityKind;
  name: string;
  /** Entities an exact alias (email, handle, chat user id, exact name) points to. */
  aliasHits: MatchEntity[];
  /** Entities of the same kind whose normalized name equals the subject's. */
  nameHits: MatchEntity[];
  /** Entities of the same kind that share a name prefix (candidates only). */
  prefixHits: MatchEntity[];
}

function distinct(entities: MatchEntity[]): MatchEntity[] {
  const seen = new Map<string, MatchEntity>();
  for (const entity of entities) if (!seen.has(entity.id)) seen.set(entity.id, entity);
  return [...seen.values()];
}

/** One name's tokens are all contained in the other's: "Ada" vs "Ada Lovelace". */
export function partialNameMatch(a: string, b: string): boolean {
  const left = new Set(brainNameTokens(a));
  const right = new Set(brainNameTokens(b));
  if (!left.size || !right.size) return false;
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  for (const token of small) if (!large.has(token)) return false;
  return true;
}

export function decideMatch(input: MatchInputs): MatchDecision {
  const aliasHits = distinct(input.aliasHits);
  if (aliasHits.length === 1) return { type: "match", entityId: aliasHits[0]!.id };
  if (aliasHits.length > 1) return { type: "unresolved", candidates: aliasHits.slice(0, 5) };
  const key = brainNameKey(input.name);
  const nameHits = distinct(
    input.nameHits.filter(
      (entity) => entity.kind === input.kind && brainNameKey(entity.name) === key,
    ),
  );
  if (nameHits.length === 1) return { type: "match", entityId: nameHits[0]!.id };
  if (nameHits.length > 1) return { type: "unresolved", candidates: nameHits.slice(0, 5) };
  if (input.kind === "person") {
    const partial = distinct(
      input.prefixHits.filter(
        (entity) => entity.kind === "person" && partialNameMatch(entity.name, input.name),
      ),
    );
    if (partial.length) return { type: "unresolved", candidates: partial.slice(0, 5) };
  }
  return { type: "create" };
}

export type SameEntityAnswer =
  | { answer: "same"; entityId: string; name: string }
  | { answer: "different"; a: MatchEntity; b: MatchEntity }
  | { answer: "unknown"; reason: string; candidates: { a: MatchEntity[]; b: MatchEntity[] } };

/** Answer `brain_same_entity` from each name's resolved matches. Never guesses. */
export function decideSameEntity(a: MatchEntity[], b: MatchEntity[]): SameEntityAnswer {
  const left = distinct(a);
  const right = distinct(b);
  if (left.length === 1 && right.length === 1) {
    return left[0]!.id === right[0]!.id
      ? { answer: "same", entityId: left[0]!.id, name: left[0]!.name }
      : { answer: "different", a: left[0]!, b: right[0]! };
  }
  const reason =
    !left.length || !right.length
      ? "At least one name matches no record in the company brain."
      : "At least one name matches more than one record; a person must confirm which.";
  return { answer: "unknown", reason, candidates: { a: left.slice(0, 5), b: right.slice(0, 5) } };
}
