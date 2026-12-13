import {
  SKILL_BUNDLE_SOURCES,
  SKILL_MARKETPLACE_LIMITS,
  type SkillBundleDetail,
  type SkillBundleInstallResponse,
  type SkillBundleSource,
  type SkillBundleSummary,
  type SkillBundleUploadPreview,
  type SkillCatalogResponse,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { methodNotAllowed } from "../route-utils.js";
import type { SkillMutationOptions } from "../team-skill-grant.js";
import { getLibrarySkill } from "./index.js";
import {
  bundleChanges,
  bundleDetail,
  listLocalSkillBundles,
  parseSkillBundle,
  SkillBundleError,
  type ParsedSkillBundle,
} from "./bundles.js";
import {
  bundleInstallState,
  exportInstalledBundle,
  getBundleInstall,
  installedBundleContents,
  installSkillBundle,
  listBundleInstalls,
  uninstallSkillBundle,
  type BundleInstallRow,
} from "./bundle-install.js";
import { bundleFromSkillMarkdown, readSkillBundleArchive, writeSkillBundleArchive } from "./bundle-zip.js";
import { loadRemoteCatalog, remoteCatalogUrl } from "./remote-catalog.js";

/**
 * Skills marketplace under `/api/skills/library/{bundles,uploads}`. It shares
 * the library route's authentication: org resolution, v1 scopes, and team
 * owner/admin authority for every write. Installing never activates a skill.
 */
const NO_STORE = { "cache-control": "no-store" };
const MAX_JSON_BYTES = 512 * 1024;

export interface MarketplaceContext {
  orgId: string;
  ownerId: string;
  mutationOptions: SkillMutationOptions;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function failure(error: string, status: number): Response {
  return json({ ok: false, error }, status);
}

function isSource(value: string): value is SkillBundleSource {
  return (SKILL_BUNDLE_SOURCES as readonly string[]).includes(value);
}

async function readBoundedBody(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > max)) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(max);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.byteLength > max) return null;
      bytes.set(part.value, used);
      used += part.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return bytes.slice(0, used);
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const bytes = await readBoundedBody(request, MAX_JSON_BYTES);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function catalogBundles(env: Env): Promise<{ local: ParsedSkillBundle[]; remote: Awaited<ReturnType<typeof loadRemoteCatalog>> }> {
  const [local, remote] = await Promise.all([listLocalSkillBundles(), loadRemoteCatalog(env)]);
  return { local, remote };
}

async function findCatalogBundle(env: Env, source: SkillBundleSource, id: string): Promise<ParsedSkillBundle | null> {
  if (source === "local") return (await listLocalSkillBundles()).find((entry) => entry.bundle.id === id) ?? null;
  if (source === "remote") return (await loadRemoteCatalog(env)).bundles.find((entry) => entry.bundle.id === id) ?? null;
  return null;
}

function sourceUrlFor(env: Env, source: SkillBundleSource): ((slug: string) => string | undefined) | undefined {
  if (source === "local") return (slug) => getLibrarySkill(slug)?.sourceUrl;
  if (source === "remote") {
    let url: string | undefined;
    try { url = remoteCatalogUrl(env)?.toString(); } catch { url = undefined; }
    return () => url;
  }
  return undefined;
}

async function summary(env: Env, ctx: MarketplaceContext, parsed: ParsedSkillBundle, source: SkillBundleSource, row?: BundleInstallRow): Promise<SkillBundleSummary> {
  const { skills: _skills, ...metadata } = parsed.bundle;
  const installed = row ? await bundleInstallState(env, ctx.orgId, ctx.ownerId, row) : undefined;
  const live = installed?.skills.some((skill) => skill.status !== "disabled") ?? false;
  return {
    ...metadata,
    source,
    sha256: parsed.sha256,
    skills: parsed.skills.map(({ slug, name, description }) => ({ slug, name, description })),
    ...(installed && live ? { installed } : {}),
    updateAvailable: Boolean(installed && live && row && row.checksum !== parsed.sha256),
  };
}

async function detail(env: Env, ctx: MarketplaceContext, parsed: ParsedSkillBundle, source: SkillBundleSource): Promise<SkillBundleDetail> {
  const row = await getBundleInstall(env, ctx.orgId, ctx.ownerId, source, parsed.bundle.id);
  const base = bundleDetail(parsed, source);
  if (!row) return base;
  const installed = await bundleInstallState(env, ctx.orgId, ctx.ownerId, row);
  if (!installed.skills.some((skill) => skill.status !== "disabled")) return base;
  const updateAvailable = row.checksum !== parsed.sha256;
  return {
    ...base,
    installed,
    updateAvailable,
    ...(updateAvailable ? { changes: bundleChanges(await installedBundleContents(env, ctx.orgId, ctx.ownerId, row), parsed.skills) } : {}),
  };
}

function zipResponse(bytes: Uint8Array, id: string, version: string): Response {
  return new Response(bytes as BodyInit, {
    headers: {
      ...NO_STORE,
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${id}-${version}.zip"`,
      "x-content-type-options": "nosniff",
    },
  });
}

function errorResponse(error: unknown): Response | null {
  if (error instanceof SkillBundleError) return failure(error.message, 400);
  if (error instanceof Error && error.message === "skill_bundle_conflict") return failure("skill_bundle_conflict", 409);
  return null;
}

/** Returns null for paths outside the marketplace so the library router can continue. */
export async function handleSkillMarketplace(request: Request, env: Env, rest: string, ctx: MarketplaceContext): Promise<Response | null> {
  const parts = rest.replace(/\/+$/, "").split("/");
  if (parts[0] !== "bundles" && parts[0] !== "uploads") return null;
  try {
    return await route(request, env, parts, ctx);
  } catch (error) {
    const response = errorResponse(error);
    if (response) return response;
    throw error;
  }
}

async function route(request: Request, env: Env, parts: string[], ctx: MarketplaceContext): Promise<Response> {
  if (parts[0] === "uploads") {
    if (parts.length !== 2 || parts[1] !== "preview") return failure("not_found", 404);
    if (request.method !== "POST") return methodNotAllowed();
    return previewUpload(request, env, ctx);
  }
  if (parts.length === 1) {
    if (request.method !== "GET") return methodNotAllowed();
    return listCatalog(env, ctx);
  }
  const [, source, rawId, action] = parts;
  if (!source || !isSource(source) || !rawId || parts.length > 4) return failure("not_found", 404);
  let id: string;
  try { id = decodeURIComponent(rawId); } catch { return failure("invalid_bundle_id", 400); }
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return failure("invalid_bundle_id", 400);

  if (action === undefined) {
    if (request.method !== "GET") return methodNotAllowed();
    const parsed = await findCatalogBundle(env, source, id);
    if (!parsed) return failure("not_found", 404);
    return json({ ok: true, bundle: await detail(env, ctx, parsed, source) });
  }
  if (action === "export") {
    if (request.method !== "GET") return methodNotAllowed();
    return exportBundle(request, env, ctx, source, id);
  }
  if (action !== "install") return failure("not_found", 404);
  if (request.method === "DELETE") {
    const removed = await uninstallSkillBundle(env, ctx.orgId, ctx.ownerId, source, id, ctx.mutationOptions);
    return removed ? json({ ok: true, source, id, installed: false }) : failure("not_found", 404);
  }
  if (request.method !== "POST") return methodNotAllowed();
  return install(request, env, ctx, source, id);
}

async function listCatalog(env: Env, ctx: MarketplaceContext): Promise<Response> {
  const [{ local, remote }, rows] = await Promise.all([catalogBundles(env), listBundleInstalls(env, ctx.orgId, ctx.ownerId)]);
  const rowsByKey = new Map(rows.map((row) => [`${row.source}:${row.bundleId}`, row]));
  const listed = new Set<string>();
  const bundles: SkillBundleSummary[] = [];
  for (const [source, entries] of [["local", local], ["remote", remote.bundles]] as const) {
    for (const parsed of entries) {
      const key = `${source}:${parsed.bundle.id}`;
      listed.add(key);
      bundles.push(await summary(env, ctx, parsed, source, rowsByKey.get(key)));
    }
  }
  const installedOnly: SkillCatalogResponse["installedOnly"] = [];
  for (const row of rows) {
    if (listed.has(`${row.source}:${row.bundleId}`)) continue;
    const installed = await bundleInstallState(env, ctx.orgId, ctx.ownerId, row);
    if (!installed.skills.some((skill) => skill.status !== "disabled")) continue;
    const { skills: _skills, ...metadata } = row.manifest;
    installedOnly.push({ id: row.bundleId, version: row.version, ...metadata, source: row.source, installed });
  }
  const body: SkillCatalogResponse = { ok: true, bundles, installedOnly, remote: remote.status };
  return json(body);
}

async function previewUpload(request: Request, env: Env, ctx: MarketplaceContext): Promise<Response> {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  let bundle: unknown;
  let ignoredFiles: string[] = [];
  if (type === "application/zip" || type === "application/x-zip-compressed" || type === "application/octet-stream") {
    const bytes = await readBoundedBody(request, SKILL_MARKETPLACE_LIMITS.maxZipBytes);
    if (!bytes) return failure("archive_too_large", 413);
    ({ bundle, ignoredFiles } = readSkillBundleArchive(bytes));
  } else if (type === "application/json") {
    const body = await readJson(request);
    if (!body || typeof body.skillMd !== "string") return failure("invalid_upload", 400);
    bundle = bundleFromSkillMarkdown(body.skillMd);
  } else {
    return failure("unsupported_upload_type", 415);
  }
  const parsed = await parseSkillBundle(bundle);
  const preview: SkillBundleUploadPreview = {
    ok: true,
    bundle: parsed.bundle,
    detail: await detail(env, ctx, parsed, "upload"),
    ignoredFiles,
  };
  return json(preview);
}

async function install(request: Request, env: Env, ctx: MarketplaceContext, source: SkillBundleSource, id: string): Promise<Response> {
  const body = await readJson(request);
  const sha256 = body?.sha256;
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) return failure("checksum_required", 400);
  let parsed: ParsedSkillBundle | null;
  if (source === "upload") {
    if (!body?.bundle) return failure("bundle_required", 400);
    parsed = await parseSkillBundle(body.bundle);
    if (parsed.bundle.id !== id) return failure("bundle_id_mismatch", 400);
  } else {
    parsed = await findCatalogBundle(env, source, id);
    if (!parsed) return failure("not_found", 404);
  }
  // The checksum pins the exact text the reviewer saw; anything else is refused.
  if (parsed.sha256 !== sha256) return failure("checksum_mismatch", 409);
  const sourceUrl = sourceUrlFor(env, source);
  const result = await installSkillBundle(env, ctx.orgId, ctx.ownerId, source, parsed, {
    ...ctx.mutationOptions,
    ...(sourceUrl ? { sourceUrlFor: sourceUrl } : {}),
  });
  const response: SkillBundleInstallResponse = {
    ok: true,
    source,
    id,
    created: result.created,
    updated: result.updated,
    installed: await bundleInstallState(env, ctx.orgId, ctx.ownerId, result.row),
  };
  return json(response, result.created ? 201 : 200);
}

async function exportBundle(request: Request, env: Env, ctx: MarketplaceContext, source: SkillBundleSource, id: string): Promise<Response> {
  const from = new URL(request.url).searchParams.get("from");
  if (from !== null && from !== "installed" && from !== "catalog") return failure("invalid_export_source", 400);
  if (from !== "catalog") {
    const row = await getBundleInstall(env, ctx.orgId, ctx.ownerId, source, id);
    const bundle = row ? await exportInstalledBundle(env, ctx.orgId, ctx.ownerId, row) : null;
    if (bundle) return zipResponse(writeSkillBundleArchive(bundle), bundle.id, bundle.version);
    if (from === "installed") return failure("not_found", 404);
  }
  const parsed = await findCatalogBundle(env, source, id);
  if (!parsed) return failure("not_found", 404);
  return zipResponse(writeSkillBundleArchive(parsed.bundle), parsed.bundle.id, parsed.bundle.version);
}
