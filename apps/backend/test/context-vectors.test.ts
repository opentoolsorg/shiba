import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stateBrainFact } from "../src/brain/brain-confirm.js";
import { setCompanyBrainEnabled } from "../src/brain/brain-ingest.js";
import { BrainStore, brainVectorId } from "../src/brain/brain-store.js";
import { pruneBrainVectors } from "../src/brain/brain-vectors.js";
import type { Env } from "../src/env.js";
import { fillContextVectors } from "../src/knowledge/context-vector-fill.js";
import {
  CONTEXT_VECTOR_FILTERS,
  searchContextVectors,
  storeContextVectors,
} from "../src/platform/context-vectors.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const ADA = "ada@example.test";
/** What Workers AI answered on 2026-12-24 for a text over the limit, and for half of an emoji. */
const TOO_LONG =
  '8007: {"error":{"message":"This model\'s maximum context length is 8192 tokens.","type":"BadRequestError","param":"input_tokens","code":400}}';
const BAD_JSON = "8006: Invalid data for body - reason must be valid JSON";
const databases: DatabaseSync[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const database of databases.splice(0)) database.close();
});

/** An index that, like Vectorize, answers a filter from the stored metadata. */
function vectorIndex() {
  const rows = new Map<string, { id: string; metadata?: Record<string, unknown> }>();
  return {
    rows,
    upsert: vi.fn(async (items: Array<{ id: string }>) => {
      for (const item of items) rows.set(item.id, item);
    }),
    deleteByIds: vi.fn(async (ids: string[]) => {
      for (const id of ids) rows.delete(id);
    }),
    query: vi.fn(async (_vector: number[], options: { filter: Record<string, unknown> }) => ({
      matches: [...rows.values()].filter((row) =>
        Object.entries(options.filter).every(([key, value]) => row.metadata?.[key] === value),
      ),
    })),
  };
}

function fixture() {
  const { database, sqlite } = customAgentD1();
  databases.push(sqlite);
  const context = vectorIndex();
  const memory = vectorIndex();
  const model = { down: false };
  // Like Workers AI, one text the model does not take fails the whole call.
  const run = vi.fn(async (_model: string, input: { input: string[] }) => {
    if (model.down) throw new Error("model down");
    if (input.input.some((text) => text.includes("REFUSED"))) throw new Error(TOO_LONG);
    if (input.input.some((text) => /\p{Surrogate}/u.test(text))) throw new Error(BAD_JSON);
    return { data: input.input.map(() => ({ embedding: [0.1, 0.2] })) };
  });
  const env = {
    AGENT_AUDIT: database,
    SHIBA_COMPANY_BRAIN: "1",
    AI: { run },
    CONTEXT_VECTORS: context,
    MEMORY_VECTORS: memory,
  } as unknown as Env;
  let chunks = 0;
  /** A chunk from before the context index. The first one added is the oldest. */
  const addChunk = (id: string, workspaceId = "ws_a", text = "Falcon ships in May") => {
    sqlite
      .prepare(
        `INSERT INTO knowledge_chunks (id,workspace_id,scope,source_kind,source_id,ordinal,text,sha256,version,created_at)
         VALUES (?,?,'workspace','file','f1',0,?,'h',1,?)`,
      )
      .run(id, workspaceId, text, chunks++);
    memory.rows.set(id, { id });
  };
  /** Each fact is newer than the one before. In one millisecond, neither would replace the other. */
  const state = (value: string) => {
    vi.setSystemTime(Date.now() + 1);
    return stateBrainFact(env, new BrainStore(database), "ws_a", ADA, {
      subject: "Falcon",
      subjectKind: "project",
      predicate: "status",
      value,
    });
  };
  return { env, sqlite, model, run, context, memory, addChunk, state };
}

describe("context vectors", () => {
  it("has a metadata index in the deploy stack for every search filter", () => {
    const stack = readFileSync(new URL("../../../alchemy.run.ts", import.meta.url), "utf8");
    const indexed = [
      ...stack.matchAll(
        /MetadataIndex\("\w+", \{\s*indexName: contextVectors\.indexName,\s*propertyName: "(\w+)"/g,
      ),
    ].map((match) => match[1]);
    expect(indexed.sort()).toEqual([...CONTEXT_VECTOR_FILTERS].sort());
    // Alchemy creates the parent index first only when the name is a reference, not text.
    expect(stack).toMatch(/const contextVectors = yield\* ContextVectors;/);
    expect(stack).not.toMatch(/MetadataIndex\("\w+", \{\s*indexName: ["'`]/);
  });

  it("gives no matches when the vector half fails or is late", async () => {
    const f = fixture();
    const filter = { workspace: "ws_a", kind: "knowledge" } as const;
    vi.spyOn(console, "error").mockImplementation(() => {});
    f.run.mockRejectedValueOnce(new Error("model down"));
    await expect(searchContextVectors(f.env, "falcon", filter, { topK: 5 })).resolves.toEqual([]);
    f.run.mockImplementationOnce(() => new Promise(() => {}));
    await expect(
      searchContextVectors(f.env, "falcon", filter, { topK: 5, withinMs: 10 }),
    ).resolves.toEqual([]);
  });

  it("moves text without a vector to the context index, once, and out of agent memory", async () => {
    const f = fixture();
    f.addChunk("k1");
    f.addChunk("k2", "ws_b");
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 2, facts: 0 });
    expect(f.memory.rows.size).toBe(0);
    const found = await searchContextVectors(
      f.env,
      "falcon",
      { workspace: "ws_a", kind: "knowledge" },
      { topK: 5 },
    );
    expect(found.map((match) => match.id)).toEqual(["k1"]);
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 0 });
  });

  it("drops the vector of a chunk that a newer version replaced meanwhile", async () => {
    const f = fixture();
    f.addChunk("old");
    f.context.upsert.mockImplementationOnce(async (items) => {
      for (const item of items) f.context.rows.set(item.id, item);
      f.sqlite.prepare("DELETE FROM knowledge_chunks WHERE id='old'").run();
    });
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 0 });
    expect(f.context.rows.size).toBe(0);
  });

  it("embeds a live fact whose first embedding failed, only while the brain is on", async () => {
    const f = fixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await setCompanyBrainEnabled(f.env, "ws_a", true, ADA);
    f.model.down = true;
    const claim = await f.state("On track");
    f.model.down = false;
    expect(f.context.rows.size).toBe(0);
    await setCompanyBrainEnabled(f.env, "ws_a", false, ADA);
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 0 });
    await setCompanyBrainEnabled(f.env, "ws_a", true, ADA);
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 1 });
    expect([...f.context.rows.keys()]).toEqual([await brainVectorId("ws_a", claim.text_hash)]);
  });

  it("stores the other texts when the model refuses one, and never takes that one again", async () => {
    const f = fixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await setCompanyBrainEnabled(f.env, "ws_a", true, ADA);
    f.addChunk("bad", "ws_a", "REFUSED");
    f.addChunk("k1");
    f.addChunk("k2");
    f.model.down = true;
    for (const subject of ["Ada", "REFUSED", "Cy"])
      await stateBrainFact(f.env, new BrainStore(f.env.AGENT_AUDIT), "ws_a", ADA, {
        subject,
        subjectKind: "person",
        predicate: "role",
        value: "Engineer",
      });
    f.model.down = false;
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 2, facts: 2 });
    expect(f.context.rows.size).toBe(4);
    expect(f.context.rows.has("bad")).toBe(false);
    f.run.mockClear();
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 0 });
    expect(f.run).not.toHaveBeenCalled();
  });

  it("stores a text that was cut in the middle of an emoji", async () => {
    const f = fixture();
    const metadata = { workspace: "ws_a", kind: "knowledge" as const };
    const refused = await storeContextVectors(f.env, [{ id: "k1", text: "Falcon \ud83d", metadata }]);
    expect([...refused]).toEqual([]);
    expect(f.context.rows.has("k1")).toBe(true);
  });

  it.each(["rate limit", "timeout", "malformed response", "model fault"])(
    "leaves valid text pending after repeated %s even when a probe succeeds",
    async (failure) => {
      const f = fixture();
      vi.spyOn(console, "error").mockImplementation(() => {});
      f.addChunk("k1");
      const succeed = f.run.getMockImplementation()!;
      f.run.mockImplementation(async (model, input) => {
        if (input.input.some((text) => text.includes("Falcon"))) {
          if (failure === "malformed response") return { data: [] };
          if (failure === "model fault")
            throw new Error('8007: {"error":{"message":"overloaded","type":"InternalServerError","code":500}}');
          if (failure === "rate limit") throw Object.assign(new Error("Capacity exceeded"), { status: 429 });
          throw new Error("3007: Request timeout");
        }
        return succeed(model, input);
      });
      await expect(fillContextVectors(f.env)).rejects.toThrow();
      expect(f.sqlite.prepare("SELECT vector_state FROM knowledge_chunks WHERE id='k1'").get()).toEqual({ vector_state: null });
      expect(f.memory.rows.has("k1")).toBe(true);
      expect(f.context.rows.size).toBe(0);
      f.run.mockImplementation(succeed);
      expect(await fillContextVectors(f.env)).toEqual({ chunks: 1, facts: 0 });
      expect(f.context.rows.has("k1")).toBe(true);
      expect(f.memory.rows.has("k1")).toBe(false);
    },
  );

  it("does not split a transiently failed batch into additional model calls", async () => {
    const f = fixture();
    f.addChunk("k1");
    f.addChunk("k2");
    f.run.mockRejectedValueOnce(Object.assign(new Error("Capacity exceeded"), { status: 429 }));
    await expect(fillContextVectors(f.env)).rejects.toThrow("Capacity exceeded");
    expect(f.run).toHaveBeenCalledTimes(1);
    expect(f.memory.rows.size).toBe(2);
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 2, facts: 0 });
  });

  it("accepts a fact before the vector-state migration without reporting a failed mutation", async () => {
    const f = fixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await setCompanyBrainEnabled(f.env, "ws_a", true, ADA);
    f.sqlite.exec("ALTER TABLE brain_vectors DROP COLUMN vector_state");
    const claim = await f.state("On track");
    expect(f.sqlite.prepare("SELECT status FROM brain_claims WHERE id=?").get(claim.id)).toEqual({ status: "current" });
    expect(f.context.rows.size).toBe(0);
    f.sqlite.exec("ALTER TABLE brain_vectors ADD COLUMN vector_state TEXT");
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 1 });
  });

  it("reaches good text behind 300 refused texts", async () => {
    const f = fixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 300; i += 1) f.addChunk(`bad-${i}`, "ws_a", `REFUSED ${i}`);
    f.addChunk("good");
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 0 });
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 1, facts: 0 });
    expect([...f.context.rows.keys()]).toEqual(["good"]);
  });

  it("stops after a few calls while the model is down, and refuses no text for it", async () => {
    const f = fixture();
    for (let i = 0; i < 250; i += 1) f.addChunk(`k${i}`);
    // The model goes down after the first batch.
    f.context.upsert.mockImplementationOnce(async (items) => {
      for (const item of items) f.context.rows.set(item.id, item);
      f.model.down = true;
    });
    await expect(fillContextVectors(f.env)).rejects.toThrow("model down");
    expect(f.context.rows.size).toBe(100);
    expect(f.run.mock.calls.length).toBeLessThan(12);
    await expect(fillContextVectors(f.env)).rejects.toThrow("model down");
    f.model.down = false;
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 150, facts: 0 });
  });

  it("does not refuse a text for one failed call or for an index that is down", async () => {
    const f = fixture();
    f.addChunk("k1");
    f.context.upsert.mockRejectedValueOnce(new Error("index down"));
    await expect(fillContextVectors(f.env)).rejects.toThrow("index down");
    f.run.mockRejectedValueOnce(new Error("one lost call"));
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 1, facts: 0 });
  });

  it("removes the vector of a fact that is no longer live, again after a failed delete", async () => {
    const f = fixture();
    await setCompanyBrainEnabled(f.env, "ws_a", true, ADA);
    const old = await f.state("On track");
    const now = await f.state("Delayed");
    f.context.deleteByIds.mockRejectedValueOnce(new Error("index down"));
    await expect(fillContextVectors(f.env)).rejects.toThrow("index down");
    expect(f.context.rows.has(await brainVectorId("ws_a", old.text_hash))).toBe(true);
    await fillContextVectors(f.env);
    expect([...f.context.rows.keys()]).toEqual([await brainVectorId("ws_a", now.text_hash)]);
  });

  it("embeds a fact again when it became live while its old vector was deleted", async () => {
    const f = fixture();
    await setCompanyBrainEnabled(f.env, "ws_a", true, ADA);
    const { text_hash: hash } = await f.state("On track");
    await f.state("Delayed");
    f.context.deleteByIds.mockImplementationOnce(async (ids) => {
      // The text still has its mark here, so stating the fact again embeds nothing.
      expect((await f.state("On track")).text_hash).toBe(hash);
      for (const id of ids) f.context.rows.delete(id);
    });
    expect(await fillContextVectors(f.env)).toEqual({ chunks: 0, facts: 1 });
    expect(f.context.rows.has(await brainVectorId("ws_a", hash))).toBe(true);
  });

  it("keeps the new vector of a fact from before the context index that became live during a cleanup", async () => {
    const f = fixture();
    await setCompanyBrainEnabled(f.env, "ws_a", true, ADA);
    const id = await brainVectorId("ws_a", (await f.state("On track")).text_hash);
    await f.state("Delayed");
    // The first text as migration 0121 leaves it: no mark, and its vector is in the old index.
    f.sqlite.exec("UPDATE brain_vectors SET vector_state=NULL");
    f.context.rows.clear();
    f.memory.rows.set(id, { id });
    let accepted: Promise<unknown> | undefined;
    let mark = () => {};
    // The fact is stated again while the cleanup deletes. Its vector is stored, and its mark comes last.
    const race = async () => {
      if (accepted) return;
      const stored = new Promise<void>((resolve) => {
        f.context.upsert.mockImplementationOnce(async (items) => {
          for (const item of items) f.context.rows.set(item.id, item);
          resolve();
          await new Promise<void>((go) => (mark = go));
        });
      });
      accepted = f.state("On track");
      await stored;
    };
    for (const index of [f.context, f.memory])
      index.deleteByIds.mockImplementationOnce(async (ids) => {
        await race();
        for (const item of ids) index.rows.delete(item);
      });
    await pruneBrainVectors(f.env);
    mark();
    await accepted;
    await fillContextVectors(f.env);
    expect(f.context.rows.has(id)).toBe(true);
    expect(f.memory.rows.has(id)).toBe(false);
  });
});
