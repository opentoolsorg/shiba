/**
 * Result-file attachments for approved outbound email.
 *
 * An agent names workspace files by id when it asks to send mail. Intake
 * freezes each file's name, type, size and SHA-256 into the email_send
 * approval payload, and the approval text lists them, so the approver sees
 * exactly which files leave. At release the executor reloads each file,
 * refuses any whose bytes no longer match the frozen digest, and hands the
 * bytes to the SEND_EMAIL binding, which builds the MIME multipart message.
 *
 * Off unless SHIBA_EMAIL_ATTACHMENTS=1. A file is attachable only when the
 * requesting principal could read it: same workspace, not archived, and
 * either workspace-scoped or created by that principal.
 */
import { flag } from "./config/flags.js";
import type { Env } from "./env.js";
import { InputError } from "./security.js";

/** Shiba's own caps, below the provider's message limit after base64 growth. */
export const EMAIL_ATTACHMENT_MAX_FILES = 10;
export const EMAIL_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

const FILE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const MEDIA_TYPE_RE = /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,127}$/;

/** One frozen attachment: the decision binds these exact bytes. */
export interface FrozenEmailAttachment {
  file_id: string;
  filename: string;
  content_type: string;
  bytes: number;
  sha256: string;
}

export function emailAttachmentsEnabled(env: Env): boolean {
  return flag(env, "SHIBA_EMAIL_ATTACHMENTS") === "1";
}

/** A header-safe file name: no control characters, quotes or path separators. */
function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Strips control bytes from a filename that goes into a MIME header.
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 200);
  return cleaned || "attachment";
}

function safeMediaType(mime: string): string {
  const type = mime.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return MEDIA_TYPE_RE.test(type) ? type : "application/octet-stream";
}

/**
 * Strict reader for a frozen payload value. Null when the value is not a
 * well-formed list inside the caps, so intake and release refuse the same
 * shapes.
 */
export function parseFrozenEmailAttachments(value: unknown): FrozenEmailAttachment[] | null {
  if (!Array.isArray(value) || value.length > EMAIL_ATTACHMENT_MAX_FILES) return null;
  const list: FrozenEmailAttachment[] = [];
  let total = 0;
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const entry = item as Record<string, unknown>;
    const keys = Object.keys(entry).sort().join(",");
    if (keys !== "bytes,content_type,file_id,filename,sha256") return null;
    const { file_id, filename, content_type, bytes, sha256 } = entry;
    if (
      typeof file_id !== "string" || !FILE_ID_RE.test(file_id) ||
      typeof filename !== "string" || filename !== safeFilename(filename) ||
      typeof content_type !== "string" || !MEDIA_TYPE_RE.test(content_type) ||
      typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0 ||
      typeof sha256 !== "string" || !SHA256_RE.test(sha256)
    ) return null;
    total += bytes;
    list.push({ file_id, filename, content_type, bytes, sha256 });
  }
  if (total > EMAIL_ATTACHMENT_MAX_BYTES || new Set(list.map((a) => a.file_id)).size !== list.length) return null;
  return list;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The attachment line every approval surface shows. Empty when none. */
export function emailAttachmentSummary(list: readonly FrozenEmailAttachment[]): string {
  if (list.length === 0) return "";
  return `Attachments (${list.length}): ${list.map((a) => `${a.filename} (${formatBytes(a.bytes)})`).join(", ")}`;
}

interface FileRow {
  id: string;
  workspace_id: string;
  scope: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  r2_key: string;
  created_by: string;
  archived_at: number | null;
}

async function fileRow(env: Env, fileId: string): Promise<FileRow | null> {
  return await env.AGENT_AUDIT.prepare(
    "SELECT id, workspace_id, scope, name, mime, size, sha256, r2_key, created_by, archived_at FROM files WHERE id=?",
  ).bind(fileId).first<FileRow>() ?? null;
}

/**
 * Resolve requested file ids into the frozen list. Throws InputError for a
 * disabled feature, an unknown or unreadable file, or a list over the caps;
 * nothing is queued in that case.
 */
export async function freezeEmailAttachments(
  env: Env,
  fileIds: readonly string[],
  viewer: { workspaceId: string; principal: string },
): Promise<FrozenEmailAttachment[]> {
  if (fileIds.length === 0) return [];
  if (!emailAttachmentsEnabled(env)) {
    throw new InputError("Email attachments are disabled on this deployment (SHIBA_EMAIL_ATTACHMENTS).");
  }
  if (fileIds.length > EMAIL_ATTACHMENT_MAX_FILES || new Set(fileIds).size !== fileIds.length) {
    throw new InputError(`Attach at most ${EMAIL_ATTACHMENT_MAX_FILES} distinct files.`);
  }
  const list: FrozenEmailAttachment[] = [];
  for (const id of fileIds) {
    const row = FILE_ID_RE.test(id) ? await fileRow(env, id) : null;
    const readable = row !== null && row.archived_at === null && row.workspace_id === viewer.workspaceId &&
      (row.scope === "workspace" || row.created_by === viewer.principal);
    if (!readable || !SHA256_RE.test(row.sha256)) throw new InputError(`File not found: ${id}`);
    list.push({
      file_id: row.id,
      filename: safeFilename(row.name),
      content_type: safeMediaType(row.mime),
      bytes: Number(row.size),
      sha256: row.sha256,
    });
  }
  if (list.reduce((sum, a) => sum + a.bytes, 0) > EMAIL_ATTACHMENT_MAX_BYTES) {
    throw new InputError(`Attachments exceed ${EMAIL_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB in total.`);
  }
  return list;
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Load the approved bytes for the send binding. Every file must still exist
 * with the frozen digest and size; otherwise this throws before anything is
 * transmitted.
 */
export async function loadEmailAttachments(
  env: Env,
  list: readonly FrozenEmailAttachment[],
): Promise<EmailAttachment[]> {
  if (list.length === 0) return [];
  if (!emailAttachmentsEnabled(env)) {
    throw new InputError("Email attachments are disabled on this deployment; the approved send was not transmitted.");
  }
  const bucket = env.FILES ?? env.ARTIFACTS;
  if (!bucket) throw new Error("File storage is unavailable; the approved send was not transmitted.");
  const loaded: EmailAttachment[] = [];
  for (const attachment of list) {
    const row = await fileRow(env, attachment.file_id);
    if (!row || row.archived_at !== null || row.sha256 !== attachment.sha256 || Number(row.size) !== attachment.bytes) {
      throw new InputError(`Attachment ${attachment.filename} changed or was removed after approval.`);
    }
    const object = await bucket.get(row.r2_key);
    const content = object ? await object.arrayBuffer() : null;
    if (!content || content.byteLength !== attachment.bytes || hex(await crypto.subtle.digest("SHA-256", content)) !== attachment.sha256) {
      throw new InputError(`Attachment ${attachment.filename} no longer matches the approved file.`);
    }
    loaded.push({ disposition: "attachment", filename: attachment.filename, type: attachment.content_type, content });
  }
  return loaded;
}
