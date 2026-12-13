import type { SkillBundle, SkillBundleInstallState, SkillBundleSource } from "@shiba/shared";
import type { AuditEnv } from "../audit.js";
import { randomHex } from "../mailbox-store.js";
import { getSkill, type SkillRecord } from "../skills-store.js";
import { teamSkillWriteGuard, type SkillMutationOptions } from "../team-skill-grant.js";
import type { ParsedSkillBundle } from "./bundles.js";
import { renderSkillMarkdown } from "./skill-md.js";

/**
 * Marketplace installs. A bundle install writes one skill per SKILL.md in the
 * `review` state of the skills store: the installer (an owner or admin in a
 * team workspace) has seen the exact text and pinned its checksum, but nothing
 * is active until someone with that authority activates each skill through the
 * existing review/activate path. An update writes a new reviewed version and
 * leaves the previously active version pinned until it is activated again.
 */
export interface BundleManifestSkill {
  slug: string;
  skillId: string;
  name: string;
  description: string;
}

export interface BundleManifest {
  name: string;
  summary: string;
  author: string;
  tags: string[];
  requiredIntegrations: string[];
  riskNotes: string[];
  skills: BundleManifestSkill[];
}

export interface BundleInstallRow {
  source: SkillBundleSource;
  bundleId: string;
  version: string;
  checksum: string;
  manifest: BundleManifest;
  installedAt: number;
  updatedAt: number;
}

export interface BundleInstallOptions extends SkillMutationOptions {
  sourceUrlFor?: (slug: string) => string | undefined;
}

const COLUMNS = "source, bundle_id, bundle_version, checksum, manifest_json, installed_at, updated_at";

function rowFromRecord(row: Record<string, unknown>): BundleInstallRow | null {
  const source = row.source;
  if ((source !== "local" && source !== "remote" && source !== "upload") || typeof row.bundle_id !== "string" ||
      typeof row.bundle_version !== "string" || typeof row.checksum !== "string" || typeof row.manifest_json !== "string") return null;
  let manifest: BundleManifest;
  try { manifest = JSON.parse(row.manifest_json) as BundleManifest; } catch { return null; }
  if (!manifest || !Array.isArray(manifest.skills)) return null;
  return {
    source,
    bundleId: row.bundle_id,
    version: row.bundle_version,
    checksum: row.checksum,
    manifest,
    installedAt: Number(row.installed_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function getBundleInstall(env: AuditEnv, orgId: string, ownerId: string, source: SkillBundleSource, bundleId: string): Promise<BundleInstallRow | null> {
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT ${COLUMNS} FROM skill_bundle_installs WHERE org_id = ? AND installed_by = ? AND source = ? AND bundle_id = ?`,
  ).bind(orgId, ownerId, source, bundleId).first();
  return row ? rowFromRecord(row as Record<string, unknown>) : null;
}

export async function listBundleInstalls(env: AuditEnv, orgId: string, ownerId: string): Promise<BundleInstallRow[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT ${COLUMNS} FROM skill_bundle_installs WHERE org_id = ? AND installed_by = ? ORDER BY updated_at DESC LIMIT 200`,
  ).bind(orgId, ownerId).all();
  return (rows.results ?? []).map((row) => rowFromRecord(row as Record<string, unknown>)).filter((row): row is BundleInstallRow => row !== null);
}

async function installedSkills(env: AuditEnv, orgId: string, ownerId: string, row: BundleInstallRow): Promise<Map<string, SkillRecord>> {
  const skills = new Map<string, SkillRecord>();
  for (const entry of row.manifest.skills) {
    const skill = await getSkill(env, orgId, ownerId, entry.skillId);
    if (skill) skills.set(entry.slug, skill);
  }
  return skills;
}

export async function bundleInstallState(env: AuditEnv, orgId: string, ownerId: string, row: BundleInstallRow): Promise<SkillBundleInstallState> {
  const skills = await installedSkills(env, orgId, ownerId, row);
  return {
    version: row.version,
    sha256: row.checksum,
    installedAt: row.installedAt,
    updatedAt: row.updatedAt,
    skills: row.manifest.skills.flatMap((entry) => {
      const skill = skills.get(entry.slug);
      return skill ? [{
        slug: entry.slug,
        skillId: skill.id,
        status: skill.status,
        version: skill.version,
        ...(skill.activeVersion !== undefined ? { activeVersion: skill.activeVersion } : {}),
      }] : [];
    }),
  };
}

/** Latest stored text of each installed, not disabled skill, keyed by bundle slug. */
export async function installedBundleContents(env: AuditEnv, orgId: string, ownerId: string, row: BundleInstallRow): Promise<Map<string, { name: string; instructions: string }>> {
  const contents = new Map<string, { name: string; instructions: string }>();
  for (const [slug, skill] of await installedSkills(env, orgId, ownerId, row)) {
    if (skill.status !== "disabled") contents.set(slug, { name: skill.content.name, instructions: skill.content.instructions });
  }
  return contents;
}

/** Rebuild a bundle from what is installed now, for export. */
export async function exportInstalledBundle(env: AuditEnv, orgId: string, ownerId: string, row: BundleInstallRow): Promise<SkillBundle | null> {
  const contents = await installedBundleContents(env, orgId, ownerId, row);
  const skills = row.manifest.skills.flatMap((entry) => {
    const current = contents.get(entry.slug);
    return current ? [{ slug: entry.slug, skillMd: renderSkillMarkdown({ name: current.name, description: entry.description, instructions: current.instructions }) }] : [];
  });
  if (skills.length === 0) return null;
  const { skills: _manifestSkills, ...metadata } = row.manifest;
  return { id: row.bundleId, version: row.version, ...metadata, skills };
}

async function asConflict(env: AuditEnv, error: unknown, options: SkillMutationOptions): Promise<Error> {
  const grant = options.teamGrant;
  if (grant) {
    const current = await env.AGENT_AUDIT.prepare(
      `SELECT 1 AS current FROM team_workspace_memberships
       WHERE workspace_id = ? AND user_id = ? AND status = 'active' AND role = ? AND version = ?`,
    ).bind(grant.workspaceId, grant.userId, grant.role, grant.version).first();
    if (!current) return new Error("workspace_authority_changed");
  }
  if (error instanceof Error && /constraint|interrupted/i.test(error.message)) return new Error("skill_bundle_conflict");
  return error instanceof Error ? error : new Error("skill_bundle_conflict");
}

export interface BundleInstallResult {
  created: boolean;
  updated: boolean;
  row: BundleInstallRow;
}

/**
 * Install or update a parsed bundle. Callers must already have verified that
 * `parsed.sha256` is the checksum the reviewer approved.
 */
export async function installSkillBundle(
  env: AuditEnv,
  orgId: string,
  ownerId: string,
  source: SkillBundleSource,
  parsed: ParsedSkillBundle,
  options: BundleInstallOptions = {},
  now = Date.now(),
): Promise<BundleInstallResult> {
  const guard = teamSkillWriteGuard(orgId, ownerId, options.teamGrant);
  const existing = await getBundleInstall(env, orgId, ownerId, source, parsed.bundle.id);
  const current = existing ? await installedSkills(env, orgId, ownerId, existing) : new Map<string, SkillRecord>();
  const live = new Map([...current].filter(([, skill]) => skill.status !== "disabled"));
  if (existing && existing.checksum === parsed.sha256 && existing.manifest.skills.every((entry) => live.has(entry.slug))) {
    return { created: false, updated: false, row: existing };
  }

  const db = env.AGENT_AUDIT;
  const statements: D1PreparedStatement[] = [];
  const manifestSkills: BundleManifestSkill[] = [];
  for (const skill of parsed.skills) {
    const sourceUrl = options.sourceUrlFor?.(skill.slug) ?? null;
    const previous = live.get(skill.slug);
    if (previous) {
      manifestSkills.push({ slug: skill.slug, skillId: previous.id, name: skill.name, description: skill.description });
      if (previous.content.name === skill.name && previous.content.instructions === skill.instructions) continue;
      const next = previous.version + 1;
      statements.push(
        db.prepare(
          `UPDATE skills SET version = ?, status = CASE WHEN status = 'active' AND active_version IS NOT NULL THEN 'active' ELSE 'review' END,
           reviewed_version = ?, reviewed_instructions = ?, updated_at = ?
           WHERE id = ? AND org_id = ? AND owner_id = ? AND version = ? AND status <> 'disabled'${guard.sql}`,
        ).bind(next, next, skill.instructions, now, previous.id, orgId, ownerId, previous.version, ...guard.values),
        // A lost compare-and-set leaves changes() = 0, so the NOT NULL version fails and the batch rolls back.
        db.prepare(
          `INSERT INTO skill_versions (skill_id, org_id, owner_id, version, name, instructions, source_url, created_at)
           SELECT ?, ?, ?, ? * NULLIF(changes(), 0), ?, ?, ?, ?`,
        ).bind(previous.id, orgId, ownerId, next, skill.name, skill.instructions, sourceUrl, now),
      );
      continue;
    }
    const id = `skill-${randomHex(12)}`;
    manifestSkills.push({ slug: skill.slug, skillId: id, name: skill.name, description: skill.description });
    statements.push(
      db.prepare(
        `INSERT INTO skills (id, org_id, owner_id, version, status, reviewed_version, reviewed_instructions, created_at, updated_at)
         SELECT ?, ?, ?, 1, 'review', 1, ?, ?, ? WHERE 1 = 1${guard.sql}`,
      ).bind(id, orgId, ownerId, skill.instructions, now, now, ...guard.values),
      db.prepare(
        `INSERT INTO skill_versions (skill_id, org_id, owner_id, version, name, instructions, source_url, created_at)
         SELECT ?, ?, ?, 1 * NULLIF(changes(), 0), ?, ?, ?, ?`,
      ).bind(id, orgId, ownerId, skill.name, skill.instructions, sourceUrl, now),
    );
  }
  const kept = new Set(parsed.skills.map((skill) => skill.slug));
  for (const [slug, skill] of live) {
    if (kept.has(slug)) continue;
    statements.push(db.prepare(
      `UPDATE skills SET status = 'disabled', active_version = NULL, updated_at = ?
       WHERE id = ? AND org_id = ? AND owner_id = ?${guard.sql}`,
    ).bind(now, skill.id, orgId, ownerId, ...guard.values));
  }

  const { skills: _skills, id: bundleId, version, ...metadata } = parsed.bundle;
  const manifest: BundleManifest = { ...metadata, skills: manifestSkills };
  const manifestJson = JSON.stringify(manifest);
  statements.push(existing
    // Compare-and-set on the row: a concurrent writer turns checksum NULL and the batch rolls back.
    ? db.prepare(
      `INSERT INTO skill_bundle_installs (org_id, installed_by, source, bundle_id, bundle_version, checksum, manifest_json, installed_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE 1 = 1${guard.sql}
       ON CONFLICT (org_id, installed_by, source, bundle_id) DO UPDATE SET
         checksum = CASE WHEN skill_bundle_installs.checksum = ? AND skill_bundle_installs.updated_at = ? THEN excluded.checksum ELSE NULL END,
         bundle_version = excluded.bundle_version, manifest_json = excluded.manifest_json, updated_at = excluded.updated_at`,
    ).bind(orgId, ownerId, source, bundleId, version, parsed.sha256, manifestJson, now, now, ...guard.values, existing.checksum, existing.updatedAt)
    : db.prepare(
      `INSERT INTO skill_bundle_installs (org_id, installed_by, source, bundle_id, bundle_version, checksum, manifest_json, installed_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE 1 = 1${guard.sql}`,
    ).bind(orgId, ownerId, source, bundleId, version, parsed.sha256, manifestJson, now, now, ...guard.values));

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    throw await asConflict(env, error, options);
  }
  if (results.at(-1)?.meta.changes !== 1) throw await asConflict(env, new Error("skill_bundle_conflict"), options);
  const row = await getBundleInstall(env, orgId, ownerId, source, bundleId);
  if (!row) throw new Error("skill_bundle_conflict");
  return { created: !existing, updated: Boolean(existing), row };
}

/** Disable every skill the bundle installed and forget the install. */
export async function uninstallSkillBundle(
  env: AuditEnv,
  orgId: string,
  ownerId: string,
  source: SkillBundleSource,
  bundleId: string,
  options: SkillMutationOptions = {},
  now = Date.now(),
): Promise<boolean> {
  const guard = teamSkillWriteGuard(orgId, ownerId, options.teamGrant);
  const existing = await getBundleInstall(env, orgId, ownerId, source, bundleId);
  if (!existing) return false;
  const db = env.AGENT_AUDIT;
  const statements = existing.manifest.skills.map((entry) => db.prepare(
    `UPDATE skills SET status = 'disabled', active_version = NULL, updated_at = ?
     WHERE id = ? AND org_id = ? AND owner_id = ?${guard.sql}`,
  ).bind(now, entry.skillId, orgId, ownerId, ...guard.values));
  statements.push(db.prepare(
    `DELETE FROM skill_bundle_installs WHERE org_id = ? AND installed_by = ? AND source = ? AND bundle_id = ?${guard.sql}`,
  ).bind(orgId, ownerId, source, bundleId, ...guard.values));
  const results = await db.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) throw await asConflict(env, new Error("skill_bundle_conflict"), options);
  return true;
}
