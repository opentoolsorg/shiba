/**
 * The person step. Extraction only proposes (`pending`). A claim becomes live when a person
 * accepts it or states it: freshness rules run then, and the claim is embedded after the write.
 * Embeddings are keyed by the claim text's hash, so an unchanged text reuses its vector.
 */
import { BRAIN_LINK_PREDICATES, type BrainPredicate, type BrainStatedFact } from "@shiba/shared";
import type { Env } from "../env.js";
import { resolveEntity } from "./brain-entities.js";
import {
  decideFreshness,
  type FreshnessClaim,
  isSingleValuePredicate,
  reconcileSingleValue,
} from "./brain-freshness.js";
import {
  type BrainClaimRow,
  type BrainStore,
  brainVectorId,
  claimFingerprint,
  claimSearchText,
  claimTextHash,
} from "./brain-store.js";

const EMBEDDING_MODEL = "@cf/baai/bge-base-en-v1.5" as const;

export class BrainConfirmError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly candidates?: Array<{ entityId: string; name: string }>,
  ) {
    super(message);
  }
}

/** Embed after the write. A text hash that already has a vector is reused, not embedded again. */
export async function embedClaimText(
  env: Env,
  store: BrainStore,
  claim: Pick<BrainClaimRow, "workspace_id" | "text_hash" | "subject" | "predicate" | "value">,
): Promise<void> {
  if (!env.AI || !env.MEMORY_VECTORS) return;
  if (await store.hasVector(claim.workspace_id, claim.text_hash)) return;
  try {
    const result = (await env.AI.run(EMBEDDING_MODEL, {
      text: [claimSearchText(claim.subject, claim.predicate, claim.value)],
    })) as { data?: number[][] };
    const values = result.data?.[0];
    if (!values?.length) return;
    await env.MEMORY_VECTORS.upsert([
      {
        id: await brainVectorId(claim.workspace_id, claim.text_hash),
        values,
        metadata: { kind: "brain", workspace: claim.workspace_id, textHash: claim.text_hash },
      },
    ]);
    await store.addVector(claim.workspace_id, claim.text_hash);
  } catch (error) {
    // Search degrades to keyword-only for this claim; D1 stays the source of truth.
    console.error(
      "brain claim embedding failed",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * Remove vectors no live claim uses. Best effort; reads never trust a vector without its D1 row.
 * A fact can become live again while this runs (someone accepts or states it), so each marker
 * goes only while it is still unused, and a text that is live again after the delete is embedded
 * again.
 */
export async function pruneBrainVectors(env: Env, store: BrainStore): Promise<void> {
  if (!env.MEMORY_VECTORS) return;
  const removed: Array<{ workspace_id: string; text_hash: string }> = [];
  for (const row of await store.orphanVectors())
    if (await store.removeOrphanVector(row.workspace_id, row.text_hash)) removed.push(row);
  if (!removed.length) return;
  await env.MEMORY_VECTORS.deleteByIds(
    await Promise.all(removed.map((row) => brainVectorId(row.workspace_id, row.text_hash))),
  );
  for (const row of removed) {
    const live = await store.liveClaimByTextHash(row.workspace_id, row.text_hash);
    if (!live) continue;
    await store.removeVectors([row]);
    await embedClaimText(env, store, live);
  }
}

/**
 * Recompute one entity's live statuses for one single-value predicate. Every path that changes
 * those claims (accept, dismiss, merge, edit) ends here, so two changes at the same time still
 * end in one current value: the last reconcile sees both writes.
 */
export async function reconcileBrainGroup(
  store: BrainStore,
  workspaceId: string,
  entityId: string,
  predicate: BrainPredicate,
): Promise<void> {
  if (!isSingleValuePredicate(predicate)) return;
  const live = await store.liveClaims(workspaceId, entityId, predicate);
  const changes = reconcileSingleValue(
    live.map((row) => ({
      id: row.id,
      predicate: row.predicate,
      value: row.value,
      statedAt: row.stated_at,
      sourceKind: row.source_kind,
      sourceId: row.source_id,
      status: row.status,
      invalidAt: row.invalid_at,
    })),
  );
  for (const change of changes)
    await store.updateClaimStatus(change.id, change.status, change.invalidAt);
}

/** Accept one pending claim: run freshness against live claims, mark it confirmed, embed it. */
export async function acceptBrainClaim(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  claimId: string,
  actorUserId: string,
): Promise<BrainClaimRow> {
  const claim = await store.claim(workspaceId, claimId);
  if (!claim || claim.status !== "pending")
    throw new BrainConfirmError("Only a pending fact can be accepted.", 409);
  if (!claim.entity_id)
    throw new BrainConfirmError("Pick the record this fact belongs to first.", 409);
  const live = await store.liveClaims(workspaceId, claim.entity_id, claim.predicate);
  const existing: FreshnessClaim[] = live
    .filter((row) => row.id !== claim.id)
    .map((row) => ({
      id: row.id,
      predicate: row.predicate,
      value: row.value,
      statedAt: row.stated_at,
      sourceKind: row.source_kind,
      sourceId: row.source_id,
      status: row.status,
    }));
  const decision = decideFreshness(
    {
      predicate: claim.predicate,
      value: claim.value,
      statedAt: claim.stated_at,
      sourceKind: claim.source_kind,
      sourceId: claim.source_id,
    },
    existing,
  );
  for (const update of decision.updates)
    await store.updateClaimStatus(update.id, update.status, update.invalidAt);
  await store.confirmClaim(workspaceId, claim.id, actorUserId, decision);
  await reconcileBrainGroup(store, workspaceId, claim.entity_id, claim.predicate);
  const confirmed = await store.claim(workspaceId, claim.id);
  if (!confirmed) throw new BrainConfirmError("Fact not found.", 404);
  if (confirmed.status !== "history") await embedClaimText(env, store, confirmed);
  return confirmed;
}

/** Save a fact a person stated. The subject must match one record or be new; an ambiguous name is refused with candidates. */
export async function stateBrainFact(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  actorUserId: string,
  fact: BrainStatedFact,
  now = Date.now(),
): Promise<BrainClaimRow> {
  const subject = await resolveEntity(env, store, workspaceId, fact.subject, fact.subjectKind, []);
  if (!subject.entityId) {
    throw new BrainConfirmError(
      "That name matches more than one record. Use the full name.",
      409,
      subject.candidates.map((candidate) => ({ entityId: candidate.id, name: candidate.name })),
    );
  }
  let objectEntityId: string | null = null;
  if (
    fact.object &&
    fact.objectKind &&
    (BRAIN_LINK_PREDICATES as readonly string[]).includes(fact.predicate)
  ) {
    const object = await resolveEntity(env, store, workspaceId, fact.object, fact.objectKind, []);
    objectEntityId = object.entityId;
  }
  const value =
    fact.object && !fact.value.toLowerCase().includes(fact.object.toLowerCase())
      ? `${fact.value} (${fact.object})`
      : fact.value;
  const text = claimSearchText(fact.subject, fact.predicate, value);
  const id = await store.insertClaim({
    workspaceId,
    entityId: subject.entityId,
    subject: fact.subject,
    predicate: fact.predicate,
    value: value.slice(0, 400),
    objectEntityId,
    sourceKind: "person",
    sourceId: actorUserId,
    sourceVersion: 1,
    sourceScope: fact.scope ?? "workspace",
    sourceCreatedBy: actorUserId,
    statedAt: now,
    invalidAt: null,
    status: "pending",
    supersedes: null,
    fingerprint: await claimFingerprint(workspaceId, fact.subject, fact.predicate, value),
    textHash: await claimTextHash(text),
    confirmedBy: null,
    confirmedAt: null,
  });
  return acceptBrainClaim(env, store, workspaceId, id, actorUserId);
}
