import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { enqueueIngestion, runIngestionJob } from "../src/knowledge/knowledge-ingestion.js";
import { insertFileRecord } from "../src/files/files-store.js";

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
        run: vi.fn(async (_model: string, input: { input?: string[] }) => ({
          data: (input.input ?? []).map((text) => ({ embedding: text.split("").map((c) => c.charCodeAt(0) % 7) })),
        })),
      },
      CONTEXT_VECTORS: { upsert, query: vi.fn(async () => ({ matches: [] })) },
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

  it("admits one message per content version and restarts a terminal job with the same id", async () => {
    const { database } = customAgentD1();
    const sent: unknown[] = [];
    const env = {
      AGENT_AUDIT: database,
      INGEST_QUEUE: { send: vi.fn(async (message: unknown) => { sent.push(message); }) },
    } as unknown as Env;
    const file = await insertFileRecord(env, {
      workspaceId: "ws_fixture",
      scope: "workspace",
      name: "brief.md",
      mime: "text/markdown",
      size: 10,
      r2Key: "files/ws_fixture/workspace/brief.md",
      sha256: "c".repeat(64),
      createdBy: "alice@example.test",
    });
    const input = {
      sourceKind: "file" as const,
      sourceId: file.id,
      workspaceId: file.workspaceId,
      scope: file.scope,
      sha256: file.sha256,
      version: file.version,
      r2Key: "files/ws_fixture/workspace/brief.md",
      mime: file.mime,
    };
    const first = await enqueueIngestion(env, input);
    expect(await enqueueIngestion(env, input)).toBe(first);
    expect(sent).toHaveLength(1);

    await database.prepare(`UPDATE ingestion_jobs SET state='done' WHERE id=?`).bind(first).run();
    const [restartA, restartB] = await Promise.all([
      enqueueIngestion(env, input, { restartExisting: true }),
      enqueueIngestion(env, input, { restartExisting: true }),
    ]);
    expect(restartA).toBe(first);
    expect(restartB).toBe(first);
    expect(sent).toHaveLength(2);
    expect(sent.every((message) => (message as { body?: { jobId?: string } }).body?.jobId === first)).toBe(true);
  });
});
