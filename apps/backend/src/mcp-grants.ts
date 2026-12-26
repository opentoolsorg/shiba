/**
 * D1-backed grants for inbound MCP clients (connected apps).
 * KV still holds bearer material; grants gate /mcp access and refresh replay.
 */
import { audit, type AuditEnv } from "./audit.js";
import { sha256Hex } from "./agent-tokens.js";
import { d1SchemaMarkerApplied } from "./d1-write-check.js";

export type McpGrantAccess = "read" | "write" | "full";
export type McpGrantKind = "oauth" | "token";

export interface McpGrantRow {
  id: string;
  userId: string;
  workspaceId: string | null;
  access: McpGrantAccess;
  kind: McpGrantKind;
  clientName: string;
  clientId: string;
  codeId: string | null;
  refreshVersion: number;
  /** Authorization-family generation; bearer records must match it exactly. */
  familyVersion: number;
  rotatedRefreshHash: string | null;
  lastUsedAt: number | null;
  revokedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

const MCP_GRANTS_SCHEMA_MARKER = "ws04_mcp_grants_v1";
const initialized = new WeakSet<D1Database>();

async function ensureSchema(env: AuditEnv): Promise<void> {
  if (!env.AGENT_AUDIT) throw new Error("MCP grants store unavailable.");
  if (initialized.has(env.AGENT_AUDIT)) return;
  const ready = (await d1SchemaMarkerApplied(env.AGENT_AUDIT, MCP_GRANTS_SCHEMA_MARKER))
    && (await d1SchemaMarkerApplied(env.AGENT_AUDIT, "ws04_mcp_grant_families_v1"));
  if (!ready) throw new Error("mcp_grants_schema_missing");
  initialized.add(env.AGENT_AUDIT);
}

function rowToGrant(row: Record<string, unknown> | null): McpGrantRow | null {
  if (!row || typeof row.id !== "string" || typeof row.user_id !== "string" || typeof row.client_id !== "string") return null;
  if (!["read", "write", "full"].includes(String(row.access)) || !["oauth", "token"].includes(String(row.kind))) return null;
  return {
    id: row.id as string,
    userId: row.user_id as string,
    workspaceId: typeof row.workspace_id === "string" ? row.workspace_id : null,
    access: row.access as McpGrantAccess,
    kind: row.kind as McpGrantKind,
    clientName: String(row.client_name ?? ""),
    clientId: row.client_id as string,
    codeId: typeof row.code_id === "string" ? row.code_id : null,
    refreshVersion: Number(row.refresh_version ?? 0),
    familyVersion: Number(row.family_version ?? 0),
    rotatedRefreshHash: typeof row.rotated_refresh_hash === "string" ? row.rotated_refresh_hash : null,
    lastUsedAt: typeof row.last_used_at === "number" ? row.last_used_at : null,
    revokedAt: typeof row.revoked_at === "number" ? row.revoked_at : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function listMcpGrants(env: AuditEnv, userId: string): Promise<McpGrantRow[]> {
  await ensureSchema(env);
  const result = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM mcp_grants WHERE user_id = ? AND revoked_at IS NULL ORDER BY updated_at DESC LIMIT 100`,
  ).bind(userId).all<Record<string, unknown>>();
  return (result.results ?? []).map(rowToGrant).filter((row): row is McpGrantRow => row !== null);
}

export async function revokeMcpGrant(env: AuditEnv, input: { userId: string; grantId: string }): Promise<boolean> {
  await ensureSchema(env);
  const now = Date.now();
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE mcp_grants SET revoked_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
  ).bind(now, now, input.grantId, input.userId).run();
  if (result.meta?.changes === 1) {
    await audit(env, {
      principal: input.userId,
      tool: "mcp.grant.revoke",
      argsHash: await sha256Hex(input.grantId),
      outcome: "ok",
    });
    return true;
  }
  return false;
}

/** The connected apps of every person that still work. The caller must be a deployment operator. */
export async function listAllMcpGrants(env: AuditEnv): Promise<McpGrantRow[]> {
  await ensureSchema(env);
  const result = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM mcp_grants WHERE revoked_at IS NULL ORDER BY user_id, updated_at DESC`,
  ).all<Record<string, unknown>>();
  return (result.results ?? []).map(rowToGrant).filter((row): row is McpGrantRow => row !== null);
}

/** Ends a connected app of any person. The caller must be a deployment operator. Returns its owner, or null when nothing changed. */
export async function revokeMcpGrantAsOperator(env: AuditEnv, grantId: string): Promise<string | null> {
  await ensureSchema(env);
  const now = Date.now();
  const row = await env.AGENT_AUDIT.prepare(
    `UPDATE mcp_grants SET revoked_at = ?, updated_at = ? WHERE id = ? AND revoked_at IS NULL RETURNING user_id`,
  ).bind(now, now, grantId).first<{ user_id: string }>();
  return row?.user_id ?? null;
}

export async function upsertOAuthMcpGrant(
  env: AuditEnv,
  input: {
    userId: string;
    workspaceId?: string | null;
    clientId: string;
    clientName: string;
    access?: McpGrantAccess;
    codeId?: string | null;
  },
): Promise<McpGrantRow> {
  await ensureSchema(env);
  const existing = await activeMcpGrantForClient(env, { userId: input.userId, clientId: input.clientId });
  const now = Date.now();
  if (existing) {
    // A fresh consent is a new token family. Rotating the family invalidates
    // prior access bearers at the /mcp grant check and prior refresh records
    // before replay consumption, so a narrower reauthorization cannot leave
    // broader bearer material live. The display category is updated only as
    // part of that same family rotation.
    const access = input.access ?? existing.access;
    const rotated = rowToGrant(await env.AGENT_AUDIT.prepare(
      `UPDATE mcp_grants
       SET access = ?, refresh_version = 0, family_version = family_version + 1,
           rotated_refresh_hash = NULL, updated_at = ?
       WHERE id = ? AND revoked_at IS NULL
       RETURNING *`,
    ).bind(access, now, existing.id).first<Record<string, unknown>>());
    if (!rotated) throw new Error("mcp_grant_upsert_failed");
    return rotated;
  }
  const id = crypto.randomUUID().replaceAll("-", "");
  const access = input.access ?? "full";
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO mcp_grants (id, user_id, workspace_id, access, kind, client_name, client_id, code_id,
      refresh_version, last_used_at, revoked_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'oauth', ?, ?, ?, 0, NULL, NULL, ?, ?)`,
  ).bind(
    id, input.userId, input.workspaceId ?? null, access, input.clientName, input.clientId,
    input.codeId ?? null, now, now,
  ).run();
  const grant = rowToGrant(await env.AGENT_AUDIT.prepare(
    `SELECT * FROM mcp_grants WHERE id = ?`,
  ).bind(id).first<Record<string, unknown>>());
  if (!grant) throw new Error("mcp_grant_upsert_failed");
  return grant;
}

/** Returns the next refresh version on success; null when replay detected and grant revoked. */
export async function noteRotatedRefreshHash(
  env: AuditEnv,
  input: { grantId: string; refreshHash: string },
): Promise<void> {
  await ensureSchema(env);
  await env.AGENT_AUDIT.prepare(
    `UPDATE mcp_grants SET rotated_refresh_hash = ?, updated_at = ? WHERE id = ? AND revoked_at IS NULL`,
  ).bind(input.refreshHash, Date.now(), input.grantId).run();
}

export async function detectMcpGrantRefreshReplay(
  env: AuditEnv,
  input: { refreshHash: string },
): Promise<boolean> {
  await ensureSchema(env);
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT id, user_id, family_version FROM mcp_grants WHERE rotated_refresh_hash = ? AND revoked_at IS NULL`,
  ).bind(input.refreshHash).first<{ id: string; user_id: string; family_version: number }>();
  if (!row) return false;
  // Reauthorization rotates the same grant row into a replacement family and
  // clears the rotated hash. A replay check that selected the row just before
  // that rotation must not revoke the fresh consent afterwards, so the revoke
  // is conditional on the exact hash still being current.
  const revoked = await env.AGENT_AUDIT.prepare(
    `UPDATE mcp_grants SET revoked_at = ?, updated_at = ? WHERE id = ? AND rotated_refresh_hash = ? AND family_version = ? AND revoked_at IS NULL`,
  ).bind(Date.now(), Date.now(), row.id, input.refreshHash, row.family_version).run();
  if (revoked.meta?.changes !== 1) return false;
  await audit(env, {
    principal: row.user_id,
    tool: "mcp.grant.refresh_replay",
    argsHash: input.refreshHash,
    outcome: "denied",
  });
  return true;
}

export type ConsumeMcpGrantRefreshResult =
  | { status: "consumed"; nextVersion: number }
  | { status: "superseded" | "replay" | "missing" };

export async function consumeMcpGrantRefresh(
  env: AuditEnv,
  input: {
    userId: string;
    clientId: string;
    grantId: string;
    familyVersion: number;
    expectedVersion: number;
    rotatedRefreshHash: string;
  },
): Promise<ConsumeMcpGrantRefreshResult> {
  await ensureSchema(env);
  const grant = rowToGrant(await env.AGENT_AUDIT.prepare(
    `SELECT * FROM mcp_grants WHERE id = ? AND user_id = ? AND client_id = ? AND kind = 'oauth' AND revoked_at IS NULL`,
  ).bind(input.grantId, input.userId, input.clientId).first<Record<string, unknown>>());
  if (!grant || grant.familyVersion !== input.familyVersion) return { status: "superseded" };
  if (grant.refreshVersion !== input.expectedVersion) {
    await env.AGENT_AUDIT.prepare(
      `UPDATE mcp_grants SET revoked_at = ?, updated_at = ? WHERE id = ? AND family_version = ? AND revoked_at IS NULL`,
    ).bind(Date.now(), Date.now(), grant.id, input.familyVersion).run();
    await audit(env, {
      principal: input.userId,
      tool: "mcp.grant.refresh_replay",
      argsHash: await sha256Hex(`${input.clientId}:${input.expectedVersion}`),
      outcome: "denied",
    });
    return { status: "replay" };
  }
  const now = Date.now();
  const updated = await env.AGENT_AUDIT.prepare(
    `UPDATE mcp_grants SET refresh_version = refresh_version + 1, rotated_refresh_hash = ?, updated_at = ?, last_used_at = ?
     WHERE id = ? AND family_version = ? AND refresh_version = ? AND revoked_at IS NULL`,
  ).bind(input.rotatedRefreshHash, now, now, grant.id, input.familyVersion, input.expectedVersion).run();
  return updated.meta?.changes === 1 ? { status: "consumed", nextVersion: input.expectedVersion + 1 } : { status: "missing" };
}

export async function touchMcpGrantUsage(env: AuditEnv, input: { userId: string; clientId: string }): Promise<void> {
  await ensureSchema(env);
  await env.AGENT_AUDIT.prepare(
    `UPDATE mcp_grants SET last_used_at = ?, updated_at = ? WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL`,
  ).bind(Date.now(), Date.now(), input.userId, input.clientId).run();
}

export async function activeMcpGrantForClient(
  env: AuditEnv,
  input: { userId: string; clientId: string },
): Promise<McpGrantRow | null> {
  await ensureSchema(env);
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT * FROM mcp_grants WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL`,
  ).bind(input.userId, input.clientId).first<Record<string, unknown>>();
  return rowToGrant(row);
}