/**
 * D1 store for trusted mode. It owns every write to agent_trust_settings,
 * agent_trust_grants and agent_trust_events, and mirrors each event into the
 * audit log.
 */
import {
  type TrustEvent,
  type TrustEventKind,
  type TrustFallbackReason,
  type TrustGrant,
  type TrustScope,
  trustScopeSchema,
} from "@shiba/shared";
import { audit } from "../audit.js";
import { builderId } from "./builder-store.js";

type Row = Record<string, unknown>;
const DAY_MS = 24 * 60 * 60_000;

function rowToGrant(row: Row): TrustGrant {
  let scope: TrustScope | null = null;
  if (typeof row.scope_json === "string") {
    try {
      const parsed = trustScopeSchema.safeParse(JSON.parse(row.scope_json));
      scope = parsed.success ? parsed.data : null;
    } catch {
      scope = null;
    }
  }
  const optional = (key: string) => (row[key] == null ? undefined : Number(row[key]));
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    employeeId: String(row.employee_id),
    automationId: String(row.automation_id),
    configSha256: String(row.config_sha256),
    level: row.level as TrustGrant["level"],
    scope,
    // An action grant whose scope no longer parses is treated as revoked: it can never widen.
    status: row.level === "trusted_actions" && !scope ? "revoked" : row.status as TrustGrant["status"],
    dailyCap: Number(row.daily_cap),
    offeredAt: Number(row.offered_at),
    ...(row.granted_by ? { grantedBy: String(row.granted_by) } : {}),
    ...(optional("granted_at") !== undefined ? { grantedAt: optional("granted_at") } : {}),
    ...(optional("last_used_at") !== undefined ? { lastUsedAt: optional("last_used_at") } : {}),
    ...(optional("revoked_at") !== undefined ? { revokedAt: optional("revoked_at") } : {}),
    ...(row.revoke_reason ? { revokeReason: String(row.revoke_reason) } : {}),
  };
}


export class TrustStore {
  constructor(private readonly db: D1Database) {}

  async trustedModeOn(workspaceId: string): Promise<boolean> {
    const row = await this.db.prepare(`SELECT trusted_mode FROM agent_trust_settings WHERE workspace_id = ?`).bind(workspaceId).first<Row>();
    return Number(row?.trusted_mode ?? 0) === 1;
  }

  async setTrustedMode(workspaceId: string, on: boolean, actor: string, now: number): Promise<void> {
    await this.db.prepare(`INSERT INTO agent_trust_settings (workspace_id, trusted_mode, updated_by, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (workspace_id) DO UPDATE SET trusted_mode = excluded.trusted_mode, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(workspaceId, on ? 1 : 0, actor, now).run();
    if (!on) {
      const grants = await this.listGrants(workspaceId);
      for (const grant of grants.filter((item) => item.status === "active" || item.status === "offered")) {
        await this.stopGrant(grant, "workspace_off", actor, now);
      }
    }
  }

  async createGrant(input: Omit<TrustGrant, "id" | "status" | "offeredAt"> & { status: "offered" | "active" }, now: number): Promise<TrustGrant> {
    const id = builderId("tg");
    await this.db.prepare(`INSERT INTO agent_trust_grants
      (id, workspace_id, employee_id, automation_id, config_sha256, level, action_kind, scope_json, status, daily_cap, offered_at, granted_by, granted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, input.workspaceId, input.employeeId, input.automationId, input.configSha256, input.level,
        input.scope?.action ?? null, input.scope ? JSON.stringify(input.scope) : null, input.status, input.dailyCap, now,
        input.grantedBy ?? null, input.grantedAt ?? null).run();
    const grant = await this.getGrant(id, input.workspaceId);
    if (!grant) throw new Error("Trust grant was not stored.");
    return grant;
  }

  async getGrant(id: string, workspaceId: string): Promise<TrustGrant | null> {
    const row = await this.db.prepare(`SELECT * FROM agent_trust_grants WHERE id = ? AND workspace_id = ?`).bind(id, workspaceId).first<Row>();
    return row ? rowToGrant(row) : null;
  }

  async listGrants(workspaceId: string, employeeId?: string): Promise<TrustGrant[]> {
    const rows = await this.db.prepare(`SELECT * FROM agent_trust_grants WHERE workspace_id = ?${employeeId ? " AND employee_id = ?" : ""}
      ORDER BY offered_at DESC LIMIT 100`).bind(workspaceId, ...(employeeId ? [employeeId] : [])).all<Row>();
    return (rows.results ?? []).map(rowToGrant);
  }

  async activeGrantsForAutomation(automationId: string): Promise<TrustGrant[]> {
    const rows = await this.db.prepare(`SELECT * FROM agent_trust_grants WHERE automation_id = ? AND status = 'active'`).bind(automationId).all<Row>();
    return (rows.results ?? []).map(rowToGrant).filter((grant) => grant.status === "active");
  }

  /** Move an offered grant to active. Only the owner's own request calls this. */
  async activate(grant: TrustGrant, actor: string, now: number): Promise<boolean> {
    const result = await this.db.prepare(`UPDATE agent_trust_grants SET status = 'active', granted_by = ?, granted_at = ?
      WHERE id = ? AND status = 'offered'`).bind(actor, now, grant.id).run();
    if (result.meta.changes !== 1) return false;
    await this.event({ grantId: grant.id, workspaceId: grant.workspaceId, employeeId: grant.employeeId, kind: "granted", actor, at: now });
    return true;
  }

  async stopGrant(grant: TrustGrant, reason: TrustFallbackReason, actor: string, now: number): Promise<boolean> {
    const status = reason === "idle" ? "expired" : "revoked";
    const result = await this.db.prepare(`UPDATE agent_trust_grants SET status = ?, revoked_at = ?, revoke_reason = ?
      WHERE id = ? AND status IN ('offered','active')`).bind(status, now, reason, grant.id).run();
    if (result.meta.changes !== 1) return false;
    await this.event({
      grantId: grant.id,
      workspaceId: grant.workspaceId,
      employeeId: grant.employeeId,
      kind: reason === "idle" ? "expired" : reason === "owner_revoked" ? "revoked" : "fallback",
      actor,
      reason,
      at: now,
    });
    return true;
  }

  async markUsed(grantId: string, now: number): Promise<void> {
    await this.db.prepare(`UPDATE agent_trust_grants SET last_used_at = ? WHERE id = ?`).bind(now, grantId).run();
  }

  async usesSince(grantId: string, since: number): Promise<number> {
    const row = await this.db.prepare(`SELECT COUNT(*) AS uses FROM agent_trust_events WHERE grant_id = ? AND kind IN ('would_skip','used') AND at >= ?`)
      .bind(grantId, since).first<Row>();
    return Number(row?.uses ?? 0);
  }

  /** Average uses per day over the 14 days before today. */
  async usualPerDay(grantId: string, now: number): Promise<number> {
    const today = now - (now % DAY_MS);
    const row = await this.db.prepare(`SELECT COUNT(*) AS uses FROM agent_trust_events WHERE grant_id = ? AND kind IN ('would_skip','used') AND at >= ? AND at < ?`)
      .bind(grantId, today - 14 * DAY_MS, today).first<Row>();
    return Number(row?.uses ?? 0) / 14;
  }

  async event(input: Omit<TrustEvent, "id" | "grantId"> & { grantId: string | null; kind: TrustEventKind }): Promise<TrustEvent> {
    const event: TrustEvent = { ...input, id: builderId("te") };
    await this.db.prepare(`INSERT INTO agent_trust_events
      (id, grant_id, workspace_id, employee_id, kind, run_id, action_kind, target, input_sha256, actor, reason, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(event.id, event.grantId, event.workspaceId, event.employeeId, event.kind, event.runId ?? null, event.actionKind ?? null,
        event.target ?? null, event.inputSha256 ?? null, event.actor, event.reason ?? null, event.at).run();
    await audit({ AGENT_AUDIT: this.db }, {
      ts: event.at,
      principal: event.actor,
      tool: `trust.${event.kind}`,
      argsHash: event.inputSha256 ?? "",
      outcome: event.kind === "refused" || event.kind === "fallback" ? "denied" : "ok",
      detail: [
        `employee=${event.employeeId}`,
        event.grantId ? `grant=${event.grantId}` : "",
        event.runId ? `run=${event.runId}` : "",
        event.actionKind ? `action=${event.actionKind}` : "",
        event.reason ? `reason=${event.reason}` : "",
      ].filter(Boolean).join(" "),
    }).catch(() => {});
    return event;
  }

  async listEvents(workspaceId: string, employeeId: string, grantId?: string, limit = 100): Promise<TrustEvent[]> {
    const rows = await this.db.prepare(`SELECT * FROM agent_trust_events WHERE workspace_id = ? AND employee_id = ?${grantId ? " AND grant_id = ?" : ""}
      ORDER BY at DESC LIMIT ?`).bind(workspaceId, employeeId, ...(grantId ? [grantId] : []), limit).all<Row>();
    return (rows.results ?? []).map((row) => ({
      id: String(row.id),
      grantId: row.grant_id == null ? null : String(row.grant_id),
      workspaceId: String(row.workspace_id),
      employeeId: String(row.employee_id),
      kind: row.kind as TrustEventKind,
      ...(row.run_id ? { runId: String(row.run_id) } : {}),
      ...(row.action_kind ? { actionKind: String(row.action_kind) } : {}),
      ...(row.target ? { target: String(row.target) } : {}),
      ...(row.input_sha256 ? { inputSha256: String(row.input_sha256) } : {}),
      actor: String(row.actor),
      ...(row.reason ? { reason: String(row.reason) } : {}),
      at: Number(row.at),
    }));
  }
}
