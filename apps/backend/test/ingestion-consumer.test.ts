import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { enqueueIngestion, runIngestionJob } from "../src/knowledge/knowledge-ingestion.js";
import { insertFileRecord } from "../src/files/files-store.js";


async function runFixture(options?: { deleteByIds?: (ids: string[]) => Promise<void> }) {
  const { database } = customAgentD1();
  const objects = new Map<string, Uint8Array>();
  const env = {
    AGENT_AUDIT: database,
    FILES: {
      async get(key: string) {
        const bytes = objects.get(key);
        return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
      },
      async put(key: string, value: Uint8Array) { objects.set(key, value); return { key }; },
    },
    AI: {
      run: vi.fn(async (_model: string, input: { text?: string[] }) => ({
        data: (input.text ?? []).map((text) => text.split("").map((c) => c.charCodeAt(0) % 7)),
      })),
    },
    MEMORY_VECTORS: {
      upsert: vi.fn(async () => {}),
      query: vi.fn(async () => ({ matches: [] })),
      deleteByIds: vi.fn(options?.deleteByIds ?? (async () => {})),
    },
  } as unknown as Env & { FILES: R2Bucket };
  const bytes = new TextEncoder().encode("One short deterministic passage.");
  await env.FILES.put("files/ws_fixture/workspace/brief.md", bytes);
  const file = await insertFileRecord(env, {
    workspaceId: "ws_fixture", scope: "workspace", name: "brief.md", mime: "text/markdown",
    size: bytes.byteLength, r2Key: "files/ws_fixture/workspace/brief.md", sha256: "d".repeat(64), createdBy: "alice@example.test",
  });
  const message = {
    jobId: "ingest_fixture", sourceKind: "file" as const, sourceId: file.id, workspaceId: file.workspaceId,
    scope: file.scope, sha256: file.sha256, version: file.version, r2Key: "files/ws_fixture/workspace/brief.md", mime: "text/markdown",
  };
  await database.prepare(
    `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).bind(message.jobId, "file", file.id, file.workspaceId, file.sha256, file.version, "pending", Date.now(), Date.now()).run();
  return { database, env, file, message };
}

describe("ingestion consumer", () => {
  it("chunks, indexes FTS and upserts vectors", async () => {
    const { database } = customAgentD1();
    const upsert = vi.fn(async () => {});
    const objects = new Map<string, Uint8Array>();
    const env = {
      AGENT_AUDIT: database,
      FILES: {
        async get(key: string) {
          const bytes = objects.get(key);
          return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
        },
        async put(key: string, value: Uint8Array) { objects.set(key, value); return { key }; },
      },
      AI: {
        run: vi.fn(async (_model: string, input: { text?: string[] }) => ({
          data: (input.text ?? []).map((text) => text.split("").map((c) => c.charCodeAt(0) % 7)),
        })),
      },
      MEMORY_VECTORS: { upsert, query: vi.fn(async () => ({ matches: [] })) },
    } as unknown as Env & { FILES: R2Bucket };
    const bytes = new TextEncoder().encode("Alpha bravo unique phrase PAGE3_MARKER for retrieval.");
    await env.FILES.put("files/ws_fixture/workspace/brief.md", bytes);
    const file = await insertFileRecord(env, {
      workspaceId: "ws_fixture",
      scope: "workspace",
      name: "brief.md",
      mime: "text/markdown",
      size: bytes.byteLength,
      r2Key: "files/ws_fixture/workspace/brief.md",
      sha256: "b".repeat(64),
      createdBy: "alice@example.test",
    });
    await database.prepare(
      `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind("ingest_test", "file", file.id, file.workspaceId, file.sha256, file.version, "pending", Date.now(), Date.now()).run();
    await runIngestionJob(env, {
      jobId: "ingest_test",
      sourceKind: "file",
      sourceId: file.id,
      workspaceId: file.workspaceId,
      scope: file.scope,
      sha256: file.sha256,
      version: file.version,
      r2Key: "files/ws_fixture/workspace/brief.md",
      mime: "text/markdown",
    });
    expect(upsert).toHaveBeenCalled();
    const row = await database.prepare(`SELECT ingestion_state FROM files WHERE id=?`).bind(file.id).first<{ ingestion_state: string }>();
    expect(row?.ingestion_state).toBe("done");
  });

  it("converges duplicate same-version deliveries without duplicate passages", async () => {
    const { database } = customAgentD1();
    const objects = new Map<string, Uint8Array>();
    const env = {
      AGENT_AUDIT: database,
      FILES: {
        async get(key: string) {
          const bytes = objects.get(key);
          return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
        },
        async put(key: string, value: Uint8Array) { objects.set(key, value); return { key }; },
      },
      AI: {
        run: vi.fn(async (_model: string, input: { text?: string[] }) => ({
          data: (input.text ?? []).map((text) => text.split("").map((c) => c.charCodeAt(0) % 7)),
        })),
      },
      MEMORY_VECTORS: { upsert: vi.fn(async () => {}), query: vi.fn(async () => ({ matches: [] })), deleteByIds: vi.fn(async () => {}) },
    } as unknown as Env & { FILES: R2Bucket };
    const bytes = new TextEncoder().encode("One short deterministic passage.");
    await env.FILES.put("files/ws_fixture/workspace/brief.md", bytes);
    const file = await insertFileRecord(env, {
      workspaceId: "ws_fixture", scope: "workspace", name: "brief.md", mime: "text/markdown",
      size: bytes.byteLength, r2Key: "files/ws_fixture/workspace/brief.md", sha256: "d".repeat(64), createdBy: "alice@example.test",
    });
    await database.prepare(
      `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind("ingest_duplicate", "file", file.id, file.workspaceId, file.sha256, file.version, "pending", Date.now(), Date.now()).run();
    const message = {
      jobId: "ingest_duplicate", sourceKind: "file" as const, sourceId: file.id, workspaceId: file.workspaceId,
      scope: file.scope, sha256: file.sha256, version: file.version, r2Key: "files/ws_fixture/workspace/brief.md", mime: "text/markdown",
    };
    await Promise.all([runIngestionJob(env, message), runIngestionJob(env, message)]);
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM knowledge_chunks WHERE source_id=?`).bind(file.id).first()).toMatchObject({ count: 1 });
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM knowledge_fts WHERE source_id=?`).bind(file.id).first()).toMatchObject({ count: 1 });
    expect(await database.prepare(`SELECT ingestion_state FROM files WHERE id=?`).bind(file.id).first()).toMatchObject({ ingestion_state: "done" });
  });

  it("rebuilds legacy keyword rows onto chunk rowids", () => {
    const { sqlite } = customAgentD1({ bare: true });
    sqlite.exec(readFileSync(new URL("../migrations/0050_files_notes.sql", import.meta.url), "utf8"));
    sqlite.prepare(
      `INSERT INTO knowledge_chunks(id,workspace_id,scope,source_kind,source_id,ordinal,text,sha256,version,created_at)
       VALUES('legacy_chunk','ws','personal','file','file_legacy',0,'legacy text','sha',1,1)`,
    ).run();
    sqlite.prepare(
      `INSERT INTO knowledge_fts(rowid,chunk_id,workspace_id,scope,source_kind,source_id,text)
       VALUES(99,'legacy_chunk','ws','personal','file','file_legacy','legacy text')`,
    ).run();
    sqlite.exec(readFileSync(new URL("../migrations/0078_knowledge_fts_rowids.sql", import.meta.url), "utf8"));
    const chunk = sqlite.prepare(`SELECT rowid FROM knowledge_chunks WHERE id='legacy_chunk'`).get() as { rowid: number };
    expect(sqlite.prepare(`SELECT rowid FROM knowledge_fts WHERE chunk_id='legacy_chunk'`).get()).toMatchObject({ rowid: chunk.rowid });
  });

  it("deletes keyword rows through the FTS rowid index", async () => {
    const { database, env, message } = await runFixture();
    const statements: string[] = [];
    const prepare = database.prepare.bind(database);
    database.prepare = ((sql: string) => {
      statements.push(sql);
      return prepare(sql);
    }) as typeof database.prepare;
    await runIngestionJob(env, message);
    const ftsDelete = statements.find((sql) => sql.includes("DELETE FROM knowledge_fts"));
    expect(ftsDelete).toContain("rowid IN");
    expect(ftsDelete).not.toContain("chunk_id IN");
  });

  it("keeps replaceable chunks when stale vector deletion fails", async () => {
    const { database, env, file, message } = await runFixture();
    await runIngestionJob(env, message);
    const deleteByIds = env.MEMORY_VECTORS!.deleteByIds as ReturnType<typeof vi.fn>;
    deleteByIds.mockRejectedValueOnce(new Error("vector delete failed"));
    await database.prepare(`UPDATE files SET version=2, sha256=?, ingestion_state='pending' WHERE id=?`).bind("e".repeat(64), file.id).run();
    await database.prepare(
      `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
       VALUES ('ingest_edit','file',?,?,?,2,'pending',0,0)`,
    ).bind(file.id, file.workspaceId, "e".repeat(64)).run();
    const editMessage = { ...message, jobId: "ingest_edit", sha256: "e".repeat(64), version: 2 };
    await expect(runIngestionJob(env, editMessage)).rejects.toThrow("vector delete failed");
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM knowledge_chunks WHERE source_id=?`).bind(file.id).first()).toMatchObject({ count: 1 });

    await runIngestionJob(env, editMessage);
    const rows = await database.prepare(`SELECT version FROM knowledge_chunks WHERE source_id=?`).bind(file.id).all<{ version: number }>();
    expect(rows.results.map((row) => row.version)).toEqual([2]);
  });

  it("reuses the stored job and dispatches a restart exactly once", async () => {
    const { database } = customAgentD1();
    const send = vi.fn(async () => undefined);
    const env = {
      AGENT_AUDIT: database,
      INGEST_QUEUE: { send },
    } as unknown as Env;
    const input = {
      sourceKind: "note" as const,
      sourceId: "note_1",
      workspaceId: "ws",
      scope: "personal" as const,
      sha256: "a".repeat(64),
      version: 1,
      r2Key: "notes/note_1/v1.md",
      mime: "text/markdown",
    };
    const first = await enqueueIngestion(env, input);
    expect(await enqueueIngestion(env, input)).toBe(first);
    expect(send).toHaveBeenCalledTimes(1);
    await database.prepare(`UPDATE ingestion_jobs SET state='failed' WHERE id=?`).bind(first).run();
    expect(await enqueueIngestion(env, input, { restartExisting: true })).toBe(first);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await database.prepare(`SELECT state FROM ingestion_jobs WHERE id=?`).bind(first).first()).toMatchObject({ state: "pending" });
    expect(await enqueueIngestion(env, input, { restartExisting: true })).toBe(first);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
