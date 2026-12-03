import type { AuditEnv } from "../audit.js";
import { getLibrarySkill, type LibrarySkill } from "./index.js";
import { deleteSkillInstall, getSkillInstall } from "../skill-library-store.js";
import { disableSkill, getSkill, type SkillStatus } from "../skills-store.js";
import { randomHex } from "../mailbox-store.js";
import { teamSkillWriteGuard, type SkillMutationOptions } from "../team-skill-grant.js";

type InstallResult = { skillId: string; status: SkillStatus; created: boolean; updated?: boolean };

async function asInstallConflict(
  env: AuditEnv,
  error: unknown,
  options: SkillMutationOptions,
): Promise<unknown> {
  if (!(error instanceof Error) || !/constraint failed|interrupted/i.test(error.message)) return error;
  const grant = options.teamGrant;
  if (grant) {
    const current = await env.AGENT_AUDIT.prepare(
      `SELECT 1 AS current FROM team_workspace_memberships
       WHERE workspace_id = ? AND user_id = ? AND status = 'active' AND role = ? AND version = ?`,
    ).bind(grant.workspaceId, grant.userId, grant.role, grant.version).first();
    if (!current) return new Error("workspace_authority_changed");
  }
  return new Error("skill_install_conflict");
}


export async function installLibrarySkill(
  env: AuditEnv,
  orgId: string,
  ownerId: string,
  slug: string,
  options: SkillMutationOptions = {},
): Promise<InstallResult> {
  const definition = getLibrarySkill(slug);
  if (!definition) throw new Error("unknown_slug");
  return installSkillDefinition(env, orgId, ownerId, definition, options);
}

/** Shared owner-scoped CAS installation for trusted built-in catalog definitions. */
export async function installSkillDefinition(
  env: AuditEnv,
  orgId: string,
  ownerId: string,
  definition: Pick<LibrarySkill, "slug" | "name" | "version" | "instructions" | "sourceUrl">,
  options: SkillMutationOptions = {},
): Promise<InstallResult> {
  teamSkillWriteGuard(orgId, ownerId, options.teamGrant);
  const slug = definition.slug;

  const existing = await getSkillInstall(env, orgId, ownerId, slug);
  if (existing) {
    const skill = await getSkill(env, orgId, ownerId, existing.skillId);
    if (skill && skill.status !== "disabled") {
      if (existing.libraryVersion === definition.version) {
        return { skillId: existing.skillId, status: skill.status, created: false };
      }
      const now = Date.now();
      const next = skill.version + 1;
      const guard = teamSkillWriteGuard(orgId, ownerId, options.teamGrant);
      let changes: Awaited<ReturnType<typeof env.AGENT_AUDIT.batch>>;
      try {
        changes = await env.AGENT_AUDIT.batch([
        env.AGENT_AUDIT.prepare(
          `UPDATE skills SET version = ?, status = CASE WHEN status = 'active' AND active_version IS NOT NULL THEN 'active' ELSE 'draft' END,
           reviewed_version = NULL, reviewed_instructions = NULL, updated_at = ?
           WHERE id = ? AND org_id = ? AND owner_id = ? AND version = ?${guard.sql}`,
        ).bind(next, now, skill.id, orgId, ownerId, skill.version, ...guard.values),
        env.AGENT_AUDIT.prepare(
          `UPDATE skill_installs SET library_version = ?, installed_at = ?
           WHERE org_id = ? AND installed_by = ? AND library_slug = ? AND skill_id = ? AND NULLIF(changes(), 0) IS NOT NULL${guard.sql}`,
        ).bind(definition.version, now, orgId, ownerId, slug, existing.skillId, ...guard.values),
        env.AGENT_AUDIT.prepare(
          `INSERT INTO skill_versions (skill_id, org_id, owner_id, version, name, instructions, source_url, created_at)
           SELECT ?, ?, ?, ? * NULLIF(changes(), 0), ?, ?, ?, ?`,
        ).bind(skill.id, orgId, ownerId, next, definition.name, definition.instructions, definition.sourceUrl ?? null, now),
        ]);
      } catch (error) {
        throw await asInstallConflict(env, error, options);
      }
      if (changes.some((result) => result.meta.changes !== 1)) throw new Error("skill_install_conflict");
      const updated = await getSkill(env, orgId, ownerId, skill.id);
      if (!updated) throw new Error("skill_install_conflict");
      return { skillId: skill.id, status: updated.status, created: false, updated: true };
    }
  }

  const now = Date.now();
  const guard = teamSkillWriteGuard(orgId, ownerId, options.teamGrant);
  const id = `skill-${randomHex(12)}`;
  const installWrite = existing
    ? env.AGENT_AUDIT.prepare(
      `UPDATE skill_installs SET library_version = ?, skill_id = ?, installed_at = ?
       WHERE org_id = ? AND installed_by = ? AND library_slug = ? AND skill_id = ? AND NULLIF(changes(), 0) IS NOT NULL${guard.sql}`,
    ).bind(definition.version, id, now, orgId, ownerId, slug, existing.skillId, ...guard.values)
    : env.AGENT_AUDIT.prepare(
      `INSERT INTO skill_installs (org_id, library_slug, library_version, skill_id, installed_by, installed_at)
       SELECT ?, ?, ?, ?, ?, ? WHERE NULLIF(changes(), 0) IS NOT NULL${guard.sql}`,
    ).bind(orgId, slug, definition.version, id, ownerId, now, ...guard.values);
  try {
    const changes = await env.AGENT_AUDIT.batch([
      env.AGENT_AUDIT.prepare(
        `INSERT INTO skills (id, org_id, owner_id, version, status, created_at, updated_at)
         SELECT ?, ?, ?, 1, 'draft', ?, ? WHERE 1 = 1${guard.sql}`,
      ).bind(id, orgId, ownerId, now, now, ...guard.values),
      installWrite,
      env.AGENT_AUDIT.prepare(
        `INSERT INTO skill_versions (skill_id, org_id, owner_id, version, name, instructions, source_url, created_at)
         SELECT ?, ?, ?, 1 * NULLIF(changes(), 0), ?, ?, ?, ?`,
      ).bind(id, orgId, ownerId, definition.name, definition.instructions, definition.sourceUrl ?? null, now),
    ]);
    if (changes.some((result) => result.meta.changes !== 1)) throw new Error("skill_install_conflict");
    return { skillId: id, status: "draft", created: true };
  } catch (error) {
    const winner = await getSkillInstall(env, orgId, ownerId, slug);
    if (!winner) throw await asInstallConflict(env, error, options);
    const skill = await getSkill(env, orgId, ownerId, winner.skillId);
    if (!skill) throw error;
    return { skillId: winner.skillId, status: skill.status, created: false };
  }

}

export async function uninstallLibrarySkill(
  env: AuditEnv,
  orgId: string,
  ownerId: string,
  slug: string,
  options: SkillMutationOptions = {},
): Promise<boolean> {
  teamSkillWriteGuard(orgId, ownerId, options.teamGrant);
  const install = await getSkillInstall(env, orgId, ownerId, slug);
  if (!install) return false;
  await disableSkill(env, orgId, ownerId, install.skillId, Date.now(), options);
  return deleteSkillInstall(env, orgId, ownerId, slug, options);
}
