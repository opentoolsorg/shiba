/**
 * Keeps the `CONTEXT_VECTORS` index in step with D1. Ingestion and the accept path embed new text
 * at once. The `context.vectors` scheduled job owns the rest: text from before the index, text whose
 * embedding failed, and vectors of facts that are no longer live. A run does a bounded number.
 */
import { companyBrainEnabled } from "../brain/brain-ingest.js";
import { embedClaims, liveClaimsWithoutVector, pruneBrainVectors } from "../brain/brain-vectors.js";
import type { Env } from "../env.js";
import {
  contextVectorsReady,
  deleteContextVectors,
  storeContextVectors,
} from "../platform/context-vectors.js";

const CHUNKS_PER_BATCH = 100;
const CHUNK_BATCHES_PER_RUN = 3;
const FACTS_PER_RUN = 50;

/**
 * Takes the oldest text first. Each batch is marked before the next one is read, as `stored` or
 * `refused`, so no text can hold up the text behind it. When the model or the index is down, this
 * throws, and the next run takes the rest.
 */
export async function fillContextVectors(env: Env): Promise<{ chunks: number; facts: number }> {
  if (!env.AGENT_AUDIT || !contextVectorsReady(env)) return { chunks: 0, facts: 0 };
  const brain = companyBrainEnabled(env);
  if (brain) await pruneBrainVectors(env);
  const chunks = await fillChunks(env);
  const facts = brain ? await embedClaims(env, await liveClaimsWithoutVector(env, FACTS_PER_RUN)) : 0;
  return { chunks, facts };
}

async function fillChunks(env: Env): Promise<number> {
  let stored = 0;
  for (let batch = 0; batch < CHUNK_BATCHES_PER_RUN; batch += 1) {
    const { results: rows } = await env.AGENT_AUDIT.prepare(
      "SELECT id, workspace_id, text FROM knowledge_chunks WHERE vector_state IS NULL ORDER BY created_at LIMIT ?",
    )
      .bind(CHUNKS_PER_BATCH)
      .all<ChunkText>();
    if (!rows.length) break;
    stored += await embedChunks(env, rows);
  }
  return stored;
}

interface ChunkText {
  id: string;
  workspace_id: string;
  text: string;
}

/** Embeds chunks that are in D1 and marks each one. Gives the number of vectors stored. */
export async function embedChunks(env: Env, rows: ChunkText[]): Promise<number> {
  if (!contextVectorsReady(env)) return 0;
  // D1 owns text, access and source; the vector holds only what a search filters on.
  const refused = await storeContextVectors(
    env,
    rows.map(({ id, workspace_id, text }) => ({
      id,
      text,
      metadata: { workspace: workspace_id, kind: "knowledge" },
    })),
  );
  const ids = rows.map((row) => row.id);
  const marked = await env.AGENT_AUDIT.prepare(
    `UPDATE knowledge_chunks
     SET vector_state=CASE WHEN id IN (SELECT value FROM json_each(?)) THEN 'refused' ELSE 'stored' END
     WHERE id IN (SELECT value FROM json_each(?)) RETURNING id`,
  )
    .bind(JSON.stringify([...refused]), JSON.stringify(ids))
    .all<{ id: string }>();
  // A newer version can replace a chunk while its text is embedded. Its vector must go too.
  const kept = new Set(marked.results.map((row) => row.id));
  await deleteContextVectors(env, ids.filter((id) => !kept.has(id)));
  return [...kept].filter((id) => !refused.has(id)).length;
}
