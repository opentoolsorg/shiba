import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { SKILL_BUNDLE_FORMAT, SKILL_MARKETPLACE_LIMITS, SkillBundleMetadataSchema, type SkillBundle } from "@shiba/shared";
import { SkillBundleError } from "./bundles.js";
import { isPlainText, normalizeNewlines, parseSkillMarkdown, skillSlug, SkillMarkdownError } from "./skill-md.js";

/**
 * Skill folder archives. Reading is bounded before anything is inflated: entry
 * count, declared sizes and the compressed total are checked first, then every
 * entry must decode as UTF-8 text. Only SKILL.md documents (and an optional
 * bundle.json) are used; other text files are reported and dropped, never
 * stored or executed.
 */
const SYMLINK_TYPE = 0xa;
const decoder = () => new TextDecoder("utf-8", { fatal: true });

export interface SkillArchiveContents {
  bundle: SkillBundle;
  ignoredFiles: string[];
}

function assertSafePath(name: string): void {
  if (!name || name.length > 200 || name.startsWith("/") || name.includes("\\") || name.includes("\0") ||
      /^[A-Za-z]:/.test(name) || name.split("/").some((part) => part === "..")) {
    throw new SkillBundleError("archive_path_invalid");
  }
}

function decodeText(bytes: Uint8Array): string {
  let text: string;
  try { text = decoder().decode(bytes); } catch { throw new SkillBundleError("archive_file_not_text"); }
  if (!isPlainText(text)) throw new SkillBundleError("archive_file_not_text");
  return normalizeNewlines(text).replace(/^﻿/, "");
}

function unzipBounded(bytes: Uint8Array): Map<string, string> {
  if (bytes.byteLength > SKILL_MARKETPLACE_LIMITS.maxZipBytes) throw new SkillBundleError("archive_too_large");
  let files = 0, declaredTotal = 0;
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, {
      filter(file) {
        if (file.name.endsWith("/")) return false;
        assertSafePath(file.name);
        if (file.attrs >>> 28 === SYMLINK_TYPE) throw new SkillBundleError("archive_link_rejected");
        files += 1;
        declaredTotal += file.originalSize;
        if (files > SKILL_MARKETPLACE_LIMITS.maxZipFiles) throw new SkillBundleError("archive_too_many_files");
        if (file.originalSize > SKILL_MARKETPLACE_LIMITS.maxFileBytes) throw new SkillBundleError("archive_file_too_large");
        if (declaredTotal > SKILL_MARKETPLACE_LIMITS.maxTotalBytes) throw new SkillBundleError("archive_too_large");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof SkillBundleError) throw error;
    throw new SkillBundleError("archive_invalid");
  }
  const contents = new Map<string, string>();
  let total = 0;
  for (const [name, data] of Object.entries(raw)) {
    total += data.byteLength;
    if (data.byteLength > SKILL_MARKETPLACE_LIMITS.maxFileBytes || total > SKILL_MARKETPLACE_LIMITS.maxTotalBytes) {
      throw new SkillBundleError("archive_too_large");
    }
    contents.set(name, decodeText(data));
  }
  if (contents.size === 0) throw new SkillBundleError("archive_empty");
  return contents;
}

/** Strip one wrapping folder, as produced by zipping a directory. */
function unwrap(files: Map<string, string>): { files: Map<string, string>; folder?: string } {
  const names = [...files.keys()];
  const first = names[0]!.split("/")[0]!;
  if (!names.every((name) => name.startsWith(`${first}/`))) return { files };
  return { files: new Map(names.map((name) => [name.slice(first.length + 1), files.get(name)!])), folder: first };
}

/** Read an uploaded archive into an unvalidated bundle; callers run parseSkillBundle on the result. */
export function readSkillBundleArchive(bytes: Uint8Array): SkillArchiveContents {
  const { files, folder } = unwrap(unzipBounded(bytes));
  const ignoredFiles: string[] = [];
  const skills: SkillBundle["skills"] = [];
  let metadata: Record<string, unknown> = {};
  const rootSkill = files.get("SKILL.md");
  for (const [name, text] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const parts = name.split("/");
    if (name === "bundle.json") {
      try { metadata = JSON.parse(text) as Record<string, unknown>; } catch { throw new SkillBundleError("bundle_json_invalid"); }
      if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) throw new SkillBundleError("bundle_json_invalid");
      continue;
    }
    if (name === "SKILL.md") continue;
    if (!rootSkill && parts.length === 2 && parts[1] === "SKILL.md") {
      const slug = skillSlug(parts[0]!);
      if (!slug) throw new SkillBundleError("archive_skill_folder_invalid");
      skills.push({ slug, skillMd: text });
      continue;
    }
    ignoredFiles.push(name);
  }
  if (rootSkill) {
    const parsed = parseOrThrow(rootSkill);
    const slug = skillSlug(folder ?? parsed.name) ?? skillSlug(parsed.name);
    if (!slug) throw new SkillBundleError("archive_skill_folder_invalid");
    skills.unshift({ slug, skillMd: rootSkill });
  }
  if (skills.length === 0) throw new SkillBundleError("archive_has_no_skills");
  if (skills.length > SKILL_MARKETPLACE_LIMITS.maxSkillsPerBundle) throw new SkillBundleError("archive_too_many_skills");
  return { bundle: bundleFromParts(metadata, skills, folder), ignoredFiles };
}

function parseOrThrow(skillMd: string) {
  try { return parseSkillMarkdown(skillMd); } catch (error) {
    if (error instanceof SkillMarkdownError) throw new SkillBundleError(error.message);
    throw error;
  }
}

/** Fill metadata a bare folder or pasted SKILL.md does not carry. */
export function bundleFromParts(metadata: Record<string, unknown>, skills: SkillBundle["skills"], folder?: string): SkillBundle {
  const first = parseOrThrow(skills[0]!.skillMd);
  const defaults = {
    id: skillSlug(folder ?? first.name) ?? skills[0]!.slug,
    name: first.name,
    summary: first.description || `Uploaded bundle with ${skills.length} skill${skills.length === 1 ? "" : "s"}.`,
    author: "Uploaded by you",
    version: "1.0.0",
    tags: [],
    requiredIntegrations: [],
    riskNotes: [],
  };
  const merged = SkillBundleMetadataSchema.safeParse({ ...defaults, ...pickMetadata(metadata) });
  if (!merged.success) throw new SkillBundleError("bundle_json_invalid");
  return { ...merged.data, skills };
}

function pickMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  const keys = ["id", "name", "summary", "author", "version", "tags", "requiredIntegrations", "riskNotes"] as const;
  return Object.fromEntries(keys.filter((key) => metadata[key] !== undefined).map((key) => [key, metadata[key]]));
}

/** A pasted SKILL.md becomes a one-skill bundle. */
export function bundleFromSkillMarkdown(skillMd: string): SkillBundle {
  const text = normalizeNewlines(skillMd);
  const parsed = parseOrThrow(text);
  const slug = skillSlug(parsed.name);
  if (!slug) throw new SkillBundleError("skill_name_invalid");
  return bundleFromParts({}, [{ slug, skillMd: text }]);
}

/** Export a bundle in the same layout uploads accept. */
export function writeSkillBundleArchive(bundle: SkillBundle): Uint8Array {
  const { skills, ...metadata } = bundle;
  const files: Zippable = {
    "bundle.json": strToU8(`${JSON.stringify({ format: SKILL_BUNDLE_FORMAT, ...metadata }, null, 2)}\n`),
  };
  for (const skill of skills) files[`${skill.slug}/SKILL.md`] = strToU8(skill.skillMd);
  return zipSync({ [bundle.id]: files }, { level: 6, mtime: new Date("2026-01-01T00:00:00Z") });
}
