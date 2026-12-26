import type { CustomAgentConfig, CustomAgentRecord, EmployeeVersion } from "@shiba/shared";
import { sanitizeCustomAgentSlug } from "@shiba/shared";
import { randomHex } from "./mailbox-store.js";
import type { AuditEnv } from "./audit.js";

export interface CustomAgentWriteGuard {
  where: string;
  values: (string | number)[];
}

export class CustomAgentWriteConflict extends Error {
  constructor() {
    super("Version conflict — reload and retry.");
  }
}

function rowToRecord(row: Record<string, unknown>): CustomAgentRecord | null {
  try {
    const config = JSON.parse(String(row.config_json)) as CustomAgentConfig;
    return {
      id: String(row.id),
      orgId: String(row.org_id),
      slug: String(row.slug),
      version: Number(row.version),
      config,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      ...(row.archived_at != null ? { archivedAt: Number(row.archived_at) } : {}),
      ...(row.deleted_at != null ? { deletedAt: Number(row.deleted_at) } : {}),
    };
  } catch {
    return null;
  }
}

export async function listCustomAgents(
  env: AuditEnv,
  orgId: string,
  options?: { archived?: boolean; deleted?: boolean },
): Promise<CustomAgentRecord[]> {
  const filter = options?.deleted
    ? "deleted_at IS NOT NULL"
    : `deleted_at IS NULL AND archived_at IS ${options?.archived ? "NOT " : ""}NULL`;
  const result = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM org_custom_agents WHERE org_id = ? AND ${filter} ORDER BY updated_at DESC`,
  )
    .bind(orgId)
    .all();
  return (result.results ?? [])
    .map((row) => rowToRecord(row as Record<string, unknown>))
    .filter((r): r is CustomAgentRecord => r !== null);
}

export async function getCustomAgentById(
  env: AuditEnv,
  orgId: string,
  id: string,
  options?: { includeArchived?: boolean },
): Promise<CustomAgentRecord | null> {
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM org_custom_agents WHERE org_id = ? AND id = ? AND deleted_at IS NULL${options?.includeArchived ? "" : " AND archived_at IS NULL"}`,
  )
    .bind(orgId, id)
    .first();
  return row ? rowToRecord(row as Record<string, unknown>) : null;
}

/** Resolve a saved, immutable profile version while the profile is available. */
export async function getCustomAgentVersion(
  env: AuditEnv,
  orgId: string,
  id: string,
  version: number,
): Promise<CustomAgentRecord | null> {
  const current = await getCustomAgentById(env, orgId, id);
  if (!current || !Number.isSafeInteger(version) || version < 1) return null;
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT config_json,saved_at FROM org_custom_agent_versions WHERE org_id=? AND agent_id=? AND version=?`,
  ).bind(orgId, id, version).first<Record<string, unknown>>();
  if (!row) return null;
  try {
    return {
      ...current,
      version,
      config: JSON.parse(String(row.config_json)) as CustomAgentRecord["config"],
      updatedAt: Number(row.saved_at),
    };
  } catch {
    return null;
  }
}

const VERSION_LIST_LIMIT = 30;

/** The words of the newest saved versions, or null when there is no such employee. Settings such as an email address stay out. */
export async function listCustomAgentVersions(env: AuditEnv, orgId: string, id: string): Promise<EmployeeVersion[] | null> {
  if (!(await getCustomAgentById(env, orgId, id, { includeArchived: true }))) return null;
  const { results } = await env.AGENT_AUDIT.prepare(
    `SELECT version,config_json,saved_at FROM org_custom_agent_versions WHERE org_id=? AND agent_id=? ORDER BY version DESC LIMIT ?`,
  ).bind(orgId, id, VERSION_LIST_LIMIT).all<{ version: number; config_json: string; saved_at: number }>();
  return results.flatMap((row): EmployeeVersion[] => {
    try {
      const config = JSON.parse(row.config_json) as CustomAgentConfig;
      return [{
        version: row.version,
        savedAt: row.saved_at,
        name: config.name,
        title: config.title ?? null,
        instructions: config.instructions,
        responseStyle: config.responseStyle ?? null,
        expectedDeliverables: [...(config.expectedDeliverables ?? [])],
      }];
    } catch {
      return [];
    }
  });
}

export async function getCustomAgentBySlug(
  env: AuditEnv,
  orgId: string,
  slug: string,
): Promise<CustomAgentRecord | null> {
  const clean = sanitizeCustomAgentSlug(slug);
  if (!clean) return null;
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM org_custom_agents WHERE org_id = ? AND slug = ? AND deleted_at IS NULL AND archived_at IS NULL`,
  )
    .bind(orgId, clean)
    .first();
  return row ? rowToRecord(row as Record<string, unknown>) : null;
}

export async function createCustomAgent(
  env: AuditEnv,
  orgId: string,
  slug: string,
  config: CustomAgentConfig,
  guard?: CustomAgentWriteGuard,
  /** Extra writes that commit with the new profile, or not at all. */
  alongside?: (employeeId: string) => D1PreparedStatement[],
): Promise<CustomAgentRecord> {
  const cleanSlug = sanitizeCustomAgentSlug(slug);
  if (!cleanSlug) throw new Error("Invalid slug.");
  const existing = await getCustomAgentBySlug(env, orgId, cleanSlug);
  if (existing) throw new Error("An agent with this slug already exists.");
  const now = Date.now();
  const id = `cag-${randomHex(12)}`;
  const configJson = JSON.stringify(config);
  const result = await env.AGENT_AUDIT.batch([env.AGENT_AUDIT.prepare(
    `INSERT INTO org_custom_agents (id, org_id, slug, version, config_json, created_at, updated_at)
     ${guard ? `SELECT ?, ?, ?, 1, ?, ?, ? WHERE ${guard.where}` : "VALUES (?, ?, ?, 1, ?, ?, ?)"}`,
  )
    .bind(id, orgId, cleanSlug, configJson, now, now, ...(guard?.values ?? [])),
  env.AGENT_AUDIT.prepare(
    `INSERT INTO org_custom_agent_versions (agent_id, org_id, version, config_json, saved_at)
     SELECT ?, ?, 1, ?, ? WHERE changes() = 1`,
  )
    .bind(id, orgId, configJson, now),
  ...(alongside?.(id) ?? [])]);
  if (result[0]?.meta.changes !== 1) throw new CustomAgentWriteConflict();
  return {
    id,
    orgId,
    slug: cleanSlug,
    version: 1,
    config,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Saves a new version. Tool access is stored for one exact version, so an edit that is not about tools
 * passes `keepTools`: the same access then moves to the new version in the same transaction, or not at all.
 */
export async function updateCustomAgent(
  env: AuditEnv,
  orgId: string,
  id: string,
  config: CustomAgentConfig,
  expectedVersion?: number,
  { guard, keepTools = false }: { guard?: CustomAgentWriteGuard; keepTools?: boolean } = {},
): Promise<CustomAgentRecord> {
  const current = await getCustomAgentById(env, orgId, id);
  if (!current) throw new Error("Agent not found.");
  if (expectedVersion !== undefined && current.version !== expectedVersion) {
    throw new CustomAgentWriteConflict();
  }
  const nextVersion = current.version + 1;
  const now = Date.now();
  const configJson = JSON.stringify(config);
  const result = await env.AGENT_AUDIT.batch([env.AGENT_AUDIT.prepare(
    `UPDATE org_custom_agents SET version = ?, config_json = ?, updated_at = ?
     WHERE id = ? AND org_id = ? AND version = ? AND deleted_at IS NULL AND archived_at IS NULL
     ${guard ? `AND (${guard.where})` : ""}`,
  ).bind(nextVersion, configJson, now, id, orgId, current.version, ...(guard?.values ?? [])),
  env.AGENT_AUDIT.prepare(
    `INSERT INTO org_custom_agent_versions (agent_id, org_id, version, config_json, saved_at)
     SELECT id, org_id, version, config_json, updated_at FROM org_custom_agents
     WHERE id = ? AND org_id = ? AND version = ? AND changes() = 1`,
  ).bind(id, orgId, nextVersion),
  // Each statement runs only when the one before it wrote, so an edit that lost a race moves nothing.
  ...(keepTools ? ["employee_tool_memberships", "employee_tool_grants"].map((table) => env.AGENT_AUDIT.prepare(
    `UPDATE ${table} SET employee_version = ? WHERE org_id = ? AND employee_id = ? AND employee_version = ? AND changes() > 0`,
  ).bind(nextVersion, orgId, id, current.version)) : [])]);
  if (result[0]?.meta.changes !== 1) throw new CustomAgentWriteConflict();
  return { ...current, version: nextVersion, config, updatedAt: now };
}

export async function deleteCustomAgent(env: AuditEnv, orgId: string, id: string): Promise<void> {
  const current = await getCustomAgentById(env, orgId, id, { includeArchived: true });
  if (!current) throw new Error("Agent not found.");
  const now = Date.now();
  await env.AGENT_AUDIT.prepare(
    `UPDATE org_custom_agents SET deleted_at = ?, updated_at = ? WHERE id = ? AND org_id = ?`,
  )
    .bind(now, now, id, orgId)
    .run();
}

/** Archive is reversible and never deletes configuration or version history. */
export async function setCustomAgentArchived(
  env: AuditEnv,
  orgId: string,
  id: string,
  archived: boolean,
): Promise<CustomAgentRecord> {
  const current = await getCustomAgentById(env, orgId, id, { includeArchived: true });
  if (!current) throw new Error("Agent not found.");
  const now = Date.now();
  await env.AGENT_AUDIT.prepare(
    `UPDATE org_custom_agents SET archived_at = ?, updated_at = ?
     WHERE id = ? AND org_id = ? AND deleted_at IS NULL`,
  ).bind(archived ? current.archivedAt ?? now : null, now, id, orgId).run();
  const updated = await getCustomAgentById(env, orgId, id, { includeArchived: true });
  if (!updated) throw new Error("Agent not found.");
  return updated;
}
