import {
  type IngestionState,
  isEditableKnowledgeTextFile,
  isUtf8TextBytes,
  KNOWLEDGE_TEXT_EDIT_MAX_BYTES,
  type KnowledgeFile,
  type KnowledgeFilePage,
  type KnowledgeScope,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { copyIdFor, KnowledgeAccessError } from "../knowledge/knowledge-access.js";
import { filesBucket } from "../knowledge/knowledge-ingestion.js";
import { randomHex } from "../mailbox-store.js";

export class FilesStoreError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "FilesStoreError";
  }
}

export interface FolderRow {
  id: string;
  workspace_id: string;
  scope: KnowledgeScope;
  parent_id: string | null;
  name: string;
  created_by: string;
  created_at: number;
}

const EMPTY_FILE_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const CREATE_TEXT_EXTENSIONS = new Set([
  "md",
  "markdown",
  "htm",
  "html",
  "json",
  "txt",
  "log",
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
]);

function emptyTextFileMime(name: string): string | null {
  const lower = name.toLowerCase();
  // Extensionless names and single-dot hidden names are plain text in the
  // existing upload/edit contract (README, .gitignore, .env).
  if (!lower.includes(".") || (lower.startsWith(".") && lower.indexOf(".") === lower.lastIndexOf("."))) {
    return "text/plain";
  }
  const extension = lower.split(".").pop() ?? "";
  if (!CREATE_TEXT_EXTENSIONS.has(extension)) return null;
  if (["md", "markdown"].includes(extension)) return "text/markdown";
  if (["htm", "html"].includes(extension)) return "text/html";
  if (extension === "json") return "application/json";
  return "text/plain";
}

async function requireFolderInScope(
  env: Env,
  folderId: string,
  input: { workspaceId: string; scope: KnowledgeScope; createdBy: string },
): Promise<void> {
  const folder = await env.AGENT_AUDIT.prepare(
    `SELECT id, created_by FROM folders WHERE id=? AND workspace_id=? AND scope=?`,
  )
    .bind(folderId, input.workspaceId, input.scope)
    .first<{ id: string; created_by: string }>();
  if (!folder || (input.scope === "personal" && folder.created_by !== input.createdBy)) {
    throw new FilesStoreError("Folder not found.", 404);
  }
}

function fileDto(row: Record<string, unknown>): KnowledgeFile {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    scope: row.scope === "workspace" ? "workspace" : "personal",
    folderId: row.folder_id ? String(row.folder_id) : null,
    name: String(row.name),
    mime: String(row.mime),
    size: Number(row.size),
    sha256: String(row.sha256),
    projectId: row.project_id ? String(row.project_id) : null,
    version: Number(row.version),
    createdBy: String(row.created_by),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    archivedAt: row.archived_at ? Number(row.archived_at) : null,
    ingestion: {
      state: String(row.ingestion_state) as IngestionState,
      error: row.ingestion_error ? String(row.ingestion_error) : null,
    },
  };
}

export async function createFolder(
  env: Env,
  input: {
    workspaceId: string;
    scope: KnowledgeScope;
    parentId?: string | null;
    name: string;
    createdBy: string;
  },
): Promise<FolderRow> {
  const id = `folder_${randomHex(10)}`;
  const now = Date.now();
  const name = input.name.trim();
  if (!name || name.length > 200)
    throw new FilesStoreError("Folder name must be 1–200 characters.");
  if (input.parentId) {
    await requireFolderInScope(env, input.parentId, input);
  }
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO folders (id, workspace_id, scope, parent_id, name, created_by, created_at)
     VALUES (?,?,?,?,?,?,?)`,
  )
    .bind(id, input.workspaceId, input.scope, input.parentId ?? null, name, input.createdBy, now)
    .run();
  return {
    id,
    workspace_id: input.workspaceId,
    scope: input.scope,
    parent_id: input.parentId ?? null,
    name,
    created_by: input.createdBy,
    created_at: now,
  };
}

export async function listFolders(
  env: Env,
  workspaceId: string,
  scope: KnowledgeScope,
  viewer: string,
): Promise<FolderRow[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM folders WHERE workspace_id=? AND scope=? AND (scope='workspace' OR created_by=?)
     ORDER BY created_at ASC`,
  )
    .bind(workspaceId, scope, viewer)
    .all<FolderRow>();
  return rows.results;
}

export const FILE_LIST_DEFAULT_LIMIT = 200;
export const FILE_LIST_MAX_LIMIT = 200;

export interface FileListOptions {
  folderId?: string | null;
  limit?: number;
  cursor?: string | null;
}

type FileCursor = { timestamp: number; id: string };

function encodeFileCursor(timestamp: number, id: string): string {
  return `${timestamp}:${id}`;
}

function decodeFileCursor(cursor: string | null | undefined): FileCursor | null {
  if (!cursor) return null;
  const separator = cursor.indexOf(":");
  if (separator < 1) throw new FilesStoreError("Invalid files cursor.", 400);
  const rawTimestamp = cursor.slice(0, separator);
  const id = cursor.slice(separator + 1);
  if (!/^\d+$/.test(rawTimestamp) || !id || id.length > 200) {
    throw new FilesStoreError("Invalid files cursor.", 400);
  }
  const timestamp = Number(rawTimestamp);
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
    throw new FilesStoreError("Invalid files cursor.", 400);
  }
  return { timestamp, id };
}

async function listFilePage(
  env: Env,
  input: {
    workspaceId: string;
    scope: KnowledgeScope;
    viewer: string;
    archived: boolean;
    folderId?: string | null;
    limit?: number;
    cursor?: string | null;
  },
): Promise<KnowledgeFilePage> {
  const limit = input.limit ?? FILE_LIST_DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > FILE_LIST_MAX_LIMIT) {
    throw new FilesStoreError("File list limit must be between 1 and 200.", 400);
  }
  const cursor = decodeFileCursor(input.cursor);
  const orderingColumn = input.archived ? "archived_at" : "updated_at";
  const values: unknown[] = [
    input.workspaceId,
    input.scope,
    input.viewer,
    input.folderId ?? null,
    input.folderId ?? null,
  ];
  let cursorSql = "";
  if (cursor) {
    cursorSql = ` AND (${orderingColumn} < ? OR (${orderingColumn} = ? AND id < ?))`;
    values.push(cursor.timestamp, cursor.timestamp, cursor.id);
  }
  values.push(limit + 1);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM files WHERE workspace_id=? AND scope=? AND archived_at IS ${input.archived ? "NOT " : ""}NULL
       AND (scope='workspace' OR created_by=?)
       AND (? IS NULL OR folder_id IS ?)${cursorSql}
     ORDER BY ${orderingColumn} DESC, id DESC LIMIT ?`,
  )
    .bind(...values)
    .all();
  const pageRows = rows.results.slice(0, limit).map((row) => fileDto(row));
  const hasMore = rows.results.length > limit;
  const last = pageRows.at(-1);
  const cursorTimestamp = input.archived ? last?.archivedAt : last?.updatedAt;
  return {
    files: pageRows,
    hasMore,
    nextCursor:
      hasMore && last && cursorTimestamp != null ? encodeFileCursor(cursorTimestamp, last.id) : null,
  };
}

export async function listFilesPage(
  env: Env,
  workspaceId: string,
  scope: KnowledgeScope,
  viewer: string,
  options: FileListOptions = {},
): Promise<KnowledgeFilePage> {
  return listFilePage(env, { workspaceId, scope, viewer, archived: false, ...options });
}

export async function listArchivedFilesPage(
  env: Env,
  workspaceId: string,
  scope: KnowledgeScope,
  viewer: string,
  options: FileListOptions = {},
): Promise<KnowledgeFilePage> {
  return listFilePage(env, { workspaceId, scope, viewer, archived: true, ...options });
}

export async function listFiles(
  env: Env,
  workspaceId: string,
  scope: KnowledgeScope,
  viewer: string,
  folderId?: string | null,
): Promise<KnowledgeFile[]> {
  return (await listFilesPage(env, workspaceId, scope, viewer, { folderId })).files;
}

export async function listArchivedFiles(
  env: Env,
  workspaceId: string,
  scope: KnowledgeScope,
  viewer: string,
  folderId?: string | null,
): Promise<KnowledgeFile[]> {
  return (await listArchivedFilesPage(env, workspaceId, scope, viewer, { folderId })).files;
}

export async function listProjectFiles(
  env: Env,
  workspaceId: string,
  viewer: string,
  projectId: string,
): Promise<KnowledgeFile[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM files WHERE workspace_id=? AND project_id=? AND archived_at IS NULL
       AND (scope='workspace' OR created_by=?)
     ORDER BY updated_at DESC`,
  )
    .bind(workspaceId, projectId, viewer)
    .all();
  return rows.results.map((row) => fileDto(row));
}

export async function countProjectFiles(
  env: Env,
  workspaceId: string,
  viewer: string,
): Promise<Map<string, number>> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT project_id, COUNT(*) AS count FROM files
     WHERE workspace_id=? AND project_id IS NOT NULL AND archived_at IS NULL
       AND (scope='workspace' OR created_by=?)
     GROUP BY project_id`,
  )
    .bind(workspaceId, viewer)
    .all<{ project_id: string; count: number }>();
  return new Map(rows.results.map((row) => [String(row.project_id), Number(row.count)]));
}

export async function getFile(env: Env, fileId: string): Promise<KnowledgeFile | null> {
  const row = await env.AGENT_AUDIT.prepare(`SELECT * FROM files WHERE id=?`).bind(fileId).first();
  return row ? fileDto(row) : null;
}

export async function insertFileRecord(
  env: Env,
  input: {
    workspaceId: string;
    scope: KnowledgeScope;
    folderId?: string | null;
    name: string;
    mime: string;
    size: number;
    r2Key: string;
    sha256: string;
    createdBy: string;
    projectId?: string | null;
    ingestionState?: "pending" | "done";
    id?: string;
  },
): Promise<KnowledgeFile> {
  const id = input.id ?? `file_${randomHex(12)}`;
  const now = Date.now();
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO files
     (id, workspace_id, scope, folder_id, name, mime, size, r2_key, sha256, project_id, created_by, version, created_at, updated_at, ingestion_state)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
  )
    .bind(
      id,
      input.workspaceId,
      input.scope,
      input.folderId ?? null,
      input.name,
      input.mime,
      input.size,
      input.r2Key,
      input.sha256,
      input.projectId ?? null,
      input.createdBy,
      now,
      now,
      input.ingestionState ?? "pending",
    )
    .run();
  return {
    id,
    workspaceId: input.workspaceId,
    scope: input.scope,
    folderId: input.folderId ?? null,
    name: input.name,
    mime: input.mime,
    size: input.size,
    sha256: input.sha256,
    projectId: input.projectId ?? null,
    version: 1,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    ingestion: { state: input.ingestionState ?? "pending" },
  };
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export async function createEmptyTextFile(
  env: Env,
  input: {
    workspaceId: string;
    scope: KnowledgeScope;
    folderId?: string | null;
    name: string;
    createdBy: string;
  },
): Promise<{ file: KnowledgeFile; r2Key: string }> {
  const name = input.name.trim();
  if (
    !name ||
    name.length > 200 ||
    /[\\/]/.test(name) ||
    hasControlCharacter(name) ||
    name === "." ||
    name === ".."
  ) {
    throw new FilesStoreError(
      "File name must be 1–200 characters without slashes or control characters.",
    );
  }
  const mime = emptyTextFileMime(name);
  if (!mime || !isEditableKnowledgeTextFile({ name, mime, size: 0 })) {
    throw new FilesStoreError(
      "New files must use an editable text extension such as .md, .txt, .html, .json, or a source-file extension.",
    );
  }
  if (input.folderId) {
    await requireFolderInScope(env, input.folderId, input);
  }
  if (!env.FILES && !env.ARTIFACTS) throw new FilesStoreError("File storage unavailable.", 503);
  const bucket = filesBucket(env);
  const r2Key = `files/${input.workspaceId}/${input.scope}/created/${randomHex(12)}`;
  await bucket.put(r2Key, new Uint8Array(), { httpMetadata: { contentType: mime } });
  try {
    const file = await insertFileRecord(env, {
      workspaceId: input.workspaceId,
      scope: input.scope,
      folderId: input.folderId ?? null,
      name,
      mime,
      size: 0,
      r2Key,
      sha256: EMPTY_FILE_SHA256,
      createdBy: input.createdBy,
    });
    return { file, r2Key };
  } catch (error) {
    await bucket.delete(r2Key).catch(() => undefined);
    throw error;
  }
}

export async function copyFileToWorkspace(
  env: Env,
  fileId: string,
  copiedBy: string,
  maxBytes: number,
): Promise<{ file: KnowledgeFile; r2Key: string; created: boolean }> {
  const source = await getFile(env, fileId);
  if (!source || source.archivedAt) throw new KnowledgeAccessError("File not found.", 404);
  const id = await copyIdFor("file", source.id, source.version);
  const r2Key = `files/${source.workspaceId}/workspace/copied/${id.slice("file_".length)}`;
  const existing = await getFile(env, id);
  if (existing) {
    if (existing.archivedAt) throw new FilesStoreError("This version was already copied; restore the archived copy.", 409);
    return { file: existing, r2Key: await storedR2Key(env, id), created: false };
  }
  const object = await readStoredFile(env, fileId);
  if (!object) throw new FilesStoreError("File bytes missing.", 404);
  if (object.size > maxBytes) throw new FilesStoreError("File exceeds the size limit for copying.", 413);
  const bytes = await object.arrayBuffer();
  await filesBucket(env).put(r2Key, bytes, { httpMetadata: { contentType: source.mime } });
  try {
    const file = await insertFileRecord(env, {
      id,
      workspaceId: source.workspaceId,
      scope: "workspace",
      folderId: null,
      name: source.name,
      mime: source.mime,
      size: object.size,
      r2Key,
      sha256: source.sha256,
      createdBy: copiedBy,
    });
    return { file, r2Key, created: true };
  } catch (error) {
    const raced = await getFile(env, id);
    if (raced && !raced.archivedAt) return { file: raced, r2Key: await storedR2Key(env, id), created: false };
    throw error;
  }
}

/** The stored bytes of a file, or null when they are gone. Made videos are in another bucket. */
export async function readStoredFile(env: Env, fileId: string): Promise<R2ObjectBody | null> {
  const row = await env.AGENT_AUDIT.prepare("SELECT r2_key FROM files WHERE id=?").bind(fileId).first<{ r2_key: string }>();
  if (!row) return null;
  const bucket = row.r2_key.startsWith("outputs/videos/") ? env.ARTIFACTS : filesBucket(env);
  if (!bucket) throw new FilesStoreError("File storage unavailable.", 503);
  return bucket.get(row.r2_key);
}

async function storedR2Key(env: Env, fileId: string): Promise<string> {
  const row = await env.AGENT_AUDIT.prepare(`SELECT r2_key FROM files WHERE id=?`).bind(fileId).first<{ r2_key: string }>();
  if (!row) throw new FilesStoreError("File missing.", 500);
  return row.r2_key;
}

export async function updateTextFileContent(
  env: Env,
  fileId: string,
  input: { content: string; expectedVersion: number },
): Promise<{ file: KnowledgeFile; r2Key: string }> {
  const file = await getFile(env, fileId);
  if (!file || file.archivedAt) throw new KnowledgeAccessError("File not found.", 404);
  if (!isEditableKnowledgeTextFile(file)) {
    throw new FilesStoreError(
      "Only complete text, Markdown, HTML, and source files up to 256 KiB can be edited.",
    );
  }
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new FilesStoreError("Reload the file before editing it.", 409);
  }
  const bytes = new TextEncoder().encode(input.content);
  if (bytes.byteLength > KNOWLEDGE_TEXT_EDIT_MAX_BYTES) {
    throw new FilesStoreError("Edited file exceeds the 256 KiB text editing limit.", 413);
  }
  if (!isUtf8TextBytes(bytes)) {
    throw new FilesStoreError("Edited content contains control characters that cannot be round-tripped safely. Remove them before saving.", 422);
  }
  const stored = await env.AGENT_AUDIT.prepare(`SELECT r2_key FROM files WHERE id=?`)
    .bind(fileId)
    .first<{ r2_key: string }>();
  if (!stored) throw new KnowledgeAccessError("File not found.", 404);
  if (!env.FILES && !env.ARTIFACTS) throw new FilesStoreError("File storage unavailable.", 503);
  const bucket = filesBucket(env);
  // Metadata can lie: a binary renamed to a text extension passes the name/MIME
  // check, and Latin-1/UTF-16 bytes decode lossy in the dashboard editor. Saving
  // over either corrupts the file irreversibly, so verify the stored bytes are
  // real UTF-8 text before accepting an overwrite.
  const currentObject = await bucket.get(stored.r2_key);
  if (!currentObject) throw new FilesStoreError("File bytes missing.", 404);
  const currentBytes = new Uint8Array(await currentObject.arrayBuffer());
  if (!isUtf8TextBytes(currentBytes)) {
    throw new FilesStoreError("File contents are not valid UTF-8 text, so they cannot be edited safely. Download the file instead.", 422);
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const nextVersion = file.version + 1;
  const nextKey = `file-revisions/${file.workspaceId}/${file.id}/${nextVersion}-${randomHex(6)}`;
  await bucket.put(nextKey, bytes, { httpMetadata: { contentType: file.mime } });
  const updated = await env.AGENT_AUDIT.prepare(
    `UPDATE files
     SET size=?, sha256=?, r2_key=?, version=version+1, updated_at=?, ingestion_state='pending', ingestion_error=NULL
     WHERE id=? AND version=? AND archived_at IS NULL`,
  )
    .bind(bytes.byteLength, sha256, nextKey, Date.now(), fileId, input.expectedVersion)
    .run();
  if (updated.meta.changes !== 1) {
    await bucket.delete(nextKey).catch(() => undefined);
    throw new FilesStoreError("The file changed elsewhere. Reload it before saving.", 409);
  }
  await bucket.delete(stored.r2_key).catch(() => undefined);
  const updatedFile = await getFile(env, fileId);
  if (!updatedFile) throw new FilesStoreError("File missing after edit.", 500);
  return { file: updatedFile, r2Key: nextKey };
}

export async function updateFileDetails(
  env: Env,
  fileId: string,
  input: { name?: string; folderId?: string | null },
): Promise<KnowledgeFile> {
  const file = await getFile(env, fileId);
  if (!file || file.archivedAt) throw new KnowledgeAccessError("File not found.", 404);
  const name = input.name === undefined ? file.name : input.name.trim();
  if (!name || name.length > 240) throw new FilesStoreError("File name must be 1–240 characters.");
  const folderId = input.folderId === undefined ? file.folderId : input.folderId;
  if (folderId) {
    await requireFolderInScope(env, folderId, {
      workspaceId: file.workspaceId,
      scope: file.scope,
      createdBy: file.createdBy,
    });
  }
  await env.AGENT_AUDIT.prepare(`UPDATE files SET name=?, folder_id=?, updated_at=? WHERE id=?`)
    .bind(name, folderId ?? null, Date.now(), fileId)
    .run();
  const updated = await getFile(env, fileId);
  if (!updated) throw new FilesStoreError("File missing.", 500);
  return updated;
}

export async function archiveFile(env: Env, fileId: string): Promise<KnowledgeFile> {
  const file = await getFile(env, fileId);
  if (!file || file.archivedAt) throw new KnowledgeAccessError("File not found.", 404);
  const now = Date.now();
  const transitioned = await env.AGENT_AUDIT.prepare(
    `UPDATE files SET archived_at=?, updated_at=? WHERE id=? AND archived_at IS NULL`,
  )
    .bind(now, now, fileId)
    .run();
  if ((transitioned.meta.changes ?? 0) !== 1) {
    throw new KnowledgeAccessError("File not found.", 404);
  }
  const updated = await getFile(env, fileId);
  if (!updated) throw new FilesStoreError("File missing.", 500);
  return updated;
}

export async function restoreFile(env: Env, fileId: string): Promise<KnowledgeFile> {
  const file = await getFile(env, fileId);
  if (!file?.archivedAt) throw new KnowledgeAccessError("File not found.", 404);
  const transitioned = await env.AGENT_AUDIT.prepare(
    `UPDATE files
     SET archived_at=NULL,
         updated_at=?,
         ingestion_state=CASE WHEN ingestion_state IN ('pending','processing') THEN 'pending' ELSE ingestion_state END,
         ingestion_error=CASE WHEN ingestion_state IN ('pending','processing') THEN NULL ELSE ingestion_error END
     WHERE id=? AND archived_at IS NOT NULL`,
  )
    .bind(Date.now(), fileId)
    .run();
  if ((transitioned.meta.changes ?? 0) !== 1) {
    throw new KnowledgeAccessError("File not found.", 404);
  }
  const updated = await getFile(env, fileId);
  if (!updated) throw new FilesStoreError("File missing.", 500);
  return updated;
}

export async function retryFileIngestion(
  env: Env,
  fileId: string,
  viewer: string,
): Promise<KnowledgeFile> {
  const file = await getFile(env, fileId);
  if (!file) throw new KnowledgeAccessError("File not found.", 404);
  if (file.scope === "personal" && file.createdBy !== viewer)
    throw new KnowledgeAccessError("File not found.", 404);
  if (file.ingestion.state !== "failed")
    throw new FilesStoreError("Only failed ingestions can be retried.");
  await env.AGENT_AUDIT.prepare(
    `UPDATE files SET ingestion_state='pending', ingestion_error=NULL, updated_at=? WHERE id=?`,
  )
    .bind(Date.now(), fileId)
    .run();
  const updated = await getFile(env, fileId);
  if (!updated) throw new FilesStoreError("File missing.", 500);
  return updated;
}
