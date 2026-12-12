import type {
  SkillBundle,
  SkillBundleDetail,
  SkillBundleInstallResponse,
  SkillBundleSource,
  SkillBundleUploadPreview,
  SkillCatalogResponse,
} from "@shiba/shared";
import { SKILL_MARKETPLACE_LIMITS } from "@shiba/shared";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

/**
 * Dashboard client for the skills marketplace. `workspaceId` selects the team
 * workspace to install into; omit it to install personally. The Worker
 * rechecks membership and owner/admin authority on every write.
 */
const BASE = "/api/skills/library";

export class SkillMarketplaceError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const MESSAGES: Record<string, string> = {
  checksum_mismatch: "This bundle changed since you opened it. Reopen it and review the current contents.",
  skill_bundle_conflict: "Someone changed this bundle at the same time. Refresh and try again.",
  archive_too_large: `Archives must be ${SKILL_MARKETPLACE_LIMITS.maxZipBytes / 1024} KB or smaller.`,
  archive_too_many_files: `Archives may hold at most ${SKILL_MARKETPLACE_LIMITS.maxZipFiles} files.`,
  archive_file_too_large: `Each file must be ${SKILL_MARKETPLACE_LIMITS.maxFileBytes / 1024} KB or smaller.`,
  archive_file_not_text: "Only text files are accepted. Remove images, binaries and other non-text files.",
  archive_path_invalid: "The archive contains an unsafe file path.",
  archive_link_rejected: "The archive contains a link. Only regular text files are accepted.",
  archive_has_no_skills: "No SKILL.md was found. Put each skill in its own folder with a SKILL.md file.",
  archive_too_many_skills: `A bundle may hold at most ${SKILL_MARKETPLACE_LIMITS.maxSkillsPerBundle} skills.`,
  skill_instructions_missing: "A SKILL.md needs instructions after its frontmatter.",
  skill_name_invalid: "Give the skill a name in its frontmatter (name: …) or a top-level heading.",
  workspace_manager_required: "Only workspace owners and admins can install skills.",
};

async function request<T>(path: string, init: RequestInit & { workspaceId?: string } = {}): Promise<T> {
  const { workspaceId, ...rest } = init;
  const headers = new Headers(rest.headers);
  for (const [key, value] of Object.entries(teamWorkspaceHeaders(workspaceId))) headers.set(key, value);
  const response = await fetch(`${BASE}${path}`, { ...rest, headers, credentials: "same-origin", cache: "no-store" });
  const body = await response.json().catch(() => null) as (T & { ok?: boolean; error?: unknown }) | null;
  if (!response.ok || !body || body.ok === false) {
    const code = typeof body?.error === "string" ? body.error : "";
    throw new SkillMarketplaceError(MESSAGES[code] ?? (code || `Request failed (${response.status}).`), response.status);
  }
  return body;
}

export function fetchSkillCatalog(workspaceId?: string): Promise<SkillCatalogResponse> {
  return request<SkillCatalogResponse>("/bundles", { workspaceId });
}

export async function fetchSkillBundle(source: SkillBundleSource, id: string, workspaceId?: string): Promise<SkillBundleDetail> {
  return (await request<{ bundle: SkillBundleDetail }>(`/bundles/${source}/${encodeURIComponent(id)}`, { workspaceId })).bundle;
}

/** Install or update; `sha256` pins the exact contents the reviewer saw. */
export function installSkillBundle(
  source: SkillBundleSource,
  id: string,
  sha256: string,
  options: { workspaceId?: string; bundle?: SkillBundle } = {},
): Promise<SkillBundleInstallResponse> {
  return request<SkillBundleInstallResponse>(`/bundles/${source}/${encodeURIComponent(id)}/install`, {
    method: "POST",
    workspaceId: options.workspaceId,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sha256, ...(options.bundle ? { bundle: options.bundle } : {}) }),
  });
}

export async function uninstallSkillBundle(source: SkillBundleSource, id: string, workspaceId?: string): Promise<void> {
  await request(`/bundles/${source}/${encodeURIComponent(id)}/install`, { method: "DELETE", workspaceId });
}

export function previewSkillArchive(file: Blob, workspaceId?: string): Promise<SkillBundleUploadPreview> {
  if (file.size > SKILL_MARKETPLACE_LIMITS.maxZipBytes) {
    return Promise.reject(new SkillMarketplaceError(MESSAGES.archive_too_large!, 413));
  }
  return request<SkillBundleUploadPreview>("/uploads/preview", {
    method: "POST", workspaceId, headers: { "Content-Type": "application/zip" }, body: file,
  });
}

export function previewSkillMarkdown(skillMd: string, workspaceId?: string): Promise<SkillBundleUploadPreview> {
  return request<SkillBundleUploadPreview>("/uploads/preview", {
    method: "POST", workspaceId, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ skillMd }),
  });
}

/** Download a bundle archive; the installed copy when there is one, else the catalog copy. */
export async function downloadSkillBundle(source: SkillBundleSource, id: string, workspaceId?: string): Promise<void> {
  const response = await fetch(`${BASE}/bundles/${source}/${encodeURIComponent(id)}/export`, {
    credentials: "same-origin", cache: "no-store", headers: teamWorkspaceHeaders(workspaceId),
  });
  if (!response.ok) throw new SkillMarketplaceError(`Export failed (${response.status}).`, response.status);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${id}.zip`;
  anchor.click();
  URL.revokeObjectURL(url);
}
