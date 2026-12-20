/**
 * D1 store for the agent builder. It owns every write to work_pattern_scans,
 * work_patterns, agent_proposals, agent_replay_cases and agent_edit_examples.
 * Rows are always read back through the shared schemas, so a bad row is
 * skipped and never reaches the dashboard.
 */
import {
  type AgentProposal,
  agentProposalSchema,
  type AgentProposalStatus,
  type EditExample,
  type ReplayCase,
  replayCaseSchema,
  type ReplayJudge,
  replayJudgeSchema,
  type WorkPattern,
  workPatternSchema,
} from "@shiba/shared";
import { randomHex } from "../mailbox-store.js";
import type { PatternCandidate } from "./pattern-cluster.js";

type Row = Record<string, unknown>;

export function builderId(prefix: string): string {
  return `${prefix}_${randomHex(10)}`;
}

function parseJson<T>(raw: unknown, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): T | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function rowToCase(row: Row): ReplayCase | null {
  const judge = row.judge_json ? parseJson<ReplayJudge>(row.judge_json, replayJudgeSchema) : null;
  const parsed = replayCaseSchema.safeParse({
    id: row.id,
    proposalId: row.proposal_id,
    sourceKind: row.source_kind,
    sourceId: row.source_id,
    asOf: Number(row.as_of),
    input: row.input,
    teamResult: row.team_result ?? null,
    agentOutput: row.agent_output ?? null,
    approvalId: row.approval_id ?? null,
    judge,
    rating: row.rating ?? null,
    status: row.status,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  });
  return parsed.success ? parsed.data : null;
}

export class BuilderStore {
  constructor(private readonly db: D1Database) {}

  async lastScan(workspaceId: string, ownerId: string): Promise<number | null> {
    const row = await this.db.prepare(`SELECT last_scanned_at FROM work_pattern_scans WHERE workspace_id = ? AND owner_id = ?`)
      .bind(workspaceId, ownerId).first<Row>();
    return row ? Number(row.last_scanned_at) : null;
  }

  async recordScan(workspaceId: string, ownerId: string, eventCount: number, now: number): Promise<void> {
    await this.db.prepare(`INSERT INTO work_pattern_scans (workspace_id, owner_id, last_scanned_at, event_count)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (workspace_id, owner_id) DO UPDATE SET last_scanned_at = excluded.last_scanned_at, event_count = excluded.event_count`)
      .bind(workspaceId, ownerId, now, eventCount).run();
  }

  /** Insert or refresh a pattern. A dismissed pattern stays dismissed until its date passes. */
  async upsertPattern(workspaceId: string, ownerId: string, candidate: PatternCandidate, now: number): Promise<WorkPattern> {
    const existing = await this.db.prepare(`SELECT id, status, dismissed_until, created_at FROM work_patterns
      WHERE workspace_id = ? AND owner_id = ? AND fingerprint = ?`).bind(workspaceId, ownerId, candidate.fingerprint).first<Row>();
    const dismissedUntil = existing?.dismissed_until == null ? undefined : Number(existing.dismissed_until);
    const stillDismissed = existing?.status === "dismissed" && dismissedUntil !== undefined && dismissedUntil > now;
    const status: WorkPattern["status"] = stillDismissed
      ? "dismissed"
      : existing?.status === "proposed" ? "proposed" : "open";
    const pattern: WorkPattern = workPatternSchema.parse({
      id: existing ? String(existing.id) : builderId("wp"),
      workspaceId,
      title: candidate.title,
      cadence: candidate.cadence,
      eventCount: candidate.eventCount,
      weeks: candidate.weeks,
      actorCount: candidate.actorCount,
      perWeek: candidate.perWeek,
      minutesEach: candidate.minutesEach,
      hoursPerWeek: candidate.hoursPerWeek,
      basis: candidate.basis,
      evidence: candidate.evidence,
      status,
      ...(stillDismissed ? { dismissedUntil } : {}),
      createdAt: existing ? Number(existing.created_at) : now,
      updatedAt: now,
    });
    await this.db.prepare(`INSERT INTO work_patterns
      (id, workspace_id, owner_id, fingerprint, pattern_json, hours_per_week, status, dismissed_until, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (workspace_id, owner_id, fingerprint) DO UPDATE SET
        pattern_json = excluded.pattern_json, hours_per_week = excluded.hours_per_week,
        status = excluded.status, dismissed_until = excluded.dismissed_until, updated_at = excluded.updated_at`)
      .bind(pattern.id, workspaceId, ownerId, candidate.fingerprint, JSON.stringify(pattern), pattern.hoursPerWeek,
        pattern.status, pattern.dismissedUntil ?? null, pattern.createdAt, now).run();
    return pattern;
  }

  async getPattern(id: string, workspaceId: string, ownerId: string): Promise<WorkPattern | null> {
    const row = await this.db.prepare(`SELECT pattern_json, status, dismissed_until FROM work_patterns WHERE id = ? AND workspace_id = ? AND owner_id = ?`)
      .bind(id, workspaceId, ownerId).first<Row>();
    if (!row) return null;
    const pattern = parseJson<WorkPattern>(row.pattern_json, workPatternSchema);
    if (!pattern) return null;
    return { ...pattern, status: row.status as WorkPattern["status"], ...(row.dismissed_until != null ? { dismissedUntil: Number(row.dismissed_until) } : {}) };
  }

  async listPatterns(workspaceId: string, ownerId: string, now: number): Promise<WorkPattern[]> {
    const rows = await this.db.prepare(`SELECT pattern_json, status, dismissed_until FROM work_patterns
      WHERE workspace_id = ? AND owner_id = ? AND (status != 'dismissed' OR dismissed_until <= ?)
      ORDER BY hours_per_week DESC LIMIT 50`).bind(workspaceId, ownerId, now).all<Row>();
    return (rows.results ?? []).flatMap((row) => {
      const pattern = parseJson<WorkPattern>(row.pattern_json, workPatternSchema);
      return pattern ? [{ ...pattern, status: row.status as WorkPattern["status"] }] : [];
    });
  }

  async setPatternStatus(id: string, status: WorkPattern["status"], dismissedUntil: number | null, now: number): Promise<void> {
    await this.db.prepare(`UPDATE work_patterns SET status = ?, dismissed_until = ?, updated_at = ? WHERE id = ?`)
      .bind(status, dismissedUntil, now, id).run();
  }

  async insertProposal(ownerId: string, proposal: AgentProposal): Promise<boolean> {
    const parsed = agentProposalSchema.parse(proposal);
    const result = await this.db.prepare(`INSERT OR IGNORE INTO agent_proposals
      (id, workspace_id, owner_id, pattern_id, proposal_json, status, custom_agent_id, automation_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(parsed.id, parsed.workspaceId, ownerId, parsed.patternId, JSON.stringify(parsed), parsed.status,
        parsed.customAgentId ?? null, parsed.automationId ?? null, parsed.createdAt, parsed.updatedAt).run();
    return result.meta.changes === 1;
  }

  async getProposal(id: string, workspaceId: string, ownerId: string): Promise<AgentProposal | null> {
    const row = await this.db.prepare(`SELECT proposal_json FROM agent_proposals WHERE id = ? AND workspace_id = ? AND owner_id = ?`)
      .bind(id, workspaceId, ownerId).first<Row>();
    return row ? parseJson<AgentProposal>(row.proposal_json, agentProposalSchema) : null;
  }

  async proposalForPattern(patternId: string): Promise<AgentProposal | null> {
    const row = await this.db.prepare(`SELECT proposal_json FROM agent_proposals WHERE pattern_id = ?`).bind(patternId).first<Row>();
    return row ? parseJson<AgentProposal>(row.proposal_json, agentProposalSchema) : null;
  }

  async listProposals(workspaceId: string, ownerId: string, statuses?: readonly AgentProposalStatus[]): Promise<AgentProposal[]> {
    const filter = statuses?.length ? ` AND status IN (${statuses.map(() => "?").join(",")})` : "";
    const rows = await this.db.prepare(`SELECT proposal_json FROM agent_proposals WHERE workspace_id = ? AND owner_id = ?${filter}
      ORDER BY updated_at DESC LIMIT 50`).bind(workspaceId, ownerId, ...(statuses ?? [])).all<Row>();
    return (rows.results ?? []).flatMap((row) => {
      const proposal = parseJson<AgentProposal>(row.proposal_json, agentProposalSchema);
      return proposal ? [proposal] : [];
    });
  }

  /** Write a proposal only when its stored status is still `expected`. */
  async updateProposal(ownerId: string, proposal: AgentProposal, expected: AgentProposalStatus): Promise<boolean> {
    const parsed = agentProposalSchema.parse(proposal);
    const result = await this.db.prepare(`UPDATE agent_proposals SET proposal_json = ?, status = ?, custom_agent_id = ?, automation_id = ?, updated_at = ?
      WHERE id = ? AND owner_id = ? AND status = ?`)
      .bind(JSON.stringify(parsed), parsed.status, parsed.customAgentId ?? null, parsed.automationId ?? null, parsed.updatedAt,
        parsed.id, ownerId, expected).run();
    return result.meta.changes === 1;
  }

  async insertCase(item: ReplayCase): Promise<void> {
    const parsed = replayCaseSchema.parse(item);
    await this.db.prepare(`INSERT OR IGNORE INTO agent_replay_cases
      (id, proposal_id, source_kind, source_id, as_of, input, team_result, agent_output, approval_id, judge_json, rating, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(parsed.id, parsed.proposalId, parsed.sourceKind, parsed.sourceId, parsed.asOf, parsed.input, parsed.teamResult,
        parsed.agentOutput, parsed.approvalId, parsed.judge ? JSON.stringify(parsed.judge) : null, parsed.rating, parsed.status,
        parsed.createdAt, parsed.updatedAt).run();
  }

  async listCases(proposalId: string): Promise<ReplayCase[]> {
    const rows = await this.db.prepare(`SELECT * FROM agent_replay_cases WHERE proposal_id = ? ORDER BY as_of ASC`).bind(proposalId).all<Row>();
    return (rows.results ?? []).flatMap((row) => {
      const item = rowToCase(row);
      return item ? [item] : [];
    });
  }

  async updateCase(item: ReplayCase): Promise<void> {
    const parsed = replayCaseSchema.parse(item);
    await this.db.prepare(`UPDATE agent_replay_cases SET agent_output = ?, approval_id = ?, judge_json = ?, rating = ?, status = ?, updated_at = ?
      WHERE id = ? AND proposal_id = ?`)
      .bind(parsed.agentOutput, parsed.approvalId, parsed.judge ? JSON.stringify(parsed.judge) : null, parsed.rating, parsed.status,
        parsed.updatedAt, parsed.id, parsed.proposalId).run();
  }

  async insertEdit(edit: EditExample): Promise<void> {
    await this.db.prepare(`INSERT INTO agent_edit_examples
      (id, workspace_id, owner_id, employee_id, source, run_id, before_text, after_text, changed_share, summary, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(edit.id, edit.workspaceId, edit.ownerId, edit.employeeId, edit.source, edit.runId ?? null, edit.before, edit.after,
        edit.changedShare, edit.summary, edit.createdAt).run();
  }

  async listEdits(workspaceId: string, employeeId: string, limit = 20): Promise<EditExample[]> {
    const rows = await this.db.prepare(`SELECT * FROM agent_edit_examples WHERE workspace_id = ? AND employee_id = ?
      ORDER BY created_at DESC LIMIT ?`).bind(workspaceId, employeeId, limit).all<Row>();
    return (rows.results ?? []).map((row) => ({
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      ownerId: String(row.owner_id),
      employeeId: String(row.employee_id),
      source: row.source as EditExample["source"],
      ...(row.run_id ? { runId: String(row.run_id) } : {}),
      before: String(row.before_text),
      after: String(row.after_text),
      changedShare: Number(row.changed_share),
      summary: String(row.summary),
      createdAt: Number(row.created_at),
    }));
  }
}
