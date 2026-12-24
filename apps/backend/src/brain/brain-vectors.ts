/**
 * Vectors of brain facts and their marks (`brain_vectors`). A vector is keyed by the hash of the
 * fact's text, so facts with the same text share one. The accept path embeds a new fact at once;
 * the `context.vectors` job (`knowledge/context-vector-fill.ts`) does the rest.
 */
import type { Env } from "../env.js";
import {
  contextVectorsReady,
  deleteContextVectors,
  deleteFromMemoryIndex,
  storeContextVectors,
  type VectorState,
} from "../platform/context-vectors.js";
import { type BrainClaimRow, brainVectorId, claimSearchText } from "./brain-store.js";

const ORPHANS_PER_RUN = 100;

type EmbeddedClaim = Pick<
  BrainClaimRow,
  "workspace_id" | "text_hash" | "subject" | "predicate" | "value"
>;

/** NULL also covers a row from before `CONTEXT_VECTORS`, whose vector is in the old index. */
async function brainVectorState(
  env: Env,
  workspaceId: string,
  textHash: string,
): Promise<VectorState | null> {
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT vector_state FROM brain_vectors WHERE workspace_id=? AND text_hash=?",
  )
    .bind(workspaceId, textHash)
    .first<{ vector_state: VectorState | null }>();
  return row?.vector_state ?? null;
}

async function markBrainVector(
  env: Env,
  workspaceId: string,
  textHash: string,
  state: VectorState,
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO brain_vectors (workspace_id,text_hash,created_at,vector_state) VALUES (?,?,?,?)
     ON CONFLICT(workspace_id,text_hash) DO UPDATE SET vector_state=excluded.vector_state`,
  )
    .bind(workspaceId, textHash, Date.now(), state)
    .run();
}

/** Live claims, one per text, that search cannot find by meaning yet. Only where the brain is on. */
export async function liveClaimsWithoutVector(env: Env, limit: number): Promise<EmbeddedClaim[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT workspace_id, text_hash, subject, predicate, value FROM brain_claims
     WHERE status IN ('current','conflict')
       AND workspace_id IN (SELECT workspace_id FROM brain_workspace_settings WHERE enabled=1)
       AND NOT EXISTS (SELECT 1 FROM brain_vectors v WHERE v.workspace_id=brain_claims.workspace_id AND v.text_hash=brain_claims.text_hash AND v.vector_state IS NOT NULL)
     GROUP BY workspace_id, text_hash LIMIT ?`,
  )
    .bind(limit)
    .all<EmbeddedClaim>();
  return rows.results;
}

/** Embeds the claims' texts and marks each one. Gives the number of vectors stored. */
export async function embedClaims(env: Env, claims: EmbeddedClaim[]): Promise<number> {
  const texts = await Promise.all(
    claims.map(async (claim) => ({
      id: await brainVectorId(claim.workspace_id, claim.text_hash),
      text: claimSearchText(claim.subject, claim.predicate, claim.value),
      metadata: {
        kind: "brain" as const,
        workspace: claim.workspace_id,
        textHash: claim.text_hash,
      },
    })),
  );
  const refused = await storeContextVectors(env, texts);
  for (const { id, metadata } of texts)
    await markBrainVector(
      env,
      metadata.workspace,
      metadata.textHash,
      refused.has(id) ? "refused" : "stored",
    );
  return texts.length - refused.size;
}

/** Embed after the write. A text that already has a mark is reused, not embedded again. */
export async function embedClaimText(env: Env, claim: EmbeddedClaim): Promise<void> {
  if (!contextVectorsReady(env)) return;
  try {
    if (await brainVectorState(env, claim.workspace_id, claim.text_hash)) return;
    await embedClaims(env, [claim]);
  } catch (error) {
    // Keyword search still finds this claim, and the `context.vectors` job embeds it later.
    console.error(
      "brain claim embedding failed",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * Remove vectors no live claim uses. Reads never trust a vector without its D1 row. The remote
 * delete runs first, so a failed delete keeps its marks for the next run. A fact can become live
 * again while this runs. Its mark goes too, so the fill after this embeds it again.
 *
 * A row with no mark has no vector in the context index yet. When its fact becomes live now, its
 * first vector goes there and is marked after this. So for such a row only the old index is cleaned.
 */
export async function pruneBrainVectors(env: Env): Promise<void> {
  const { results: orphans } = await env.AGENT_AUDIT.prepare(
    `SELECT v.workspace_id, v.text_hash, v.vector_state FROM brain_vectors v
     WHERE NOT EXISTS (SELECT 1 FROM brain_claims c WHERE c.workspace_id=v.workspace_id AND c.text_hash=v.text_hash AND c.status IN ('current','conflict'))
     LIMIT ?`,
  )
    .bind(ORPHANS_PER_RUN)
    .all<{ workspace_id: string; text_hash: string; vector_state: VectorState | null }>();
  const ids = (rows: typeof orphans) =>
    Promise.all(rows.map((row) => brainVectorId(row.workspace_id, row.text_hash)));
  await deleteContextVectors(env, await ids(orphans.filter((row) => row.vector_state)));
  await deleteFromMemoryIndex(env, await ids(orphans.filter((row) => !row.vector_state)));
  for (const row of orphans)
    await env.AGENT_AUDIT.prepare("DELETE FROM brain_vectors WHERE workspace_id=? AND text_hash=?")
      .bind(row.workspace_id, row.text_hash)
      .run();
}
