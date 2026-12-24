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

/** Recognize input-specific errors, not outages, rate limits or malformed model responses.
 * Workers AI documents codes 3006 (request too large) and 5004 (invalid data).
 * The binding may expose a code only in the Error message.
 */
function isInputRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const response = error as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown };
  const status = response.status ?? response.statusCode;
  if (status === 413 || status === 422) return true;
  // An explicit retryable/unavailable status takes precedence over a message.
  if (typeof status === "number" && status !== 400) return false;
  if (response.code === 3006 || response.code === "3006" || response.code === 5004 || response.code === "5004")
    return true;
  return typeof response.message === "string" && /^(?:\w+Error:\s*)?\[?(?:3006|5004)\]?(?::|\s)/.test(response.message);
}

/**
 * The vectors of the texts the model takes. An input-rejected batch is
 * halved until the refused text is alone. Permanent refusal requires two input-specific
 * failures, and the model must take a known text after each failure. All other failures throw
 * so the caller leaves the text pending for a later run.
 */
async function embedAccepted(
  env: VectorEnv,
  texts: ContextText[],
  previousInputRejection?: boolean,
): Promise<VectorizeVector[]> {
  try {
    // The prefix is the document form the model expects.
    const values = await embed(env, texts.map(({ text }) => `title: none | text: ${text}`));
    return texts.map(({ id, metadata }, index) => ({ id, metadata, values: values[index]! }));
  } catch (error) {
    const inputRejection = isInputRejection(error);
    if (texts.length > 1) {
      if (!inputRejection) throw error;
      const middle = texts.length >> 1;
      const first = await embedAccepted(env, texts.slice(0, middle));
      return [...first, ...(await embedAccepted(env, texts.slice(middle)))];
    }
    await embed(env, [KNOWN_GOOD_TEXT]);
    if (previousInputRejection === undefined) return embedAccepted(env, texts, inputRejection);
    if (!inputRejection || !previousInputRejection) throw error;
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
