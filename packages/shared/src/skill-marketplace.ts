import { z } from "zod";

/**
 * Worker ↔ dashboard contract for the skills marketplace. A bundle is one or
 * more SKILL.md documents plus descriptive metadata. Bundles are instructional
 * text only: installing one creates skills that wait for an owner or admin to
 * activate them, and never connects an app, grants a tool or starts a run.
 */

/** Limits both the Worker and the dashboard enforce. */
export const SKILL_MARKETPLACE_LIMITS = {
  /** Compressed upload size for a skill folder archive. */
  maxZipBytes: 512 * 1024,
  /** Entries in an uploaded archive, directories excluded. */
  maxZipFiles: 40,
  /** Uncompressed size of any one archive entry. */
  maxFileBytes: 64 * 1024,
  /** Uncompressed size of every archive entry together. */
  maxTotalBytes: 1024 * 1024,
  /** Skills in one bundle. */
  maxSkillsPerBundle: 10,
  /** Characters in one SKILL.md document, frontmatter included. */
  maxSkillMarkdownChars: 20_000,
  /** Characters of instructions stored per skill (the skills store limit). */
  maxInstructionChars: 16_000,
  /** Bytes read from an operator-configured remote catalog index. */
  maxCatalogBytes: 512 * 1024,
  /** Bundles accepted from one remote catalog index. */
  maxCatalogBundles: 100,
} as const;

export const SKILL_BUNDLE_SOURCES = ["local", "remote", "upload"] as const;
export type SkillBundleSource = (typeof SKILL_BUNDLE_SOURCES)[number];

export const SKILL_CATALOG_FORMAT = "shiba.skill-catalog.v1";
export const SKILL_BUNDLE_FORMAT = "shiba.skill-bundle.v1";

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const shortText = (max: number) => z.string().trim().min(1).max(max);

export const SkillBundleSkillSchema = z.object({
  slug,
  /** The full SKILL.md document: optional `---` frontmatter with name and description, then instructions. */
  skillMd: z.string().min(1).max(SKILL_MARKETPLACE_LIMITS.maxSkillMarkdownChars),
}).strict();

/** Metadata shared by a catalog entry, a bundle.json file and an upload preview. */
export const SkillBundleMetadataSchema = z.object({
  id: slug,
  name: shortText(100),
  summary: shortText(500),
  author: shortText(100),
  version: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  tags: z.array(shortText(40)).max(12).default([]),
  requiredIntegrations: z.array(shortText(80)).max(12).default([]),
  riskNotes: z.array(shortText(300)).max(12).default([]),
});

export const SkillBundleSchema = SkillBundleMetadataSchema.extend({
  skills: z.array(SkillBundleSkillSchema).min(1).max(SKILL_MARKETPLACE_LIMITS.maxSkillsPerBundle),
}).strict();

/** One bundle inside a remote catalog index; `sha256` is verified by the Worker. */
export const RemoteSkillBundleSchema = SkillBundleSchema.extend({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type SkillBundle = z.infer<typeof SkillBundleSchema>;
export type SkillBundleMetadata = z.infer<typeof SkillBundleMetadataSchema>;

/** A parsed skill, as the dashboard shows it before install. */
export interface SkillBundleSkillView {
  slug: string;
  name: string;
  description: string;
  instructions: string;
  skillMd: string;
}

export interface SkillBundleInstalledSkill {
  slug: string;
  skillId: string;
  status: "draft" | "review" | "active" | "disabled";
  version: number;
  activeVersion?: number;
}

export interface SkillBundleInstallState {
  version: string;
  sha256: string;
  installedAt: number;
  updatedAt: number;
  skills: SkillBundleInstalledSkill[];
}

export interface SkillBundleSummary extends SkillBundleMetadata {
  source: SkillBundleSource;
  sha256: string;
  skills: Array<{ slug: string; name: string; description: string }>;
  installed?: SkillBundleInstallState;
  updateAvailable: boolean;
}

export type SkillDiffLine = { op: "same" | "add" | "remove"; text: string };

export interface SkillBundleSkillChange {
  slug: string;
  change: "added" | "removed" | "changed" | "unchanged";
  name: string;
  /** Line diff from the installed latest version to the bundle's text; omitted when unchanged. */
  diff?: SkillDiffLine[];
}

export interface SkillBundleDetail extends Omit<SkillBundleSummary, "skills"> {
  skills: SkillBundleSkillView[];
  /** Present when an installed copy differs from this bundle. */
  changes?: SkillBundleSkillChange[];
}

export interface SkillCatalogRemoteStatus {
  /** False unless SHIBA_SKILLS_MARKETPLACE=1 and a catalog URL is configured. */
  enabled: boolean;
  status: "disabled" | "ok" | "error";
  /** Host of the configured catalog, for display only. */
  host?: string;
  error?: string;
  /** Bundles the Worker refused, for example on a checksum mismatch. */
  rejected: Array<{ id?: string; reason: string }>;
}

export interface SkillCatalogResponse {
  ok: true;
  bundles: SkillBundleSummary[];
  /** Installed bundles that no catalog lists, such as uploads. */
  installedOnly: Array<SkillBundleMetadata & { source: SkillBundleSource; installed: SkillBundleInstallState }>;
  remote: SkillCatalogRemoteStatus;
}

export interface SkillBundleUploadPreview {
  ok: true;
  bundle: SkillBundle;
  detail: SkillBundleDetail;
  /** Archive files that were read as text but are not installed (only SKILL.md instructions are). */
  ignoredFiles: string[];
}

export interface SkillBundleInstallResponse {
  ok: true;
  source: SkillBundleSource;
  id: string;
  created: boolean;
  updated: boolean;
  installed: SkillBundleInstallState;
}
