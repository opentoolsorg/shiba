/**
 * Hosted pages storage: page rows, immutable versions, publish requests and
 * short-lived view tokens in D1; file bytes in R2 under
 * `pages/<workspace>/<page>/v<n>/<path>`.
 *
 * Nothing here decides who may act. Routes and the `publish_page` tool resolve
 * the caller's workspace role first; this module only enforces the shape of
 * each change (limits, path rules, version and digest checks) so a stale or
 * malformed request cannot write.
 */
import {
  HOSTED_PAGE_ENTRY,
  HOSTED_PAGE_LIMITS,
  hostedPageContentType,
  hostedPageFilesInputSchema,
  normalizeHostedPagePath,
  type HostedPageFile,
  type HostedPagePublishRequest,
  type HostedPageVersion,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { randomHex } from "../mailbox-store.js";

type StoreEnv = Pick<Env, "AGENT_AUDIT" | "FILES" | "ARTIFACTS">;

/** A member's view link lasts an hour; reopening the page mints a new one. */
export const HOSTED_PAGE_VIEW_TOKEN_TTL_MS = 60 * 60 * 1000;
/** A publish request waits a day for an owner or admin, then expires. */
export const HOSTED_PAGE_REQUEST_TTL_MS = 24 * 60 * 60 * 1000;

export class HostedPageError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "HostedPageError";
  }
}

export interface HostedPageRow {
  pageId: string;
  workspaceId: string;
  title: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  latestVersion: number;
  previewVersion: number | null;
  publishedVersion: number | null;
  shareToken: string | null;
  publishedAt: number | null;
  publishedBy: string | null;
  deletedAt: number | null;
}

interface PreparedFile extends HostedPageFile {
  bytes: Uint8Array<ArrayBuffer>;
}

const PAGE_COLUMNS = `page_id AS pageId, workspace_id AS workspaceId, title, created_by AS createdBy, created_at AS createdAt,
  updated_at AS updatedAt, latest_version AS latestVersion, preview_version AS previewVersion,
  published_version AS publishedVersion, share_token AS shareToken, published_at AS publishedAt,
  published_by AS publishedBy, deleted_at AS deletedAt`;

const REQUEST_COLUMNS = `request_id AS requestId, page_id AS pageId, version, manifest_sha256 AS manifestSha256,
  requested_by AS requestedBy, requested_at AS requestedAt, expires_at AS expiresAt, status,
  decided_by AS decidedBy, decided_at AS decidedAt`;

const changed = (result: D1Result | undefined) => Number(result?.meta?.changes ?? 0) === 1;

function db(env: StoreEnv): D1Database {
  if (!env.AGENT_AUDIT) throw new HostedPageError("Page storage is unavailable.", 503);
  return env.AGENT_AUDIT;
}

export function hostedPagesBucket(env: StoreEnv): R2Bucket {
  const bucket = env.FILES ?? env.ARTIFACTS;
  if (!bucket) throw new HostedPageError("Page storage is unavailable.", 503);
  return bucket;
}

export async function sha256HexBytes(bytes: Uint8Array<ArrayBuffer> | string): Promise<string> {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function newHostedPageId(): string {
  return `page_${randomHex(12)}`;
}

export function hostedPageObjectKey(workspaceId: string, pageId: string, version: number, path: string): string {
  return `pages/${encodeURIComponent(workspaceId)}/${pageId}/v${version}/${path}`;
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) return null;
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Validate and decode an upload. Every refusal names the file so the caller can fix it. */
export async function prepareHostedPageFiles(raw: unknown): Promise<PreparedFile[]> {
  const parsed = hostedPageFilesInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HostedPageError(`Send 1 to ${HOSTED_PAGE_LIMITS.maxFiles} files, each with a path and its content.`);
  }
  const seen = new Set<string>();
  const files: PreparedFile[] = [];
  let total = 0;
  for (const input of parsed.data) {
    const path = normalizeHostedPagePath(input.path);
    if (!path) {
      throw new HostedPageError(
        `"${input.path.slice(0, 80)}" is not an allowed page file path. Use plain folder and file names (letters, digits, ".", "_", "-") with an html, css, js, json, txt, csv, md, svg, image or font extension.`,
      );
    }
    const key = path.toLowerCase();
    if (seen.has(key)) throw new HostedPageError(`"${path}" appears more than once.`);
    seen.add(key);
    const bytes = input.encoding === "base64" ? decodeBase64(input.content) : new TextEncoder().encode(input.content);
    if (!bytes) throw new HostedPageError(`"${path}" is not valid base64.`);
    if (bytes.byteLength > HOSTED_PAGE_LIMITS.maxFileBytes) {
      throw new HostedPageError(`"${path}" is larger than ${HOSTED_PAGE_LIMITS.maxFileBytes / 1024 / 1024} MiB.`, 413);
    }
    total += bytes.byteLength;
    if (total > HOSTED_PAGE_LIMITS.maxTotalBytes) {
      throw new HostedPageError(`A page version must stay under ${HOSTED_PAGE_LIMITS.maxTotalBytes / 1024 / 1024} MiB in total.`, 413);
    }
    const contentType = hostedPageContentType(path);
    if (!contentType) throw new HostedPageError(`"${path}" has a file type pages cannot serve.`);
    files.push({ path, contentType, size: bytes.byteLength, sha256: await sha256HexBytes(bytes), bytes });
  }
  if (!seen.has(HOSTED_PAGE_ENTRY)) throw new HostedPageError(`Every page needs an ${HOSTED_PAGE_ENTRY} at its root.`);
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function manifestOf(files: readonly HostedPageFile[]): HostedPageFile[] {
  return files.map(({ path, contentType, size, sha256 }) => ({ path, contentType, size, sha256 }));
}

/** Digest of the canonical manifest: the exact thing a publish approval names. */
export function hostedPageManifestDigest(files: readonly HostedPageFile[]): Promise<string> {
  return sha256HexBytes(JSON.stringify(manifestOf(files)));
}

export async function getHostedPage(env: StoreEnv, pageId: string): Promise<HostedPageRow | null> {
  if (!/^page_[a-f0-9]{24}$/.test(pageId)) return null;
  return db(env).prepare(`SELECT ${PAGE_COLUMNS} FROM hosted_pages WHERE page_id=? AND deleted_at IS NULL`)
    .bind(pageId).first<HostedPageRow>();
}

export async function listHostedPages(env: StoreEnv, workspaceId: string, createdBy?: string): Promise<HostedPageRow[]> {
  const sql = `SELECT ${PAGE_COLUMNS} FROM hosted_pages WHERE workspace_id=? AND deleted_at IS NULL${createdBy ? " AND created_by=?" : ""}
    ORDER BY updated_at DESC, page_id LIMIT ?`;
  const values: unknown[] = createdBy ? [workspaceId, createdBy] : [workspaceId];
  const rows = await db(env).prepare(sql).bind(...values, HOSTED_PAGE_LIMITS.maxPagesPerWorkspace).all<HostedPageRow>();
  return rows.results ?? [];
}

interface VersionRow {
  version: number;
  manifest: string;
  manifestSha256: string;
  fileCount: number;
  totalBytes: number;
  source: "upload" | "employee";
  employeeId: string | null;
  createdBy: string;
  createdAt: number;
}

function versionFromRow(row: VersionRow): HostedPageVersion {
  return {
    version: row.version,
    files: JSON.parse(row.manifest) as HostedPageFile[],
    fileCount: row.fileCount,
    totalBytes: row.totalBytes,
    manifestSha256: row.manifestSha256,
    source: row.source,
    employeeId: row.employeeId,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

const VERSION_COLUMNS = `version, manifest, manifest_sha256 AS manifestSha256, file_count AS fileCount, total_bytes AS totalBytes,
  source, employee_id AS employeeId, created_by AS createdBy, created_at AS createdAt`;

export async function getHostedPageVersion(env: StoreEnv, pageId: string, version: number): Promise<HostedPageVersion | null> {
  if (!Number.isSafeInteger(version) || version < 1) return null;
  const row = await db(env).prepare(`SELECT ${VERSION_COLUMNS} FROM hosted_page_versions WHERE page_id=? AND version=?`)
    .bind(pageId, version).first<VersionRow>();
  return row ? versionFromRow(row) : null;
}

export async function listHostedPageVersions(env: StoreEnv, pageId: string): Promise<HostedPageVersion[]> {
  const rows = await db(env).prepare(`SELECT ${VERSION_COLUMNS} FROM hosted_page_versions WHERE page_id=? ORDER BY version DESC`)
    .bind(pageId).all<VersionRow>();
  return (rows.results ?? []).map(versionFromRow);
}

export interface NewVersionInput {
  files: unknown;
  createdBy: string;
  source: "upload" | "employee";
  employeeId?: string;
  title?: string;
}

async function putFiles(bucket: R2Bucket, workspaceId: string, pageId: string, version: number, files: readonly PreparedFile[]): Promise<void> {
  for (const file of files) {
    await bucket.put(hostedPageObjectKey(workspaceId, pageId, version, file.path), file.bytes, {
      httpMetadata: { contentType: file.contentType },
      customMetadata: { kind: "hosted-page", pageId, version: String(version) },
    });
  }
}

async function deleteFiles(bucket: R2Bucket, workspaceId: string, pageId: string, version: number, files: readonly HostedPageFile[]): Promise<void> {
  for (const file of files) await bucket.delete(hostedPageObjectKey(workspaceId, pageId, version, file.path)).catch(() => {});
}

/** Create a page with its first version as the preview. */
export async function createHostedPage(
  env: StoreEnv,
  input: NewVersionInput & { workspaceId: string; title: string },
  now = Date.now(),
): Promise<{ page: HostedPageRow; version: HostedPageVersion }> {
  const files = await prepareHostedPageFiles(input.files);
  const bucket = hostedPagesBucket(env);
  const pageId = newHostedPageId();
  const manifest = manifestOf(files);
  const digest = await hostedPageManifestDigest(manifest);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  await putFiles(bucket, input.workspaceId, pageId, 1, files);
  try {
    const results = await db(env).batch([
      db(env).prepare(`INSERT INTO hosted_pages(page_id,workspace_id,title,created_by,created_at,updated_at,latest_version,preview_version)
        SELECT ?,?,?,?,?,?,1,1 WHERE (SELECT COUNT(*) FROM hosted_pages WHERE workspace_id=? AND deleted_at IS NULL)<?`)
        .bind(pageId, input.workspaceId, input.title, input.createdBy, now, now, input.workspaceId, HOSTED_PAGE_LIMITS.maxPagesPerWorkspace),
      db(env).prepare(`INSERT INTO hosted_page_versions(page_id,version,manifest,manifest_sha256,file_count,total_bytes,source,employee_id,created_by,created_at)
        SELECT ?,1,?,?,?,?,?,?,?,? WHERE changes()=1`)
        .bind(pageId, JSON.stringify(manifest), digest, files.length, total, input.source, input.employeeId ?? null, input.createdBy, now),
    ]);
    if (!changed(results[0]) || !changed(results[1])) {
      throw new HostedPageError(`This workspace already has ${HOSTED_PAGE_LIMITS.maxPagesPerWorkspace} pages. Delete one first.`, 409);
    }
  } catch (error) {
    await deleteFiles(bucket, input.workspaceId, pageId, 1, manifest);
    throw error;
  }
  const page = await getHostedPage(env, pageId);
  const version = await getHostedPageVersion(env, pageId, 1);
  if (!page || !version) throw new HostedPageError("Page could not be created.", 500);
  return { page, version };
}

/** Add an immutable version and make it the preview. Published content never changes here. */
export async function addHostedPageVersion(
  env: StoreEnv,
  page: HostedPageRow,
  input: NewVersionInput,
  now = Date.now(),
): Promise<{ page: HostedPageRow; version: HostedPageVersion }> {
  const files = await prepareHostedPageFiles(input.files);
  const bucket = hostedPagesBucket(env);
  const next = page.latestVersion + 1;
  const manifest = manifestOf(files);
  const digest = await hostedPageManifestDigest(manifest);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  await putFiles(bucket, page.workspaceId, page.pageId, next, files);
  try {
    const results = await db(env).batch([
      db(env).prepare(`UPDATE hosted_pages SET latest_version=?, preview_version=?, updated_at=?, title=COALESCE(?, title)
        WHERE page_id=? AND latest_version=? AND deleted_at IS NULL`)
        .bind(next, next, now, input.title ?? null, page.pageId, page.latestVersion),
      db(env).prepare(`INSERT INTO hosted_page_versions(page_id,version,manifest,manifest_sha256,file_count,total_bytes,source,employee_id,created_by,created_at)
        SELECT ?,?,?,?,?,?,?,?,?,? WHERE changes()=1`)
        .bind(page.pageId, next, JSON.stringify(manifest), digest, files.length, total, input.source, input.employeeId ?? null, input.createdBy, now),
    ]);
    if (!changed(results[0]) || !changed(results[1])) {
      throw new HostedPageError("The page changed while this version was saved. Reload it and try again.", 409);
    }
  } catch (error) {
    await deleteFiles(bucket, page.workspaceId, page.pageId, next, manifest);
    throw error;
  }
  await pruneHostedPageVersions(env, page.pageId);
  const updated = await getHostedPage(env, page.pageId);
  const version = await getHostedPageVersion(env, page.pageId, next);
  if (!updated || !version) throw new HostedPageError("Page version could not be saved.", 500);
  return { page: updated, version };
}

/** Keep at most maxVersions; never prune the preview, the published version or one a pending request names. */
async function pruneHostedPageVersions(env: StoreEnv, pageId: string): Promise<void> {
  const page = await getHostedPage(env, pageId);
  if (!page) return;
  const versions = await listHostedPageVersions(env, pageId);
  if (versions.length <= HOSTED_PAGE_LIMITS.maxVersions) return;
  const pending = await db(env).prepare(`SELECT version FROM hosted_page_publish_requests WHERE page_id=? AND status='pending'`)
    .bind(pageId).all<{ version: number }>();
  const pinned = new Set([page.previewVersion, page.publishedVersion, ...(pending.results ?? []).map((row) => row.version)]);
  const candidates = versions.filter((item) => !pinned.has(item.version)).sort((a, b) => a.version - b.version);
  for (const item of candidates.slice(0, versions.length - HOSTED_PAGE_LIMITS.maxVersions)) {
    const removed = await db(env).prepare(`DELETE FROM hosted_page_versions WHERE page_id=? AND version=?`).bind(pageId, item.version).run();
    if (changed(removed)) await deleteFiles(hostedPagesBucket(env), page.workspaceId, pageId, item.version, item.files);
  }
}

/** Point the preview at an existing version (restore from history). */
export async function setHostedPagePreview(env: StoreEnv, page: HostedPageRow, version: number, now = Date.now()): Promise<HostedPageRow> {
  if (!(await getHostedPageVersion(env, page.pageId, version))) throw new HostedPageError("That version does not exist.", 404);
  await db(env).prepare(`UPDATE hosted_pages SET preview_version=?, updated_at=? WHERE page_id=? AND deleted_at IS NULL`)
    .bind(version, now, page.pageId).run();
  const updated = await getHostedPage(env, page.pageId);
  if (!updated) throw new HostedPageError("Page not found.", 404);
  return updated;
}

function requestFromRow(row: HostedPagePublishRequest, now: number): HostedPagePublishRequest {
  return row.status === "pending" && row.expiresAt <= now ? { ...row, status: "expired" } : row;
}

export async function listHostedPageRequests(env: StoreEnv, pageId: string, now = Date.now()): Promise<HostedPagePublishRequest[]> {
  const rows = await db(env).prepare(`SELECT ${REQUEST_COLUMNS} FROM hosted_page_publish_requests WHERE page_id=? ORDER BY requested_at DESC LIMIT 20`)
    .bind(pageId).all<HostedPagePublishRequest>();
  return (rows.results ?? []).map((row) => requestFromRow(row, now));
}

export async function pendingHostedPageRequest(env: StoreEnv, pageId: string, now = Date.now()): Promise<HostedPagePublishRequest | null> {
  const row = await db(env).prepare(`SELECT ${REQUEST_COLUMNS} FROM hosted_page_publish_requests
    WHERE page_id=? AND status='pending' AND expires_at>? ORDER BY requested_at DESC LIMIT 1`)
    .bind(pageId, now).first<HostedPagePublishRequest>();
  return row ?? null;
}

/**
 * Ask an owner or admin to make one exact version readable by anyone with the
 * link. The request freezes the version's manifest digest; it publishes nothing.
 */
export async function requestHostedPagePublish(
  env: StoreEnv,
  page: HostedPageRow,
  version: number,
  requestedBy: string,
  now = Date.now(),
): Promise<HostedPagePublishRequest> {
  const target = await getHostedPageVersion(env, page.pageId, version);
  if (!target) throw new HostedPageError("That version does not exist.", 404);
  const requestId = `pgreq_${randomHex(12)}`;
  await db(env).batch([
    db(env).prepare(`UPDATE hosted_page_publish_requests SET status='cancelled', decided_by=?, decided_at=? WHERE page_id=? AND status='pending'`)
      .bind(requestedBy, now, page.pageId),
    db(env).prepare(`INSERT INTO hosted_page_publish_requests(request_id,page_id,workspace_id,version,manifest_sha256,requested_by,requested_at,expires_at,status)
      VALUES (?,?,?,?,?,?,?,?,'pending')`)
      .bind(requestId, page.pageId, page.workspaceId, version, target.manifestSha256, requestedBy, now, now + HOSTED_PAGE_REQUEST_TTL_MS),
  ]);
  const created = (await listHostedPageRequests(env, page.pageId, now)).find((item) => item.requestId === requestId);
  if (!created) throw new HostedPageError("Publish request could not be saved.", 500);
  return created;
}

/**
 * Decide a pending request. Approval re-reads the version and refuses unless
 * the reviewer's digest, the frozen request digest and the stored manifest all
 * match, so a reviewer only ever publishes exactly what they were shown.
 */
export async function decideHostedPagePublish(
  env: StoreEnv,
  page: HostedPageRow,
  input: { requestId: string; decidedBy: string; approved: boolean; expectedManifestSha256: string },
  now = Date.now(),
): Promise<{ page: HostedPageRow; request: HostedPagePublishRequest }> {
  const request = (await listHostedPageRequests(env, page.pageId, now)).find((item) => item.requestId === input.requestId);
  if (!request) throw new HostedPageError("Publish request not found.", 404);
  if (request.status !== "pending") throw new HostedPageError(`This request is already ${request.status}.`, 409);
  if (request.manifestSha256 !== input.expectedManifestSha256) {
    throw new HostedPageError("What you reviewed is not what this request would publish. Reload and review again.", 409);
  }
  if (!input.approved) {
    const rejected = await db(env).prepare(`UPDATE hosted_page_publish_requests SET status='rejected', decided_by=?, decided_at=?
      WHERE request_id=? AND status='pending'`).bind(input.decidedBy, now, request.requestId).run();
    if (!changed(rejected)) throw new HostedPageError("This request changed. Reload and try again.", 409);
    return { page, request: { ...request, status: "rejected", decidedBy: input.decidedBy, decidedAt: now } };
  }
  const version = await getHostedPageVersion(env, page.pageId, request.version);
  if (!version || version.manifestSha256 !== request.manifestSha256 || (await hostedPageManifestDigest(version.files)) !== request.manifestSha256) {
    throw new HostedPageError("The requested version changed or was removed. Ask for a new publish request.", 409);
  }
  const token = page.shareToken ?? randomHex(32);
  const tokenHash = await sha256HexBytes(token);
  const results = await db(env).batch([
    db(env).prepare(`UPDATE hosted_page_publish_requests SET status='approved', decided_by=?, decided_at=?
      WHERE request_id=? AND status='pending' AND expires_at>?`).bind(input.decidedBy, now, request.requestId, now),
    db(env).prepare(`UPDATE hosted_pages SET published_version=?, share_token=?, share_token_hash=?, published_at=?, published_by=?, updated_at=?
      WHERE page_id=? AND deleted_at IS NULL AND changes()=1`)
      .bind(request.version, token, tokenHash, now, input.decidedBy, now, page.pageId),
  ]);
  if (!changed(results[0]) || !changed(results[1])) throw new HostedPageError("This request changed. Reload and try again.", 409);
  const updated = await getHostedPage(env, page.pageId);
  if (!updated) throw new HostedPageError("Page not found.", 404);
  return { page: updated, request: { ...request, status: "approved", decidedBy: input.decidedBy, decidedAt: now } };
}

/** Make the page private again. The link token is cleared, so the old link stops working at once. */
export async function unpublishHostedPage(env: StoreEnv, page: HostedPageRow, userId: string, now = Date.now()): Promise<HostedPageRow> {
  await db(env).batch([
    db(env).prepare(`UPDATE hosted_pages SET published_version=NULL, share_token=NULL, share_token_hash=NULL, published_at=NULL,
      published_by=NULL, updated_at=? WHERE page_id=?`).bind(now, page.pageId),
    db(env).prepare(`UPDATE hosted_page_publish_requests SET status='cancelled', decided_by=?, decided_at=? WHERE page_id=? AND status='pending'`)
      .bind(userId, now, page.pageId),
  ]);
  const updated = await getHostedPage(env, page.pageId);
  if (!updated) throw new HostedPageError("Page not found.", 404);
  return updated;
}

/** Delete a page: links and view tokens stop at once, then the stored files are removed. */
export async function deleteHostedPage(env: StoreEnv, page: HostedPageRow, userId: string, now = Date.now()): Promise<void> {
  const versions = await listHostedPageVersions(env, page.pageId);
  await db(env).batch([
    db(env).prepare(`UPDATE hosted_pages SET deleted_at=?, published_version=NULL, share_token=NULL, share_token_hash=NULL, updated_at=?
      WHERE page_id=? AND deleted_at IS NULL`).bind(now, now, page.pageId),
    db(env).prepare(`UPDATE hosted_page_publish_requests SET status='cancelled', decided_by=?, decided_at=? WHERE page_id=? AND status='pending'`)
      .bind(userId, now, page.pageId),
    db(env).prepare(`DELETE FROM hosted_page_view_tokens WHERE page_id=?`).bind(page.pageId),
    db(env).prepare(`DELETE FROM hosted_page_versions WHERE page_id=?`).bind(page.pageId),
  ]);
  const bucket = hostedPagesBucket(env);
  for (const version of versions) await deleteFiles(bucket, page.workspaceId, page.pageId, version.version, version.files);
}

/** Mint a short-lived capability for one member to view one version. Returns the raw token. */
export async function mintHostedPageViewToken(env: StoreEnv, page: HostedPageRow, version: number, userId: string, now = Date.now()): Promise<string> {
  const token = randomHex(32);
  await db(env).batch([
    db(env).prepare(`DELETE FROM hosted_page_view_tokens WHERE expires_at<=?`).bind(now),
    db(env).prepare(`INSERT INTO hosted_page_view_tokens(token_hash,page_id,version,user_id,expires_at) VALUES (?,?,?,?,?)`)
      .bind(await sha256HexBytes(token), page.pageId, version, userId, now + HOSTED_PAGE_VIEW_TOKEN_TTL_MS),
  ]);
  return token;
}

export interface ResolvedHostedPageToken {
  page: HostedPageRow;
  version: HostedPageVersion;
  kind: "view" | "share";
  userId: string | null;
}

/** Resolve a member view token. The caller still re-checks that the member belongs to the workspace. */
export async function resolveHostedPageViewToken(env: StoreEnv, token: string, now = Date.now()): Promise<ResolvedHostedPageToken | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const row = await db(env).prepare(`SELECT page_id AS pageId, version, user_id AS userId FROM hosted_page_view_tokens WHERE token_hash=? AND expires_at>?`)
    .bind(await sha256HexBytes(token), now).first<{ pageId: string; version: number; userId: string }>();
  if (!row) return null;
  const page = await getHostedPage(env, row.pageId);
  const version = page ? await getHostedPageVersion(env, page.pageId, row.version) : null;
  return page && version ? { page, version, kind: "view", userId: row.userId } : null;
}

/** Resolve a public link. Only the currently published version is ever served. */
export async function resolveHostedPageShareToken(env: StoreEnv, token: string): Promise<ResolvedHostedPageToken | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const page = await db(env).prepare(`SELECT ${PAGE_COLUMNS} FROM hosted_pages WHERE share_token_hash=? AND deleted_at IS NULL AND published_version IS NOT NULL`)
    .bind(await sha256HexBytes(token)).first<HostedPageRow>();
  if (!page || page.publishedVersion === null) return null;
  const version = await getHostedPageVersion(env, page.pageId, page.publishedVersion);
  return version ? { page, version, kind: "share", userId: null } : null;
}
