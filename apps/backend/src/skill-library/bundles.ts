import {
  SkillBundleSchema,
  type SkillBundle,
  type SkillBundleDetail,
  type SkillBundleSkillChange,
  type SkillBundleSkillView,
  type SkillBundleSource,
  type SkillDiffLine,
} from "@shiba/shared";
import { getSkillLibraryRecords, type LibrarySkill } from "./index.js";
import { parseSkillMarkdown, renderSkillMarkdown, SkillMarkdownError } from "./skill-md.js";

/**
 * Skill bundles: the unit the marketplace lists, installs, updates and
 * exports. The built-in catalog is derived from the reviewed seed library, so
 * it ships with the Worker and needs no network access.
 */
export class SkillBundleError extends Error {}

export interface ParsedSkillBundle {
  bundle: SkillBundle;
  sha256: string;
  skills: SkillBundleSkillView[];
}

/**
 * Integrity checksum: SHA-256 (lowercase hex) of the UTF-8 encoding of
 * `JSON.stringify({ id, version, skills: skills.map(({ slug, skillMd }) => ({ slug, skillMd })) })`.
 * Remote catalogs publish it per bundle; installs pin the exact value the
 * reviewer saw.
 */
export async function skillBundleChecksum(bundle: Pick<SkillBundle, "id" | "version" | "skills">): Promise<string> {
  const canonical = JSON.stringify({
    id: bundle.id,
    version: bundle.version,
    skills: bundle.skills.map(({ slug, skillMd }) => ({ slug, skillMd })),
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Validate an untrusted bundle and parse every SKILL.md it carries. */
export async function parseSkillBundle(input: unknown): Promise<ParsedSkillBundle> {
  const parsed = SkillBundleSchema.safeParse(input);
  if (!parsed.success) throw new SkillBundleError("bundle_invalid");
  const bundle = parsed.data;
  const seen = new Set<string>();
  const skills: SkillBundleSkillView[] = [];
  for (const entry of bundle.skills) {
    if (seen.has(entry.slug)) throw new SkillBundleError("bundle_duplicate_skill");
    seen.add(entry.slug);
    try {
      const skill = parseSkillMarkdown(entry.skillMd);
      skills.push({ slug: entry.slug, ...skill, skillMd: entry.skillMd });
    } catch (error) {
      if (error instanceof SkillMarkdownError) throw new SkillBundleError(error.message);
      throw error;
    }
  }
  return { bundle, sha256: await skillBundleChecksum(bundle), skills };
}

interface LocalPack {
  id: string;
  name: string;
  summary: string;
  slugs: string[];
}

/** Multi-skill packs assembled from the seed library; every seed is also listed alone. */
const LOCAL_PACKS: readonly LocalPack[] = [
  {
    id: "engineering-review-pack",
    name: "Engineering review pack",
    summary: "Review, test-first, CI triage and dependency upgrade habits for coding employees.",
    slugs: ["pr-review-checklist", "write-tests-first", "fix-ci-failure", "dependency-upgrade"],
  },
  {
    id: "weekly-operations-pack",
    name: "Weekly operations pack",
    summary: "Inbox triage, meeting preparation and a weekly summary, all drafted for review.",
    slugs: ["inbox-triage", "meeting-brief", "weekly-work-summary"],
  },
  {
    id: "go-to-market-drafts-pack",
    name: "Go-to-market drafts pack",
    summary: "Campaign briefs, social copy and account briefs that stay drafts until a person approves.",
    slugs: ["marketing-campaign-brief", "social-post-drafts", "sales-account-brief"],
  },
];

/** Integrations a seed expects; informational only, installing connects nothing. */
const SEED_INTEGRATIONS: Readonly<Record<string, readonly string[]>> = {
  "pr-review-checklist": ["GitHub"],
  "fix-ci-failure": ["GitHub"],
  "inbox-triage": ["Email (Gmail or Outlook)"],
  "meeting-brief": ["Calendar", "Documents (optional)"],
  "document-research": ["Documents"],
  "task-planning": ["Project tracker (Linear or Jira)"],
  "weekly-work-summary": ["Project tracker or chat (optional)"],
  "social-post-drafts": ["Social accounts (optional)"],
  "sales-account-brief": ["CRM (optional)"],
};

const BASE_RISK_NOTE = "Instructions only: installing connects no app, grants no tool and starts no work.";

function seedRiskNotes(seed: LibrarySkill): string[] {
  const notes = [BASE_RISK_NOTE];
  if (SEED_INTEGRATIONS[seed.slug]) notes.push("Reads only resources you explicitly connect and grant; external actions still need exact-action approval.");
  return notes;
}

function seedSkill(seed: LibrarySkill): SkillBundle["skills"][number] {
  return { slug: seed.slug, skillMd: renderSkillMarkdown({ name: seed.name, description: seed.summary, instructions: seed.instructions }) };
}

function localBundles(): SkillBundle[] {
  const seeds = getSkillLibraryRecords();
  const bySlug = new Map(seeds.map((seed) => [seed.slug, seed]));
  const singles: SkillBundle[] = seeds.map((seed) => ({
    id: seed.slug,
    name: seed.name,
    summary: seed.summary,
    author: "Shiba",
    version: seed.version,
    tags: [...seed.tags],
    requiredIntegrations: [...(SEED_INTEGRATIONS[seed.slug] ?? [])],
    riskNotes: seedRiskNotes(seed),
    skills: [seedSkill(seed)],
  }));
  const packs: SkillBundle[] = LOCAL_PACKS.map((pack) => {
    const members = pack.slugs.map((slug) => bySlug.get(slug)).filter((seed): seed is LibrarySkill => seed !== undefined);
    return {
      id: pack.id,
      name: pack.name,
      summary: pack.summary,
      author: "Shiba",
      version: members.map((seed) => seed.version).sort().at(-1) ?? "1.0.0",
      tags: [...new Set(["pack", ...members.flatMap((seed) => seed.tags)])].slice(0, 12),
      requiredIntegrations: [...new Set(members.flatMap((seed) => SEED_INTEGRATIONS[seed.slug] ?? []))].slice(0, 12),
      riskNotes: [BASE_RISK_NOTE, "Each skill in the pack is reviewed and activated separately."],
      skills: members.map(seedSkill),
    };
  });
  return [...packs, ...singles];
}

let localCache: Promise<ParsedSkillBundle[]> | undefined;

/** The built-in catalog, parsed once per isolate. */
export function listLocalSkillBundles(): Promise<ParsedSkillBundle[]> {
  localCache ??= Promise.all(localBundles().map((bundle) => parseSkillBundle(bundle)));
  return localCache;
}

const MAX_DIFF_LINES = 2_000;

/** Line diff (longest common subsequence) from `before` to `after`. */
export function diffLines(before: string, after: string): SkillDiffLine[] {
  const a = before.split("\n"), b = after.split("\n");
  if (a.length + b.length > MAX_DIFF_LINES) {
    return [...a.map((text) => ({ op: "remove" as const, text })), ...b.map((text) => ({ op: "add" as const, text }))];
  }
  const width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const lines: SkillDiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { lines.push({ op: "same", text: a[i]! }); i++; j++; }
    else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) lines.push({ op: "remove", text: a[i++]! });
    else lines.push({ op: "add", text: b[j++]! });
  }
  while (i < a.length) lines.push({ op: "remove", text: a[i++]! });
  while (j < b.length) lines.push({ op: "add", text: b[j++]! });
  return lines;
}

/** Compare installed latest versions with a bundle's skills. */
export function bundleChanges(
  installed: ReadonlyMap<string, { name: string; instructions: string }>,
  skills: readonly SkillBundleSkillView[],
): SkillBundleSkillChange[] {
  const changes: SkillBundleSkillChange[] = [];
  for (const skill of skills) {
    const current = installed.get(skill.slug);
    if (!current) {
      changes.push({ slug: skill.slug, change: "added", name: skill.name, diff: diffLines("", skill.instructions) });
    } else if (current.name === skill.name && current.instructions === skill.instructions) {
      changes.push({ slug: skill.slug, change: "unchanged", name: skill.name });
    } else {
      const before = `# ${current.name}\n\n${current.instructions}`, after = `# ${skill.name}\n\n${skill.instructions}`;
      changes.push({ slug: skill.slug, change: "changed", name: skill.name, diff: diffLines(before, after) });
    }
  }
  const slugs = new Set(skills.map((skill) => skill.slug));
  for (const [slug, current] of installed) {
    if (!slugs.has(slug)) changes.push({ slug, change: "removed", name: current.name, diff: diffLines(current.instructions, "") });
  }
  return changes;
}

export function bundleDetail(parsed: ParsedSkillBundle, source: SkillBundleSource): SkillBundleDetail {
  const { skills: _skills, ...metadata } = parsed.bundle;
  return { ...metadata, source, sha256: parsed.sha256, skills: parsed.skills, updateAvailable: false };
}
