import { RemoteSkillBundleSchema, SKILL_CATALOG_FORMAT, SKILL_MARKETPLACE_LIMITS, type SkillCatalogRemoteStatus } from "@shiba/shared";
import { flag } from "../config/flags.js";
import { fetchNoRedirect, RedirectRejectedError } from "../no-redirect-fetch.js";
import { isPrivateOrLoopbackHost } from "../security.js";
import { parseSkillBundle, SkillBundleError, type ParsedSkillBundle } from "./bundles.js";

/**
 * Operator-configured remote skill catalog. Off unless SHIBA_SKILLS_MARKETPLACE=1
 * and SHIBA_SKILLS_CATALOG_URL names a public https JSON index. The response is
 * untrusted data: size-capped, schema-validated, and every bundle's published
 * sha256 is recomputed; a mismatched bundle is refused, never shown as installable.
 */
const FETCH_TIMEOUT_MS = 8_000;

export class RemoteCatalogError extends Error {}

export interface RemoteCatalogResult {
  bundles: ParsedSkillBundle[];
  status: SkillCatalogRemoteStatus;
}

/** The configured catalog URL when the remote catalog is switched on, else null. */
export function remoteCatalogUrl(env: unknown): URL | null {
  if (flag(env, "SHIBA_SKILLS_MARKETPLACE")?.trim() !== "1") return null;
  const raw = flag(env, "SHIBA_SKILLS_CATALOG_URL")?.trim();
  if (!raw) return null;
  return validateCatalogUrl(raw);
}

export function validateCatalogUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new RemoteCatalogError("catalog_url_invalid"); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || (url.port && url.port !== "443") ||
      !url.hostname.includes(".") || isPrivateOrLoopbackHost(url.hostname)) {
    throw new RemoteCatalogError("catalog_url_not_allowed");
  }
  return url;
}

async function readBoundedText(response: Response): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > SKILL_MARKETPLACE_LIMITS.maxCatalogBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new RemoteCatalogError("catalog_too_large");
  }
  if (!response.body) throw new RemoteCatalogError("catalog_invalid");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(SKILL_MARKETPLACE_LIMITS.maxCatalogBytes);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.byteLength > bytes.byteLength) throw new RemoteCatalogError("catalog_too_large");
      bytes.set(part.value, used);
      used += part.value.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used));
  } catch (error) {
    if (error instanceof RemoteCatalogError) throw error;
    throw new RemoteCatalogError("catalog_invalid");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Parse an index document; separated from the fetch so it can be checked directly. */
export async function parseRemoteCatalog(document: unknown): Promise<{ bundles: ParsedSkillBundle[]; rejected: SkillCatalogRemoteStatus["rejected"] }> {
  if (typeof document !== "object" || document === null || Array.isArray(document)) throw new RemoteCatalogError("catalog_invalid");
  const index = document as Record<string, unknown>;
  if (index.format !== SKILL_CATALOG_FORMAT || !Array.isArray(index.bundles)) throw new RemoteCatalogError("catalog_invalid");
  if (index.bundles.length > SKILL_MARKETPLACE_LIMITS.maxCatalogBundles) throw new RemoteCatalogError("catalog_too_large");
  const bundles: ParsedSkillBundle[] = [];
  const rejected: SkillCatalogRemoteStatus["rejected"] = [];
  const seen = new Set<string>();
  for (const entry of index.bundles) {
    const shape = RemoteSkillBundleSchema.safeParse(entry);
    const id = typeof (entry as { id?: unknown } | null)?.id === "string" ? String((entry as { id: string }).id).slice(0, 64) : undefined;
    if (!shape.success) { rejected.push({ ...(id ? { id } : {}), reason: "bundle_invalid" }); continue; }
    const { sha256, ...bundle } = shape.data;
    if (seen.has(bundle.id)) { rejected.push({ id: bundle.id, reason: "duplicate_id" }); continue; }
    seen.add(bundle.id);
    let parsed: ParsedSkillBundle;
    try {
      parsed = await parseSkillBundle(bundle);
    } catch (error) {
      if (!(error instanceof SkillBundleError)) throw error;
      rejected.push({ id: bundle.id, reason: error.message });
      continue;
    }
    if (parsed.sha256 !== sha256) { rejected.push({ id: bundle.id, reason: "checksum_mismatch" }); continue; }
    bundles.push(parsed);
  }
  return { bundles, rejected };
}

/** Fetch the remote catalog. Never throws: failures are reported in `status`. */
export async function loadRemoteCatalog(env: unknown, fetchImpl: typeof fetch = fetch): Promise<RemoteCatalogResult> {
  let url: URL | null;
  try {
    url = remoteCatalogUrl(env);
  } catch (error) {
    return { bundles: [], status: { enabled: true, status: "error", error: error instanceof Error ? error.message : "catalog_url_invalid", rejected: [] } };
  }
  if (!url) return { bundles: [], status: { enabled: false, status: "disabled", rejected: [] } };
  const host = url.hostname;
  try {
    const response = await fetchNoRedirect(fetchImpl, url.toString(), {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new RemoteCatalogError(`catalog_http_${response.status}`);
    }
    let document: unknown;
    try { document = JSON.parse(await readBoundedText(response)); }
    catch (error) { throw error instanceof RemoteCatalogError ? error : new RemoteCatalogError("catalog_invalid"); }
    const { bundles, rejected } = await parseRemoteCatalog(document);
    return { bundles, status: { enabled: true, status: "ok", host, rejected } };
  } catch (error) {
    const message = error instanceof RemoteCatalogError ? error.message
      : error instanceof RedirectRejectedError ? "catalog_redirect_rejected"
      : "catalog_unreachable";
    return { bundles: [], status: { enabled: true, status: "error", host, error: message, rejected: [] } };
  }
}
