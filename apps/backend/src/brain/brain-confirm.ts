/**
 * The person step. Extraction only proposes (`pending`). A claim becomes live when a person
 * accepts it or states it: freshness rules run then, and the claim is embedded after the write.
 * Embeddings are keyed by the claim text's hash, so an unchanged text reuses its vector.
 *
 * Every status change of one record's predicate group goes through `settleBrainGroup`: it reads
 * the group, computes all statuses from scratch, and writes them (with the confirmation, if any)
 * in one batch under the group's lock token. A change that raced another reads again.
 */
import {
  BRAIN_AUTO_ACCEPT_ACTOR_PREFIX,
  BRAIN_LINK_PREDICATES,
  type BrainPredicate,
  type BrainStatedFact,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { resolveEntity } from "./brain-entities.js";
import { brainAudience, isSingleValuePredicate, reconcileByAudience } from "./brain-freshness.js";
import {
  type BrainClaimEdit,
  type BrainClaimRow,
  type BrainStore,
  brainVectorId,
  claimFingerprint,
  claimSearchText,
  claimTextHash,
  isAutoAcceptedClaim,
} from "./brain-store.js";

const EMBEDDING_MODEL = "@cf/baai/bge-base-en-v1.5" as const;
/** Tries before a group change gives up because others keep changing the same group. */
const GROUP_ATTEMPTS = 5;

export class BrainConfirmError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly candidates?: Array<{ entityId: string; name: string }>,
  ) {
    super(message);
  }
}

/**
 * Embed after the write. A text hash that already has a vector is reused, not embedded again,
 * unless `force` is set: cleanup forces it, because a marker can exist for a vector it deleted.
 */
export async function embedClaimText(
  env: Env,
  store: BrainStore,
  claim: Pick<BrainClaimRow, "workspace_id" | "text_hash" | "subject" | "predicate" | "value">,
  options: { force?: boolean } = {},
): Promise<void> {
  if (!env.AI || !env.MEMORY_VECTORS) return;
  if (!options.force && (await store.hasVector(claim.workspace_id, claim.text_hash))) return;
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
 * The remote delete runs first, so a failed delete keeps its markers for the next run. Each
 * marker then goes only while no live claim uses its text. A fact can become live again while
 * this runs, and its own embedding can write the marker after the delete, so every text that is
 * live after the delete is embedded again, marker or not.
 */
export async function pruneBrainVectors(env: Env, store: BrainStore): Promise<void> {
  if (!env.MEMORY_VECTORS) return;
  const orphans = await store.orphanVectors();
  if (!orphans.length) return;
  await env.MEMORY_VECTORS.deleteByIds(
    await Promise.all(orphans.map((row) => brainVectorId(row.workspace_id, row.text_hash))),
  );
  for (const row of orphans) {
    await store.removeOrphanVector(row.workspace_id, row.text_hash);
    const live = await store.liveClaimByTextHash(row.workspace_id, row.text_hash);
    if (live) await embedClaimText(env, store, live, { force: true });
  }
}

/** The stored fields of a person's new value for a claim. */
export async function brainClaimEdit(
  workspaceId: string,
  claim: Pick<BrainClaimRow, "subject" | "predicate" | "value">,
  value: string,
  objectEntityId: string | null,
): Promise<BrainClaimEdit> {
  const text = claimSearchText(claim.subject, claim.predicate, value);
  return {
    value,
    previousValue: claim.value,
    objectEntityId,
    fingerprint: await claimFingerprint(workspaceId, claim.subject, claim.predicate, value),
    textHash: await claimTextHash(text),
    text,
  };
}

type GroupClaim = Parameters<typeof reconcileByAudience>[0][number];

function groupClaim(row: BrainClaimRow): GroupClaim {
  return {
    id: row.id,
    predicate: row.predicate,
    value: row.value,
    statedAt: row.stated_at,
    sourceKind: row.source_kind,
    sourceId: row.source_id,
    status: row.status,
    invalidAt: row.invalid_at,
    audience: brainAudience({
      sourceKind: row.source_kind,
      sourceId: row.source_id,
      sourceScope: row.source_scope,
      sourceCreatedBy: row.source_created_by,
    }),
  };
}

/**
 * Recompute one group's statuses and write them in one batch under the group lock. With
 * `confirm`, the claim must still have the status the caller expects (`pending` to accept,
 * `live` to confirm an edited live fact); it is confirmed in the same batch, with the status
 * the recompute gives it. Returns `changed` when that claim changed under us; nothing is
 * written then.
 */
async function settleBrainGroup(
  store: BrainStore,
  workspaceId: string,
  entityId: string,
  predicate: BrainPredicate,
  confirm?: {
    claimId: string;
    actorUserId: string;
    from: "pending" | "live";
    edit?: BrainClaimEdit;
    /** Write nothing and answer `conflict` when the result would put any fact in conflict. */
    unlessConflict?: boolean;
  },
): Promise<"applied" | "changed" | "conflict"> {
  const from = confirm?.from === "pending" ? ["pending"] : ["current", "conflict"];
  // A merge can move the claim to confirm onto another record; its group then follows it.
  let groupId = entityId;
  for (let attempt = 0; attempt < GROUP_ATTEMPTS; attempt += 1) {
    const token = await store.groupToken(workspaceId, groupId, predicate);
    const rows = await store.liveClaims(workspaceId, groupId, predicate);
    // Facts a person accepted (not `auto:`): an automatic accept never moves them to history.
    const byPerson = new Set(
      rows
        .filter(
          (row) => row.confirmed_by && !row.confirmed_by.startsWith(BRAIN_AUTO_ACCEPT_ACTOR_PREFIX),
        )
        .map((row) => row.id),
    );
    const claims = rows.map(groupClaim);
    let incoming: GroupClaim | null = null;
    if (confirm) {
      const row = await store.claim(workspaceId, confirm.claimId);
      if (!row?.entity_id || !from.includes(row.status)) return "changed";
      if (row.entity_id !== groupId) {
        groupId = row.entity_id;
        continue;
      }
      const value = confirm.edit?.value ?? row.value;
      const index = claims.findIndex((claim) => claim.id === row.id);
      if (index >= 0) {
        incoming = { ...claims[index]!, value };
        claims[index] = incoming;
      } else {
        // A pending claim joins the group as if live; the recompute decides its status.
        incoming = { ...groupClaim(row), value, status: "current", invalidAt: null };
        claims.push(incoming);
      }
    }
    const changes = reconcileByAudience(claims);
    const own = incoming ? changes.find((change) => change.id === incoming.id) : undefined;
    const others = changes.filter((change) => change.id !== incoming?.id);
    let confirmStep: Parameters<BrainStore["commitGroup"]>[5] = null;
    if (confirm && incoming) {
      const status = own?.status ?? (incoming.status === "conflict" ? "conflict" : "current");
      if (
        confirm.unlessConflict &&
        (status === "conflict" ||
          others.some(
            (change) =>
              change.status === "conflict" ||
              (change.status === "history" && byPerson.has(change.id)),
          ))
      )
        return "conflict";
      // The newest older value this claim replaces, if it ends up current.
      const replaced = others
        .filter((change) => change.status === "history")
        .map((change) => claims.find((claim) => claim.id === change.id)!)
        .filter((claim) => claim.statedAt <= incoming.statedAt)
        .sort((a, b) => b.statedAt - a.statedAt)[0];
      confirmStep = {
        claimId: confirm.claimId,
        actorUserId: confirm.actorUserId,
        status,
        invalidAt: own ? own.invalidAt : null,
        supersedes: status === "current" ? (replaced?.id ?? null) : null,
        from,
        ...(confirm.edit ? { edit: confirm.edit } : {}),
      };
    }
    const outcome = await store.commitGroup(
      workspaceId,
      groupId,
      predicate,
      token,
      others,
      confirmStep,
    );
    if (outcome === "applied") return outcome;
    if (outcome === "changed") {
      // Read again only when the claim moved to another record; any other change ends here.
      const row = confirm ? await store.claim(workspaceId, confirm.claimId) : null;
      if (!row?.entity_id || row.entity_id === groupId || !from.includes(row.status))
        return "changed";
    }
  }
  throw new BrainConfirmError("Someone else is changing this record. Try again.", 409);
}

/**
 * Recompute one entity's live statuses for one single-value predicate. Every path that changes
 * those claims (accept, dismiss, merge, edit) ends here or in an accept, and each write runs
 * under the group lock, so the last change to commit has read every earlier one.
 */
export async function reconcileBrainGroup(
  store: BrainStore,
  workspaceId: string,
  entityId: string,
  predicate: BrainPredicate,
): Promise<void> {
  if (!isSingleValuePredicate(predicate)) return;
  await settleBrainGroup(store, workspaceId, entityId, predicate);
}

/**
 * Confirm a live fact a person just edited: keep it live, give it the status its group now
 * gives it, and embed the new text. Freshness and the confirmation land in one batch.
 */
export async function confirmEditedBrainClaim(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  claimId: string,
  actorUserId: string,
  edit: BrainClaimEdit,
): Promise<BrainClaimRow> {
  const claim = await store.claim(workspaceId, claimId);
  if (!claim?.entity_id) throw new BrainConfirmError("Fact not found.", 404);
  const outcome = await settleBrainGroup(store, workspaceId, claim.entity_id, claim.predicate, {
    claimId,
    actorUserId,
    from: "live",
    edit,
  });
  if (outcome === "changed")
    throw new BrainConfirmError("This fact changed. Reload and try again.", 409);
  const confirmed = await store.claim(workspaceId, claimId);
  if (!confirmed) throw new BrainConfirmError("Fact not found.", 404);
  await embedClaimText(env, store, confirmed);
  return confirmed;
}

/**
 * Accept one pending claim: freshness against the live claims and the confirmation land in one
 * batch, then the claim is embedded. Nothing changes when the batch cannot apply.
 */
export async function acceptBrainClaim(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  claimId: string,
  actorUserId: string,
  edit?: BrainClaimEdit,
): Promise<BrainClaimRow> {
  const claim = await store.claim(workspaceId, claimId);
  if (!claim || claim.status !== "pending")
    throw new BrainConfirmError("Only a pending fact can be accepted.", 409);
  if (!claim.entity_id)
    throw new BrainConfirmError("Pick the record this fact belongs to first.", 409);
  const outcome = await settleBrainGroup(store, workspaceId, claim.entity_id, claim.predicate, {
    claimId,
    actorUserId,
    from: "pending",
    ...(edit ? { edit } : {}),
  });
  if (outcome === "changed")
    throw new BrainConfirmError("Only a pending fact can be accepted.", 409);
  const confirmed = await store.claim(workspaceId, claim.id);
  if (!confirmed) throw new BrainConfirmError("Fact not found.", 404);
  if (confirmed.status !== "history") await embedClaimText(env, store, confirmed);
  return confirmed;
}

/**
 * Accept a pending claim from a trusted source without review. It takes the normal accept path
 * (freshness, group lock, proposed aliases, embedding), with the actor `auto:<user who trusted
 * the source>`. It writes nothing and answers null when the claim has no record, is no longer
 * pending, or when accepting it would put any fact in conflict or move a fact a person accepted
 * into history: a person settles that.
 */
export async function autoAcceptBrainClaim(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  claimId: string,
  trustedBy: string,
): Promise<BrainClaimRow | null> {
  const claim = await store.claim(workspaceId, claimId);
  // A claim read while its source was personal stays for a person, even if the source is shared now.
  if (!claim?.entity_id || claim.status !== "pending" || claim.source_scope !== "workspace")
    return null;
  const outcome = await settleBrainGroup(store, workspaceId, claim.entity_id, claim.predicate, {
    claimId,
    actorUserId: `${BRAIN_AUTO_ACCEPT_ACTOR_PREFIX}${trustedBy}`,
    from: "pending",
    unlessConflict: true,
  });
  if (outcome !== "applied") return null;
  const confirmed = await store.claim(workspaceId, claimId);
  if (confirmed && confirmed.status !== "history") await embedClaimText(env, store, confirmed);
  return confirmed;
}

/**
 * Put a fact accepted automatically back to review (`pending`). The facts it moved to history
 * (those that stopped being true at its statement time) take part again, and the whole group is
 * recomputed, so the older value is current again. Everything lands in one batch under the
 * group lock. 409 when the fact is not an auto-accepted `current` or `conflict` fact any more.
 */
export async function undoAutoAcceptedBrainClaim(
  store: BrainStore,
  workspaceId: string,
  claimId: string,
): Promise<void> {
  const refused = new BrainConfirmError(
    "Only a fact that was accepted automatically and is still live can be undone.",
    409,
  );
  for (let attempt = 0; attempt < GROUP_ATTEMPTS; attempt += 1) {
    const claim = await store.claim(workspaceId, claimId);
    if (
      !claim?.entity_id ||
      !["current", "conflict"].includes(claim.status) ||
      !isAutoAcceptedClaim(claim)
    )
      throw refused;
    const entityId = claim.entity_id;
    const token = await store.groupToken(workspaceId, entityId, claim.predicate);
    const live = (await store.liveClaims(workspaceId, entityId, claim.predicate))
      .filter((row) => row.id !== claim.id)
      .map(groupClaim);
    const retired = await store.historyClaimsRetiredAt(
      workspaceId,
      entityId,
      claim.predicate,
      claim.stated_at,
    );
    // Retired facts join as if live; the recompute decides what they become.
    const revived = retired.map((row) => ({
      ...groupClaim(row),
      status: "current" as const,
      invalidAt: null,
    }));
    const changes = reconcileByAudience([...live, ...revived]);
    const writes = changes.filter((change) => !revived.some((row) => row.id === change.id));
    for (const row of retired) {
      const change = changes.find((item) => item.id === row.id);
      const status = change?.status ?? "current";
      const invalidAt = change ? change.invalidAt : null;
      if (status !== row.status || invalidAt !== row.invalid_at)
        writes.push({ id: row.id, status, invalidAt });
    }
    const outcome = await store.undoAutoAccept(
      workspaceId,
      entityId,
      claim.predicate,
      token,
      claim.id,
      writes,
    );
    // Otherwise the group or the fact changed (a merge can move it): read again. The read at the
    // top refuses a fact that is no longer an auto-accepted live fact.
    if (outcome === "applied") return;
  }
  throw new BrainConfirmError("Someone else is changing this record. Try again.", 409);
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
