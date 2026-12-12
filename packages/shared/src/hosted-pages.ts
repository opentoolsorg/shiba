/**
 * Hosted pages wire contracts: small static sites (HTML, CSS, JS, JSON and
 * images) that a workspace member uploads or an employee writes, stored as
 * immutable versions and served by the Worker under `/p/`. Limits and path
 * rules live here because the dashboard upload, the Worker routes and the
 * `publish_page` employee tool must agree on them.
 */
import { z } from "zod";

export const HOSTED_PAGE_LIMITS = {
  /** Files in one version. */
  maxFiles: 50,
  /** Bytes of one file. */
  maxFileBytes: 2 * 1024 * 1024,
  /** Bytes of one version, all files together. */
  maxTotalBytes: 5 * 1024 * 1024,
  /** Characters in a file path, including directories. */
  maxPathLength: 200,
  /** Directory depth of a file path. */
  maxPathDepth: 8,
  /** Characters in a page title. */
  maxTitleLength: 120,
  /** Versions kept per page; the oldest unpinned version is pruned first. */
  maxVersions: 20,
  /** Live pages per workspace. */
  maxPagesPerWorkspace: 100,
} as const;

/** Served content types by extension. Anything else is refused at upload. */
export const HOSTED_PAGE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
};

/** Every version must have this file at its root; it is what a page link opens. */
export const HOSTED_PAGE_ENTRY = "index.html";

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/**
 * Canonical relative file path, or null. Segments are plain names: no empty,
 * `.`/`..`, hidden or encoded segments, no backslashes or control characters,
 * and the extension must be one the Worker serves. The same check runs on
 * stored paths and on every served request path, so a request can only ever
 * name a file that is in the version's manifest.
 */
export function normalizeHostedPagePath(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > HOSTED_PAGE_LIMITS.maxPathLength) return null;
  if (raw.startsWith("/") || raw.includes("\\") || raw.includes("%")) return null;
  const segments = raw.split("/");
  if (segments.length > HOSTED_PAGE_LIMITS.maxPathDepth) return null;
  if (!segments.every((segment) => SEGMENT.test(segment) && !segment.endsWith("."))) return null;
  return hostedPageContentType(raw) ? raw : null;
}

/** Served content type for a canonical path, or null when the extension is not allowed. */
export function hostedPageContentType(path: string): string | null {
  const dot = path.lastIndexOf(".");
  if (dot < 0 || dot < path.lastIndexOf("/")) return null;
  const extension = path.slice(dot + 1).toLowerCase();
  return Object.hasOwn(HOSTED_PAGE_CONTENT_TYPES, extension) ? (HOSTED_PAGE_CONTENT_TYPES[extension] ?? null) : null;
}

export const hostedPageIdSchema = z.string().regex(/^page_[a-f0-9]{24}$/);

export const hostedPageTitleSchema = z
  .string()
  .trim()
  .min(1, "Give the page a title.")
  .max(HOSTED_PAGE_LIMITS.maxTitleLength, `Keep the title under ${HOSTED_PAGE_LIMITS.maxTitleLength} characters.`)
  .refine((value) => ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127), "Use a one-line title.");

/** One file as it is sent to the Worker: text for code and data, base64 for images and fonts. */
export const hostedPageFileInputSchema = z.strictObject({
  path: z.string().min(1).max(HOSTED_PAGE_LIMITS.maxPathLength),
  content: z.string().max(Math.ceil((HOSTED_PAGE_LIMITS.maxFileBytes * 4) / 3) + 4),
  encoding: z.enum(["utf8", "base64"]).optional(),
});
export type HostedPageFileInput = z.infer<typeof hostedPageFileInputSchema>;

export const hostedPageFilesInputSchema = z.array(hostedPageFileInputSchema).min(1).max(HOSTED_PAGE_LIMITS.maxFiles);

/** One file in an immutable version manifest. */
export interface HostedPageFile {
  path: string;
  contentType: string;
  size: number;
  sha256: string;
}

export interface HostedPageVersion {
  version: number;
  files: HostedPageFile[];
  fileCount: number;
  totalBytes: number;
  /** SHA-256 of the canonical manifest; a publish approval is bound to it. */
  manifestSha256: string;
  source: "upload" | "employee";
  employeeId: string | null;
  createdBy: string;
  createdAt: number;
}

export type HostedPageRequestStatus = "pending" | "approved" | "rejected" | "cancelled" | "expired";

/** A request to make one exact version readable by anyone with the link. */
export interface HostedPagePublishRequest {
  requestId: string;
  pageId: string;
  version: number;
  manifestSha256: string;
  requestedBy: string;
  requestedAt: number;
  expiresAt: number;
  status: HostedPageRequestStatus;
  decidedBy: string | null;
  decidedAt: number | null;
}

export interface HostedPageSummary {
  pageId: string;
  title: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  latestVersion: number;
  previewVersion: number | null;
  /** Version readable by anyone with the link; null while the page is private. */
  publishedVersion: number | null;
  publishedAt: number | null;
  publishedBy: string | null;
  /** Absolute public link while published; null while private. */
  publicUrl: string | null;
  pendingRequest: HostedPagePublishRequest | null;
  /** Whether the caller may approve publish requests in this workspace. */
  canApprove: boolean;
  /** Whether the caller may change, unpublish or delete this page. */
  canManage: boolean;
}

export interface HostedPageDetail extends HostedPageSummary {
  versions: HostedPageVersion[];
  requests: HostedPagePublishRequest[];
}
