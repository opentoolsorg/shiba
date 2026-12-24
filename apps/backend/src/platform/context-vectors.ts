/**
 * Vectors of files, notes and company brain facts, in their own Vectorize index.
 *
 * Agent memory keeps `MEMORY_VECTORS` and its own model: its recall thresholds are tuned to that
 * model, and its search over all employees has no filter, so other vectors would crowd it out.
 */
import type { Env } from "../env.js";

/** 768 numbers per text, over 100 languages, 8,192 tokens of input. */
const MODEL = "@cf/google/embeddinggemma-2";
const EMBED_BATCH = 100;
const DELETE_BATCH = 100;
/** The model takes this text, so when it fails too, the model is down. */
const KNOWN_GOOD_TEXT = "hello";

/**
 * The metadata a search filters on. A Vectorize filter works only on a property that has a
 * metadata index, so `alchemy.run.ts` and the setup guides create one for each name here.
 */
export const CONTEXT_VECTOR_FILTERS = ["workspace", "kind"] as const;

type VectorEnv = Pick<Env, "AI" | "CONTEXT_VECTORS"> & Partial<Pick<Env, "MEMORY_VECTORS">>;
type ContextVectorKind = "knowledge" | "brain";

/** The mark of a text the vector work is done with. A text with no mark (NULL) still needs a vector. */
export type VectorState = "stored" | "refused";

interface ContextText {
  id: string;
  text: string;
  metadata: { workspace: string; kind: ContextVectorKind; textHash?: string };
}

/** Without Workers AI or the index, search uses keywords only. */
export function contextVectorsReady(env: Partial<VectorEnv>): boolean {
  return Boolean(env.AI && env.CONTEXT_VECTORS);
}

async function embed(env: VectorEnv, input: string[]): Promise<number[][]> {
  const result = (await env.AI.run(
    MODEL as Parameters<Ai["run"]>[0],
    { input } as never,
  )) as unknown as { data?: Array<{ embedding?: number[] }> };
  const vectors = (result.data ?? []).map((item) => item.embedding ?? []);
  if (vectors.length !== input.length || vectors.some((values) => !values.length))
    throw new Error("The embedding model did not return a vector for every text.");
  return vectors;
}

/**
 * The vectors of the texts the model takes. One refused text fails its whole call, so a failed
 * batch is halved until that text is alone. A text is refused when it fails alone twice, and the
 * model takes a known text after each failure. When the known text fails, the model is down: this
 * throws, and no text counts as refused.
 */
async function embedAccepted(
  env: VectorEnv,
  texts: ContextText[],
  tryAgain = true,
): Promise<VectorizeVector[]> {
  try {
    // The prefix is the document form the model expects.
    const values = await embed(env, texts.map(({ text }) => `title: none | text: ${text}`));
    return texts.map(({ id, metadata }, index) => ({ id, metadata, values: values[index]! }));
  } catch (error) {
    if (texts.length > 1) {
      const middle = texts.length >> 1;
      const first = await embedAccepted(env, texts.slice(0, middle));
      return [...first, ...(await embedAccepted(env, texts.slice(middle)))];
    }
    await embed(env, [KNOWN_GOOD_TEXT]);
    if (tryAgain) return embedAccepted(env, texts, false);
    console.error(
      `the embedding model refused ${texts[0]?.id}`,
      error instanceof Error ? error.message : String(error),
    );
    return [];
  }
}

/**
 * Embeds each text and writes its vector. Gives the ids of the texts the model refuses, which get
 * no vector. Throws when the model or an index is down; then the caller marks nothing.
 */
export async function storeContextVectors(
  env: VectorEnv,
  texts: ContextText[],
): Promise<Set<string>> {
  const refused = new Set(texts.map(({ id }) => id));
  for (let offset = 0; offset < texts.length; offset += EMBED_BATCH) {
    const vectors = await embedAccepted(env, texts.slice(offset, offset + EMBED_BATCH));
    if (vectors.length) await env.CONTEXT_VECTORS.upsert(vectors);
    for (const { id } of vectors) refused.delete(id);
  }
  await deleteFromMemoryIndex(env, texts.map(({ id }) => id));
  return refused;
}

export async function deleteContextVectors(env: VectorEnv, ids: string[]): Promise<void> {
  await deleteVectors(env.CONTEXT_VECTORS, ids);
  await deleteFromMemoryIndex(env, ids);
}

/**
 * Before `CONTEXT_VECTORS` (migration 0121) these ids were in the agent memory index, some with a
 * part of their text. Deleting an absent id is safe.
 */
async function deleteFromMemoryIndex(env: VectorEnv, ids: string[]): Promise<void> {
  if (env.MEMORY_VECTORS) await deleteVectors(env.MEMORY_VECTORS, ids);
}

async function deleteVectors(index: VectorizeIndex, ids: string[]): Promise<void> {
  for (let offset = 0; offset < ids.length; offset += DELETE_BATCH)
    await index.deleteByIds(ids.slice(offset, offset + DELETE_BATCH));
}

/**
 * The nearest vectors of one workspace and kind. A failure, or an answer later than `withinMs`,
 * gives no matches, because the keyword half of each search still works.
 */
export async function searchContextVectors(
  env: VectorEnv,
  query: string,
  filter: { workspace: string; kind: ContextVectorKind },
  options: { topK: number; withinMs?: number },
): Promise<VectorizeMatches["matches"]> {
  if (!contextVectorsReady(env)) return [];
  const search = async () => {
    const [vector] = await embed(env, [`task: search result | query: ${query}`]);
    const found = await env.CONTEXT_VECTORS.query(vector!, {
      topK: options.topK,
      returnMetadata: true,
      filter,
    });
    return found.matches ?? [];
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<VectorizeMatches["matches"]>((resolve) => {
    if (options.withinMs !== undefined) timer = setTimeout(() => resolve([]), options.withinMs);
  });
  try {
    return await Promise.race([
      search().catch((error: unknown) => {
        console.error(
          `${filter.kind} vector search failed`,
          error instanceof Error ? error.message : String(error),
        );
        return [];
      }),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
