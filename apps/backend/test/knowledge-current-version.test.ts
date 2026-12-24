import { describe, expect, it, vi } from "vitest";
import type { IngestQueueMessage } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { insertFileRecord } from "../src/files/files-store.js";
import { fillContextVectors } from "../src/knowledge/context-vector-fill.js";
import { runIngestionJob } from "../src/knowledge/knowledge-ingestion.js";
import { hybridKnowledgeSearch } from "../src/knowledge/knowledge-search.js";
import { createNote, updateNoteMarkdown } from "../src/notes/notes-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const owner = "alice@example.test";
const marker = "PARITYPROBE1794";

type Vector = { id: string; metadata: Record<string, string | number> };

async function fixture(kind: "note" | "file") {
  const { database, sqlite } = customAgentD1();
  const objects = new Map<string, Uint8Array>();
  // Keep deleted vectors queryable to model delayed Vectorize deletion.
  const vectors = new Map<string, Vector>();
  const deleteByIds = vi.fn(async (_ids: string[]) => {});
  const upsert = vi.fn(async (items: Vector[]) => {
    for (const item of items) vectors.set(item.id, item);
  });
  const query = vi.fn(async () => ({ matches: [...vectors.values()] }));
  const ai = vi.fn(async (_model: string, input: { input: string[] }) => ({ data: input.input.map(() => ({ embedding: [1, 2, 3] })) }));
  const env = {
    AGENT_AUDIT: database,
    FILES: {
      async put(key: string, bytes: Uint8Array) { objects.set(key, bytes); },
      async get(key: string) {
        const bytes = objects.get(key);
        return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
      },
    },
    AI: { run: ai },
    CONTEXT_VECTORS: { upsert, query, deleteByIds },
  } as unknown as Env;
  const text = `# qa note\n\n${marker}`;
  objects.set("file-v1", new TextEncoder().encode(text));
  const source = kind === "note"
    ? await createNote(env, { workspaceId: "ws", scope: "personal", title: "qa-note", markdown: text, createdBy: owner })
    : await insertFileRecord(env, {
      workspaceId: "ws", scope: "personal", name: "qa.md", mime: "text/markdown",
      size: text.length, r2Key: "file-v1", sha256: "a".repeat(64), createdBy: owner,
    });
  const message: IngestQueueMessage = {
    jobId: "job-v1", sourceKind: kind, sourceId: source.id, workspaceId: "ws", scope: "personal",
    version: 1, sha256: source.sha256, r2Key: "r2Key" in source ? source.r2Key : "file-v1", mime: "text/markdown",
  };
  const table = kind === "note" ? "notes" : "files";
  async function ingest(input = message) {
    await database.prepare(
      `INSERT OR IGNORE INTO ingestion_jobs
       (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
       VALUES (?,?,?,?,?,?,'pending',0,0)`,
    ).bind(input.jobId, kind, source.id, "ws", input.sha256, input.version).run();
    await runIngestionJob(env, input);
  }
  async function edit() {
    const markdown = `# qa note edited\n${marker}`;
    if (kind === "note") {
      const updated = await updateNoteMarkdown(env, source.id, { markdown, expectedVersion: 1 });
      return { ...message, jobId: "job-v2", version: 2, r2Key: updated.r2Key, sha256: updated.sha256 };
    }
    objects.set("file-v2", new TextEncoder().encode(markdown));
    await database.prepare(`UPDATE files SET version=2, r2_key='file-v2', ingestion_state='pending' WHERE id=?`).bind(source.id).run();
    return { ...message, jobId: "job-v2", version: 2, r2Key: "file-v2", sha256: "b".repeat(64) };
  }
  const chunks = () => database.prepare(`SELECT id, version, text FROM knowledge_chunks ORDER BY ordinal`).all<{ id: string; version: number; text: string }>();
  const search = () => hybridKnowledgeSearch(env, owner, "ws", marker, 10);
  return { env, database, sqlite, message, table, ingest, edit, chunks, search, vectors, query, ai, upsert, deleteByIds };
}

describe.each(["note", "file"] as const)("current %s knowledge", (kind) => {
  it("replaces v1 in FTS and vectors, ignores a late v1 delivery, and supports retries", async () => {
    const f = await fixture(kind);
    try {
      await f.ingest();
      const first = (await f.chunks()).results;
      expect(await f.search()).toHaveLength(1);
      const v2 = await f.edit();
      // Hide obsolete chunks even before the new ingestion finishes.
      expect(await f.search()).toEqual([]);
      await f.ingest(v2);
      expect(f.deleteByIds).toHaveBeenCalledWith(first.map((chunk) => chunk.id));
      expect((await f.chunks()).results.map((chunk) => chunk.version)).toEqual([2]);
      const current = (await f.chunks()).results;
      const calls = f.upsert.mock.calls.length;
      await f.ingest(f.message);
      expect(f.upsert).toHaveBeenCalledTimes(calls);
      expect((await f.chunks()).results).toEqual(current);
      expect(await f.database.prepare(`SELECT ingestion_state FROM ${f.table} WHERE id=?`).bind(f.message.sourceId).first()).toMatchObject({ ingestion_state: "done" });
      // FTS only, then vector only (including stale vector matches).
      f.query.mockResolvedValueOnce({ matches: [] });
      expect(await f.search()).toMatchObject([{ text: `qa note edited\n${marker}` }]);
      await f.database.prepare(`DELETE FROM knowledge_fts`).run();
      expect(await f.search()).toMatchObject([{ text: `qa note edited\n${marker}` }]);
      const deleteCalls = f.deleteByIds.mock.calls.length;
      await f.ingest(v2);
      expect(f.deleteByIds).toHaveBeenCalledTimes(deleteCalls);
      expect(await f.search()).toHaveLength(1);
      expect((await f.database.prepare(`SELECT chunk_id FROM knowledge_fts`).all()).results).toHaveLength(1);
    } finally { f.sqlite.close(); }
  });

  it("retries durable vector cleanup after replacement commits", async () => {
    const f = await fixture(kind);
    try {
      await f.database.prepare(
        `INSERT INTO knowledge_chunks (id, workspace_id, scope, source_kind, source_id, ordinal, text, sha256, version, created_at)
         VALUES ('stale-cleanup','ws','personal',?,?,0,'old','hash',0,0)`,
      ).bind(kind, f.message.sourceId).run();
      f.deleteByIds.mockRejectedValueOnce(new Error("vector delete failed"));
      await expect(f.ingest()).rejects.toThrow("vector delete failed");
      expect((await f.chunks()).results.some((chunk) => chunk.id === "stale-cleanup")).toBe(false);
      expect(await f.database.prepare(`SELECT COUNT(*) AS count FROM knowledge_vector_cleanup`).first()).toMatchObject({ count: 1 });

      await f.ingest();
      expect(f.deleteByIds).toHaveBeenCalledWith(["stale-cleanup"]);
      expect(await f.database.prepare(`SELECT COUNT(*) AS count FROM knowledge_vector_cleanup`).first()).toMatchObject({ count: 0 });
    } finally { f.sqlite.close(); }
  });

  it("does not delete deterministic embeddings a same-version retry re-upserts", async () => {
    const f = await fixture(kind);
    try {
      const database = f.database;
      const originalBatch = database.batch.bind(database) as (statements: D1PreparedStatement[]) => Promise<unknown[]>;
      let batches = 0;
      (database as { batch: unknown }).batch = async (statements: D1PreparedStatement[]) => {
        batches += 1;
        if (batches === 2) throw new Error("terminal write failed");
        return originalBatch(statements);
      };
      await expect(f.ingest()).rejects.toThrow("terminal write failed");
      (database as { batch: unknown }).batch = originalBatch;
      expect((await f.chunks()).results).toHaveLength(1);

      await f.ingest();
      expect(f.deleteByIds).not.toHaveBeenCalled();
      expect((await f.chunks()).results).toHaveLength(1);
      expect(await f.database.prepare(`SELECT COUNT(*) AS count FROM knowledge_vector_cleanup`).first()).toMatchObject({ count: 0 });
    } finally { f.sqlite.close(); }
  });

  it("marks ingestion failed when inherited vector cleanup fails", async () => {
    const f = await fixture(kind);
    try {
      await f.database.prepare(
        `INSERT INTO knowledge_vector_cleanup (chunk_id, source_kind, source_id, created_at)
         VALUES ('inherited-cleanup',?,?,0)`,
      ).bind(kind, f.message.sourceId).run();
      f.deleteByIds.mockRejectedValueOnce(new Error("inherited cleanup failed"));
      await expect(f.ingest()).rejects.toThrow("inherited cleanup failed");
      expect(await f.database.prepare(`SELECT state FROM ingestion_jobs WHERE id=?`).bind(f.message.jobId).first()).toMatchObject({ state: "failed" });
      expect(await f.database.prepare(`SELECT ingestion_state FROM ${f.table} WHERE id=?`).bind(f.message.sourceId).first()).toMatchObject({ ingestion_state: "failed" });

      await f.ingest();
      expect(f.deleteByIds).toHaveBeenCalledWith(["inherited-cleanup"]);
      expect(await f.database.prepare(`SELECT ingestion_state FROM ${f.table} WHERE id=?`).bind(f.message.sourceId).first()).toMatchObject({ ingestion_state: "done" });
    } finally { f.sqlite.close(); }
  });

  it.each(["archive", "delete"])("excludes sources after %s in both search paths", async (action) => {
    const f = await fixture(kind);
    try {
      await f.ingest();
      if (action === "archive") {
        await f.database.prepare(`UPDATE ${f.table} SET archived_at=1 WHERE id=?`).bind(f.message.sourceId).run();
      } else {
        await f.database.prepare(`DELETE FROM ${f.table} WHERE id=?`).bind(f.message.sourceId).run();
      }
      expect(await f.search()).toEqual([]);
      f.ai.mockClear();
      await f.ingest();
      expect(f.ai).not.toHaveBeenCalled();
    } finally { f.sqlite.close(); }
  });

  it("hides a version superseded while its embeddings are running, and cleans its vectors", async () => {
    const f = await fixture(kind);
    try {
      let v2 = f.message;
      f.ai.mockImplementationOnce(async () => {
        v2 = await f.edit();
        return { data: [{ embedding: [1, 2, 3] }] };
      });
      await f.ingest();
      const old = (await f.chunks()).results.map((chunk) => chunk.id);
      expect(old).toHaveLength(1);
      expect(await f.search()).toEqual([]);
      expect(await f.database.prepare(`SELECT ingestion_state FROM ${f.table} WHERE id=?`).bind(f.message.sourceId).first()).toMatchObject({ ingestion_state: "pending" });
      await f.ingest(v2);
      expect(f.deleteByIds).toHaveBeenCalledWith(old);
      expect(await f.search()).toMatchObject([{ text: `qa note edited\n${marker}` }]);
    } finally { f.sqlite.close(); }
  });

  it("deletes vectors that arrive after a newer version replaced their chunks", async () => {
    const f = await fixture(kind);
    try {
      f.ai.mockImplementationOnce(async () => {
        await f.ingest(await f.edit());
        return { data: [{ embedding: [1, 2, 3] }] };
      });
      await f.ingest();
      const late = f.upsert.mock.calls.at(-1)![0].map((vector) => vector.id);
      expect(f.deleteByIds).toHaveBeenLastCalledWith(late);
      expect(f.deleteByIds.mock.invocationCallOrder.at(-1)).toBeGreaterThan(f.upsert.mock.invocationCallOrder.at(-1)!);
      expect((await f.chunks()).results.map((chunk) => chunk.version)).toEqual([2]);
      expect(await f.search()).toMatchObject([{ text: `qa note edited\n${marker}` }]);
    } finally { f.sqlite.close(); }
  });

  it.each(["embedding call", "vector write"])("finishes when the %s fails, and the vector job adds the vectors", async (failure) => {
    const f = await fixture(kind);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      if (failure === "vector write") f.upsert.mockRejectedValueOnce(new Error("index down"));
      else f.ai.mockRejectedValueOnce(new Error("model down")).mockRejectedValueOnce(new Error("model down"));
      await f.ingest();
      expect(await f.database.prepare(`SELECT ingestion_state FROM ${f.table} WHERE id=?`).bind(f.message.sourceId).first()).toMatchObject({ ingestion_state: "done" });
      expect(f.vectors.size).toBe(0);
      expect(await f.search()).toMatchObject([{ matchedBy: ["keyword"] }]);
      expect(await fillContextVectors(f.env)).toEqual({ chunks: 1, facts: 0 });
      expect(await f.search()).toMatchObject([{ matchedBy: ["vector", "keyword"] }]);
    } finally { logged.mockRestore(); f.sqlite.close(); }
  });

  it("deletes the vector that a replaced version still has in the agent memory index", async () => {
    const f = await fixture(kind);
    try {
      await f.ingest();
      // As before the context index: the chunk's vector, with a part of its text, is in agent memory.
      const memory = new Set((await f.chunks()).results.map((chunk) => chunk.id));
      f.env.MEMORY_VECTORS = { deleteByIds: async (ids: string[]) => { for (const id of ids) memory.delete(id); } } as unknown as VectorizeIndex;
      await f.ingest(await f.edit());
      expect(memory.size).toBe(0);
    } finally { f.sqlite.close(); }
  });

  it("continues acknowledged indexing when a restore wins the archive checkpoint race", async () => {
    const f = await fixture(kind);
    try {
      const read = f.env.FILES!.get.bind(f.env.FILES);
      vi.spyOn(f.env.FILES!, "get").mockImplementationOnce(async (key: string) => {
        await f.database.prepare(`UPDATE ${f.table} SET archived_at=1 WHERE id=?`).bind(f.message.sourceId).run();
        return read(key);
      });
      const database = f.database as D1Database & { prepare: (sql: string) => D1PreparedStatement };
      const originalPrepare = database.prepare.bind(database);
      let restoreBeforeObsoleteWrite = true;
      database.prepare = (sql: string) => {
        const statement = originalPrepare(sql);
        if (!restoreBeforeObsoleteWrite || !sql.includes("NOT EXISTS")) return statement;
        restoreBeforeObsoleteWrite = false;
        const wrap = (bound: D1PreparedStatement): D1PreparedStatement => ({
          ...bound,
          bind: (...values: unknown[]) => wrap(bound.bind(...values)),
          run: async () => {
            await originalPrepare(`UPDATE ${f.table} SET archived_at=NULL WHERE id=?`).bind(f.message.sourceId).run();
            return bound.run();
          },
        }) as D1PreparedStatement;
        return wrap(statement);
      };
      await f.ingest();
      expect((await f.chunks()).results.map((chunk) => chunk.version)).toEqual([1]);
      expect(await f.database.prepare(`SELECT ingestion_state FROM ${f.table} WHERE id=?`).bind(f.message.sourceId).first()).toMatchObject({ ingestion_state: "done" });
    } finally { f.sqlite.close(); }
  });

  it("never lets an older commit erase newer chunks inserted after its freshness check", async () => {
    const f = await fixture(kind);
    try {
      const database = f.database;
      const originalBatch = database.batch.bind(database) as (statements: D1PreparedStatement[]) => Promise<unknown[]>;
      let interceptCommit = true;
      (database as { batch: unknown }).batch = async (statements: D1PreparedStatement[]) => {
        if (!interceptCommit) return originalBatch(statements);
        interceptCommit = false;
        // The v1 job reaches its commit after passing the freshness check. A v2
        // edit and ingestion complete before the old commit is allowed through.
        const v2 = await f.edit();
        await f.ingest(v2);
        return originalBatch(statements);
      };
      await f.ingest();
      expect((await f.chunks()).results.map((chunk) => chunk.version)).toEqual([2]);
      expect(await f.search()).toMatchObject([{ text: `qa note edited\n${marker}` }]);
    } finally { f.sqlite.close(); }
  });
  it("keeps stale rows recoverable when archive blocks the replacement commit", async () => {
    const f = await fixture(kind);
    try {
      await f.database.prepare(
        `INSERT INTO knowledge_chunks (id, workspace_id, scope, source_kind, source_id, ordinal, text, sha256, version, created_at)
         VALUES ('stale-recoverable','ws','personal',?,?,0,'old','hash',0,0)`,
      ).bind(kind, f.message.sourceId).run();
      const database = f.database;
      const originalBatch = database.batch.bind(database) as (statements: D1PreparedStatement[]) => Promise<unknown[]>;
      let interceptCommit = true;
      (database as { batch: unknown }).batch = async (statements: D1PreparedStatement[]) => {
        if (!interceptCommit) return originalBatch(statements);
        interceptCommit = false;
        await database.prepare(`UPDATE ${f.table} SET archived_at=1 WHERE id=?`).bind(f.message.sourceId).run();
        return originalBatch(statements);
      };
      await f.ingest();
      expect((await f.chunks()).results.map((chunk) => chunk.id)).toEqual(["stale-recoverable"]);
      expect(f.deleteByIds).not.toHaveBeenCalled();

      await database.prepare(`UPDATE ${f.table} SET archived_at=NULL WHERE id=?`).bind(f.message.sourceId).run();
      await f.ingest();
      expect(f.deleteByIds).toHaveBeenCalledWith(["stale-recoverable"]);
      expect((await f.chunks()).results.every((chunk) => chunk.id !== "stale-recoverable")).toBe(true);
    } finally { f.sqlite.close(); }
  });
});

it("deletes vectors in batches of at most 100 and permits an absent vector binding", async () => {
  const f = await fixture("note");
  try {
    for (let i = 0; i < 205; i++) {
      await f.database.prepare(
        `INSERT INTO knowledge_chunks (id, workspace_id, scope, source_kind, source_id, ordinal, text, sha256, version, created_at)
         VALUES (?,'ws','personal','note',?,?,'old','hash',0,0)`,
      ).bind(`old-${i}`, f.message.sourceId, i).run();
    }
    await f.ingest();
    expect(f.deleteByIds.mock.calls.map(([ids]) => ids.length)).toEqual([100, 100, 5]);
    expect(new Set(f.deleteByIds.mock.calls.flatMap(([ids]) => ids)).size).toBe(205);
    delete (f.env as Partial<Env>).CONTEXT_VECTORS;
    await f.ingest();
    expect((await f.chunks()).results).toHaveLength(1);
  } finally { f.sqlite.close(); }
});

it("repairs a migrated FTS rowid collision instead of wedging indexing", async () => {
  const f = await fixture("file");
  try {
    await f.database.prepare(
      `INSERT INTO knowledge_fts (rowid, chunk_id, workspace_id, scope, source_kind, source_id, text)
       VALUES (1,'migration-race-row','ws','personal','file',?,'stale migration text')`,
    ).bind(f.message.sourceId).run();
    await f.ingest();
    const rows = await f.database.prepare(`SELECT chunk_id, text FROM knowledge_fts`).all<{ chunk_id: string; text: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]?.chunk_id).not.toBe("migration-race-row");
    expect(rows.results[0]?.text).toContain(marker);
  } finally { f.sqlite.close(); }
});
