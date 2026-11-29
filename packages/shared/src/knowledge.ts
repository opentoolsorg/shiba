/**
 * Knowledge file and ingestion wire contracts.
 */
import { z } from "zod";

export const knowledgeScopeSchema = z.enum(["personal", "workspace"]);
export type KnowledgeScope = z.infer<typeof knowledgeScopeSchema>;

export const knowledgeSourceKindSchema = z.enum(["file", "note"]);
export type KnowledgeSourceKind = z.infer<typeof knowledgeSourceKindSchema>;

export const ingestionStateSchema = z.enum(["pending", "processing", "done", "failed"]);
export type IngestionState = z.infer<typeof ingestionStateSchema>;

export const knowledgeFileSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  scope: knowledgeScopeSchema,
  folderId: z.string().nullable(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int().nonnegative(),
  sha256: z.string(),
  projectId: z.string().nullable(),
  version: z.number().int().positive(),
  createdBy: z.string(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  archivedAt: z.number().int().nullable().optional(),
  ingestion: z.object({
    state: ingestionStateSchema,
    error: z.string().nullable().optional(),
  }),
});
export type KnowledgeFile = z.infer<typeof knowledgeFileSchema>;

/** Page contract for file lists. Permission filtering happens before pagination. */
export const knowledgeFilePageSchema = z.object({
  files: z.array(knowledgeFileSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});
export type KnowledgeFilePage = z.infer<typeof knowledgeFilePageSchema>;

/** Largest text file the dashboard may edit as one complete in-memory document. */
export const KNOWLEDGE_TEXT_EDIT_MAX_BYTES = 256 * 1024;

/** Whether the file's type and size are safe for complete text editing. */
export function isEditableKnowledgeTextFile(
  file: Pick<KnowledgeFile, "name" | "mime" | "size">,
): boolean {
  if (file.size > KNOWLEDGE_TEXT_EDIT_MAX_BYTES) return false;
  const mime = file.mime.split(";")[0]!.trim().toLowerCase();
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (mime === "text/csv" || extension === "csv") return false;
  if (mime.includes("markdown") || ["md", "markdown"].includes(extension)) return true;
  if (mime.includes("html") || ["htm", "html"].includes(extension)) return true;
  if (mime === "text/plain" || mime === "application/json") return true;
  return [
    "txt",
    "log",
    "json",
    "js",
    "jsx",
    "ts",
    "tsx",
    "css",
    "xml",
    "yaml",
    "yml",
    "toml",
    "py",
    "sh",
  ].includes(extension);
}

/**
 * Whether raw bytes are safe to edit as UTF-8 text: valid UTF-8 with no NUL
 * bytes or binary control characters. Metadata (name, MIME) can lie when a
 * binary file is renamed to a text extension, and lossy decoding of Latin-1
 * or UTF-16 bytes corrupts content on save, so both the dashboard and the
 * Worker must check the actual bytes before editing.
 */
export function isUtf8TextBytes(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte === 0) return false;
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Queue payload bound as `INGEST_QUEUE`. */
export const ingestQueueMessageSchema = z.object({
  jobId: z.string(),
  sourceKind: knowledgeSourceKindSchema,
  sourceId: z.string(),
  workspaceId: z.string(),
  scope: knowledgeScopeSchema,
  sha256: z.string(),
  version: z.number().int().positive(),
  r2Key: z.string(),
  mime: z.string(),
});
export type IngestQueueMessage = z.infer<typeof ingestQueueMessageSchema>;

export const knowledgeNoteSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  scope: knowledgeScopeSchema,
  title: z.string(),
  sha256: z.string(),
  projectId: z.string().nullable(),
  version: z.number().int().positive(),
  createdBy: z.string(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  archivedAt: z.number().int().nullable().optional(),
  ingestion: z.object({
    state: ingestionStateSchema,
    error: z.string().nullable().optional(),
  }),
});
export type KnowledgeNote = z.infer<typeof knowledgeNoteSchema>;

export const knowledgeSearchHitSchema = z.object({
  chunkId: z.string(),
  sourceKind: knowledgeSourceKindSchema,
  sourceId: z.string(),
  sourceName: z.string().optional(),
  scope: knowledgeScopeSchema.optional(),
  ordinal: z.number().int().nonnegative(),
  text: z.string(),
  score: z.number(),
  rank: z.number().int().positive(),
  /** Retrieval channels that actually produced this hit; never inferred from its fused score. */
  matchedBy: z.array(z.enum(["vector", "keyword"])).min(1).optional(),
  /** Raw vector similarity when the vector channel produced this hit. */
  vectorScore: z.number().optional(),
});
export type KnowledgeSearchHit = z.infer<typeof knowledgeSearchHitSchema>;

export const knowledgeSearchResultSchema = z.object({
  query: z.string(),
  hits: z.array(knowledgeSearchHitSchema),
});
export type KnowledgeSearchResult = z.infer<typeof knowledgeSearchResultSchema>;

/** Tool args the agent catalog registers via `registerKnowledgeSearchTool`. */
export const knowledgeSearchToolArgsSchema = z.object({
  query: z.string().min(1).max(2000),
  limit: z.number().int().min(1).max(20).optional(),
});
export type KnowledgeSearchToolArgs = z.infer<typeof knowledgeSearchToolArgsSchema>;

export const knowledgeReadToolArgsSchema = z.object({
  sourceKind: knowledgeSourceKindSchema,
  sourceId: z.string().trim().min(1).max(200),
  maxChars: z.number().int().min(200).max(12000).optional(),
}).strict();
export type KnowledgeReadToolArgs = z.infer<typeof knowledgeReadToolArgsSchema>;

export const KNOWLEDGE_SEARCH_TOOL_NAME = "knowledge_search" as const;
export const KNOWLEDGE_READ_TOOL_NAME = "knowledge_read" as const;
export const knowledgeProjectSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  createdBy: z.string().optional(),
  createdAt: z.number().int(),
  fileCount: z.number().int().nonnegative().optional(),
  noteCount: z.number().int().nonnegative().optional(),
});
export type KnowledgeProject = z.infer<typeof knowledgeProjectSchema>;

export const knowledgeProjectDetailSchema = z.object({
  project: knowledgeProjectSchema,
  files: z.array(knowledgeFileSchema),
  notes: z.array(knowledgeNoteSchema),
});
export type KnowledgeProjectDetail = z.infer<typeof knowledgeProjectDetailSchema>;
