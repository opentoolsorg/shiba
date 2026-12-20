import type { IngestQueueMessage, KnowledgeScope } from "@shiba/shared";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { scheduleBrainExtraction } from "../brain/brain-ingest.js";
import type { Env } from "../env.js";
import { randomHex } from "../mailbox-store.js";
import { enqueue } from "../platform/queues.js";
import { publishWorkspaceEvent } from "../platform/workspace-events-do.js";
import { chunkText } from "./knowledge-chunk.js";

const EMBEDDING_MODEL = "@cf/baai/bge-base-en-v1.5" as const;
const TO_MARKDOWN = "@cf/meta/to-markdown" as const;

export function filesBucket(env: Env): R2Bucket {
  if (env.FILES) return env.FILES;
  if (env.ARTIFACTS) return env.ARTIFACTS;
  throw new Error("FILES binding is not configured.");
}


type MarkdownNode = {
  type: string;
  value?: string;
  alt?: string;
  children?: MarkdownNode[];
};

function decodedLegacyPayload(value: string): string | null {
  const encoded = /^<(?:span|code) data-shiba-text="([^"]*)">$/.exec(value);
  if (!encoded) return null;
  try {
    return decodeURIComponent(encoded[1] ?? "");
  } catch {
    return " ";
  }
}

function generatedHtmlText(value: string): string {
  const legacy = decodedLegacyPayload(value);
  if (legacy !== null) return legacy;
  if (/^<br\s*\/?>$/.test(value)) return "\n";
  const aligned = /^<(p|h[1-6]) style="text-align: [^"]+">([\s\S]*)<\/\1>$/.exec(value);
  return aligned ? markdownSearchText(aligned[2] ?? "") : "";
}

function markdownNodeText(node: MarkdownNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (node.type === "code") return `${node.value ?? ""}\n`;
  if (node.type === "break") return "\n";
  if (node.type === "image" || node.type === "imageReference") return node.alt ?? "";
  if (node.type === "html") return generatedHtmlText(node.value ?? "");
  const children = (node.children ?? []).map((child) => markdownNodeText(child)).join("");
  if (
    node.type === "root" ||
    node.type === "paragraph" ||
    node.type === "heading" ||
    node.type === "blockquote" ||
    node.type === "list" ||
    node.type === "listItem" ||
    node.type === "table" ||
    node.type === "tableRow" ||
    node.type === "tableCell"
  )
    return `${children}\n`;
  return children;
}

function markdownSearchText(text: string): string {
  return markdownNodeText(
    fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as MarkdownNode,
  );
}

export async function extractText(bytes: Uint8Array, mime: string, env: Env): Promise<string> {
  const lower = mime.toLowerCase();
  if (lower.startsWith("image/")) return "";
  if (lower.startsWith("text/") || lower === "application/json") {
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return lower === "text/markdown" ? markdownSearchText(decoded) : decoded;
  }
  if (lower === "application/pdf" || lower.includes("word") || lower.includes("html")) {
    const result = await env.AI.run(TO_MARKDOWN, { blob: [...bytes], contentType: mime }) as { data?: string };
    if (typeof result.data === "string" && result.data.trim()) return result.data;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

async function embedMany(env: Env, texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  const result = await env.AI.run(EMBEDDING_MODEL, { text: texts }) as { data?: number[][] };
  return result.data ?? [];
}

async function flushVectorCleanup(env: Env, sourceKind: IngestQueueMessage["sourceKind"], sourceId: string): Promise<void> {
  if (!env.MEMORY_VECTORS) return;
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT chunk_id FROM knowledge_vector_cleanup WHERE source_kind=? AND source_id=? ORDER BY created_at, chunk_id`,
  )
    .bind(sourceKind, sourceId)
    .all<{ chunk_id: string }>();
  const ids = rows.results.map((row) => row.chunk_id);
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    await env.MEMORY_VECTORS.deleteByIds(batch);
    await env.AGENT_AUDIT.prepare(
      `DELETE FROM knowledge_vector_cleanup WHERE chunk_id IN (SELECT value FROM json_each(?))`,
    )
      .bind(JSON.stringify(batch))
      .run();
  }
}

export async function runIngestionJob(env: Env, message: IngestQueueMessage): Promise<void> {
  const now = Date.now();
  const sourceTable = message.sourceKind === "file" ? "files" : "notes";
  const currentSource = () =>
    env.AGENT_AUDIT.prepare(
      `SELECT version, created_by FROM ${sourceTable} WHERE id=? AND archived_at IS NULL`,
    )
      .bind(message.sourceId)
      .first<{ version: number; created_by: string }>();
  const currentSourceGuard = `EXISTS(SELECT 1 FROM ${sourceTable} WHERE id=? AND version=? AND archived_at IS NULL)`;
  /**
   * Archival is transient. Serialize the obsolete decision against a restore:
   * if the source became current again first, continue this same-version job;
   * otherwise the job is terminal and restore can restart it exactly once.
   */
  const finishObsoleteJob = async () => {
    const finished = await env.AGENT_AUDIT.prepare(
      `UPDATE ingestion_jobs SET state='done', error=NULL, updated_at=?
       WHERE id=? AND NOT ${currentSourceGuard}`,
    )
      .bind(now, message.jobId, message.sourceId, message.version)
      .run();
    if ((finished.meta.changes ?? 0) === 1) return null;
    const restored = await currentSource();
    return restored?.version === message.version ? restored : null;
  };
  const markFailed = async (error: unknown) => {
    const messageText = error instanceof Error ? error.message : "Ingestion failed.";
    await env.AGENT_AUDIT.prepare(
      `UPDATE ingestion_jobs SET state='failed', error=?, updated_at=? WHERE id=?`,
    )
      .bind(messageText.slice(0, 500), now, message.jobId)
      .run();
    await env.AGENT_AUDIT.prepare(
      `UPDATE ${sourceTable}
       SET ingestion_state='failed', ingestion_error=?, updated_at=? WHERE id=? AND version=? AND archived_at IS NULL`,
    )
      .bind(messageText.slice(0, 500), now, message.sourceId, message.version)
      .run();
  };
  try {
    await flushVectorCleanup(env, message.sourceKind, message.sourceId);
  } catch (error) {
    await markFailed(error);
    throw error;
  }
  let source = await currentSource();
  if (!source || source.version !== message.version) {
    source = await finishObsoleteJob();
    if (!source) return;
  }
  await env.AGENT_AUDIT.prepare(
    `UPDATE ingestion_jobs SET state='processing', updated_at=? WHERE id=? AND state IN ('pending','failed')`,
  )
    .bind(now, message.jobId)
    .run();
  await env.AGENT_AUDIT.prepare(
    `UPDATE ${sourceTable}
     SET ingestion_state='processing', ingestion_error=NULL, updated_at=? WHERE id=? AND version=? AND archived_at IS NULL`,
  )
    .bind(now, message.sourceId, message.version)
    .run();
  try {
    const object = await filesBucket(env).get(message.r2Key);
    if (!object) throw new Error("Object missing from file storage.");
    const bytes = new Uint8Array(await object.arrayBuffer());
    const text = await extractText(bytes, message.mime, env);
    const chunks = chunkText(text);
    const embeddings = await embedMany(env, chunks);
    // Extraction and embedding can outlast an edit or archive; check again before replacing chunks.
    let latest = await currentSource();
    if (!latest || latest.version !== message.version) {
      latest = await finishObsoleteJob();
      if (!latest) return;
    }
    const createdBy = latest.created_by;
    // Only replace versions this job is allowed to fence. An older job can never
    // delete newer chunks, while a current retry still replaces its own version.
    const stale = await env.AGENT_AUDIT.prepare(
      `SELECT id FROM knowledge_chunks WHERE source_kind=? AND source_id=? AND version<=?`,
    )
      .bind(message.sourceKind, message.sourceId, message.version)
      .all<{ id: string }>();
    const staleIds = stale.results.map((row) => row.id);
    const chunkIdPrefix = `kchunk_${message.sourceKind}_${message.sourceId}_${message.version}_`;
    const replacementIdList = chunks.map((_, ordinal) => `${chunkIdPrefix}${ordinal}`);
    const replacementIds = new Set(replacementIdList);
    const cleanupIds = staleIds.filter((id) => !replacementIds.has(id));
    // Rows written across the rowid migration can be misaligned, so removal
    // covers both indexed rowids and the deterministic chunk ids being replaced.
    const writes = [];
    if (cleanupIds.length) {
      // Persist cleanup intent in the same atomic replacement. If the external
      // vector delete later fails, a retry can still recover these ids after
      // their chunk rows have been replaced. Ids this run reinserts are not
      // cleanup candidates: deleting them could erase live embeddings.
      writes.push(
        env.AGENT_AUDIT.prepare(
          `INSERT OR IGNORE INTO knowledge_vector_cleanup (chunk_id, source_kind, source_id, created_at)
           SELECT value, ?, ?, ? FROM json_each(?)`,
        ).bind(message.sourceKind, message.sourceId, now, JSON.stringify(cleanupIds)),
      );
    }
    if (replacementIdList.length) {
      writes.push(
        env.AGENT_AUDIT.prepare(
          `DELETE FROM knowledge_fts WHERE chunk_id IN (SELECT value FROM json_each(?)) AND ${currentSourceGuard}`,
        ).bind(JSON.stringify(replacementIdList), message.sourceId, message.version),
      );
    }
    writes.push(
      env.AGENT_AUDIT.prepare(
        `DELETE FROM knowledge_fts WHERE (
           rowid IN (SELECT rowid FROM knowledge_chunks WHERE source_kind=? AND source_id=? AND version<=?)
           OR chunk_id IN (SELECT id FROM knowledge_chunks WHERE source_kind=? AND source_id=? AND version<=?)
         ) AND ${currentSourceGuard}`,
      ).bind(message.sourceKind, message.sourceId, message.version, message.sourceKind, message.sourceId, message.version, message.sourceId, message.version),
      env.AGENT_AUDIT.prepare(
        `DELETE FROM knowledge_chunks WHERE source_kind=? AND source_id=? AND version<=? AND ${currentSourceGuard}`,
      ).bind(message.sourceKind, message.sourceId, message.version, message.sourceId, message.version),
    );
    const vectors: Array<{
      id: string;
      values: number[];
      metadata: Record<string, string | number>;
    }> = [];
    const chunkValues = JSON.stringify(chunks);
    if (chunks.length) {
      // Bulk JSON1 inserts keep the atomic replacement small enough for large
      // files, while deterministic ids make duplicate delivery idempotent.
      writes.push(
        env.AGENT_AUDIT.prepare(
          `INSERT INTO knowledge_chunks
           (id, workspace_id, scope, source_kind, source_id, ordinal, text, sha256, version, created_at)
           SELECT ? || je.key, ?,?,?,?, je.key, je.value, ?,?,?
           FROM json_each(?) AS je
           WHERE ${currentSourceGuard}`,
        ).bind(
          chunkIdPrefix,
          message.workspaceId,
          message.scope,
          message.sourceKind,
          message.sourceId,
          message.sha256,
          message.version,
          now,
          chunkValues,
          message.sourceId,
          message.version,
        ),
      );
      writes.push(
        env.AGENT_AUDIT.prepare(
          `INSERT OR REPLACE INTO knowledge_fts (rowid, chunk_id, workspace_id, scope, source_kind, source_id, text)
           SELECT chunks.rowid, ? || je.key, ?,?,?,?, je.value
           FROM json_each(?) AS je
           JOIN knowledge_chunks AS chunks ON chunks.id = ? || je.key
           WHERE ${currentSourceGuard}`,
        ).bind(
          chunkIdPrefix,
          message.workspaceId,
          message.scope,
          message.sourceKind,
          message.sourceId,
          chunkValues,
          chunkIdPrefix,
          message.sourceId,
          message.version,
        ),
      );
    }
    for (const [ordinal, chunkTextValue] of chunks.entries()) {
      const chunkId = `${chunkIdPrefix}${ordinal}`;
      const values = embeddings[ordinal];
      if (values?.length) {
        vectors.push({
          id: chunkId,
          values,
          metadata: {
            kind: "knowledge",
            workspace: message.workspaceId,
            scope: message.scope,
            source: `${message.sourceKind}:${message.sourceId}`,
            sourceKind: message.sourceKind,
            sourceId: message.sourceId,
            chunkId,
            ordinal,
            text: chunkTextValue.slice(0, 800),
            createdBy,
          },
        });
      }
    }
    // A guarded write proves the whole chunk replacement committed while the
    // source was still current, without marking indexing done before vectors.
    writes.push(
      env.AGENT_AUDIT.prepare(
        `UPDATE ${sourceTable} SET ingestion_state='processing', updated_at=?
         WHERE id=? AND version=? AND archived_at IS NULL`,
      ).bind(now, message.sourceId, message.version),
    );
    const committed = await env.AGENT_AUDIT.batch(writes);
    const commitGuard = committed.at(-1);
    if ((commitGuard?.meta.changes ?? 0) !== 1) {
      await finishObsoleteJob();
      return;
    }
    await flushVectorCleanup(env, message.sourceKind, message.sourceId);
    if (env.MEMORY_VECTORS && vectors.length) await env.MEMORY_VECTORS.upsert(vectors);
    const terminal = await env.AGENT_AUDIT.batch([
      env.AGENT_AUDIT.prepare(
        `UPDATE ingestion_jobs SET state='done', error=NULL, updated_at=?
         WHERE id=? AND ${currentSourceGuard}`,
      ).bind(now, message.jobId, message.sourceId, message.version),
      env.AGENT_AUDIT.prepare(
        `UPDATE ${sourceTable}
         SET ingestion_state='done', ingestion_error=NULL, updated_at=?
         WHERE id=? AND version=? AND archived_at IS NULL`,
      ).bind(now, message.sourceId, message.version),
    ]);
    if ((terminal.at(-1)?.meta.changes ?? 0) !== 1) {
      await finishObsoleteJob();
      return;
    }
    if (message.scope === "workspace" || createdBy)
      await publishWorkspaceEvent(env, message.workspaceId, {
        type: message.sourceKind === "file" ? "file.ingestion.done" : "note.ingestion.done",
        resourceId: message.sourceId,
        version: message.version,
        ...(message.scope === "personal" ? { audience: { userIds: [createdBy] } } : {}),
      }).catch(() => {
        /* A delivery failure must not fail completed ingestion. */
      });
    // Company brain reads the committed chunks of this exact version. Off unless
    // SHIBA_COMPANY_BRAIN=1; a scheduling failure never fails ingestion.
    await scheduleBrainExtraction(env, {
      type: "brain-extract",
      workspaceId: message.workspaceId,
      sourceKind: message.sourceKind,
      sourceId: message.sourceId,
      version: message.version,
    });
  } catch (error) {
    await markFailed(error);
    throw error;
  }
}

export async function enqueueIngestion(
  env: Env,
  input: Omit<IngestQueueMessage, "jobId"> & { mime: string },
  options?: { restartExisting?: boolean },
): Promise<string> {
  const now = Date.now();
  const mintedJobId = `ingest_${randomHex(12)}`;
  const inserted = await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO ingestion_jobs
     (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  )
    .bind(
      mintedJobId,
      input.sourceKind,
      input.sourceId,
      input.workspaceId,
      input.sha256,
      input.version,
      "pending",
      now,
      now,
    )
    .run();
  let jobId = mintedJobId;
  let shouldDispatch = (inserted.meta.changes ?? 0) === 1;
  if (!shouldDispatch) {
    const existing = await env.AGENT_AUDIT.prepare(
      `SELECT id, state FROM ingestion_jobs WHERE source_kind=? AND source_id=? AND sha256=? AND version=?`,
    )
      .bind(input.sourceKind, input.sourceId, input.sha256, input.version)
      .first<{ id: string; state: string }>();
    if (!existing) throw new Error("Ingestion job missing after insert conflict.");
    jobId = existing.id;
    if (options?.restartExisting) {
      const restarted = await env.AGENT_AUDIT.prepare(
        `UPDATE ingestion_jobs SET state='pending', error=NULL, updated_at=?
         WHERE id=? AND state IN ('processing','done','failed')`,
      )
        .bind(now, jobId)
        .run();
      // The state transition is the admission ticket: exactly one concurrent
      // restart can claim it. A processing job interrupted by archive/restore
      // still transitions here and is redispatched; same-version ingestion is
      // fenced and idempotent.
      shouldDispatch = (restarted.meta.changes ?? 0) === 1;
    }
  }
  if (shouldDispatch) {
    const message: IngestQueueMessage = { jobId, ...input };
    if (env.INGEST_QUEUE) {
      await enqueue("INGEST_QUEUE", message as unknown as Record<string, unknown>, env);
    } else {
      await runIngestionJob(env, message);
    }
  }
  return jobId;
}

/** Queues ingestion for a new item; a dispatch failure is recorded on the job and the item so the existing retry path can resume it. */
export async function enqueueOrMarkFailed(
  env: Env,
  table: "files" | "notes",
  input: Omit<IngestQueueMessage, "jobId"> & { mime: string },
  options?: { restartExisting?: boolean },
): Promise<string | null> {
  try {
    if (options?.restartExisting) {
      await env.AGENT_AUDIT.prepare(
        `UPDATE ${table} SET ingestion_state='pending', ingestion_error=NULL WHERE id=? AND ingestion_state='failed'`,
      ).bind(input.sourceId).run();
    }
    return await enqueueIngestion(env, input, options);
  } catch {
    const now = Date.now();
    const error = "Could not queue ingestion.";
    await env.AGENT_AUDIT.prepare(
      `UPDATE ingestion_jobs SET state='failed', error=?, updated_at=?
       WHERE source_kind=? AND source_id=? AND sha256=? AND version=? AND state='pending'`,
    ).bind(error, now, input.sourceKind, input.sourceId, input.sha256, input.version).run();
    await env.AGENT_AUDIT.prepare(
      `UPDATE ${table} SET ingestion_state='failed', ingestion_error=?, updated_at=? WHERE id=? AND ingestion_state='pending'`,
    ).bind(error, now, input.sourceId).run();
    return null;
  }
}

export function parseIngestMessage(body: unknown): IngestQueueMessage | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const required = [
    "jobId",
    "sourceKind",
    "sourceId",
    "workspaceId",
    "scope",
    "sha256",
    "version",
    "r2Key",
    "mime",
  ] as const;
  for (const key of required) {
    if (typeof record[key] !== "string" && typeof record[key] !== "number") return null;
  }
  return record as unknown as IngestQueueMessage;
}

export type { KnowledgeScope };
