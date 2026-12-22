/** D1 rows for ready-made jobs. Every read and write names the org and the creator. */
import {
  type AgentJob,
  type AgentJobKind,
  type AgentJobResult,
  type AgentJobSummary,
  agentJobResultSchema,
} from "@shiba/shared";
import { randomHex } from "../mailbox-store.js";

/** Model calls per organization over 24 hours. It limits what one company can spend by mistake. */
export const DAILY_CALL_LIMIT = 100;

export interface JobOwner {
  orgId: string;
  userId: string;
}

/** A request that stopped mid-call leaves its row running; after this it reads as failed. */
const STALE_RUNNING_MS = 10 * 60 * 1000;
const STOPPED = "This job stopped before it finished. Start it again.";
const LIST_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

interface JobRow {
  id: string;
  kind: AgentJobKind;
  title: string;
  status: AgentJob["status"];
  error: string | null;
  result_json: string | null;
  created_at: number;
  updated_at: number;
}

function summary(row: JobRow, now: number): AgentJobSummary {
  const stale = row.status === "running" && now - row.created_at > STALE_RUNNING_MS;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    status: stale ? "failed" : row.status,
    error: stale ? STOPPED : row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class JobsStore {
  constructor(
    private readonly db: D1Database,
    private readonly owner: JobOwner,
  ) {}

  /** Counts one model call for the org, or returns false when the last 24 hours are full. */
  async spendCall(dailyLimit: number, now = Date.now()): Promise<boolean> {
    const since = now - DAY_MS;
    const [, inserted] = await this.db.batch([
      this.db.prepare(`DELETE FROM agent_job_calls WHERE org_id=? AND used_at<=?`).bind(this.owner.orgId, since),
      this.db
        .prepare(
          `INSERT INTO agent_job_calls (id, org_id, used_at)
           SELECT ?,?,? WHERE (SELECT COUNT(*) FROM agent_job_calls WHERE org_id=?) < ?`,
        )
        .bind(randomHex(12), this.owner.orgId, now, this.owner.orgId, dailyLimit),
    ]);
    return inserted?.meta.changes === 1;
  }

  async start(kind: AgentJobKind, title: string, now = Date.now()): Promise<string> {
    const id = `job_${randomHex(12)}`;
    await this.db
      .prepare(
        `INSERT INTO agent_jobs (id, org_id, created_by, kind, title, status, created_at, updated_at)
         VALUES (?,?,?,?,?,'running',?,?)`,
      )
      .bind(id, this.owner.orgId, this.owner.userId, kind, title, now, now)
      .run();
    return id;
  }

  async finish(id: string, result: AgentJobResult, now = Date.now()): Promise<void> {
    await this.close(id, "ready", null, JSON.stringify(result), now);
  }

  async fail(id: string, error: string, now = Date.now()): Promise<void> {
    await this.close(id, "failed", error, null, now);
  }

  private async close(id: string, status: string, error: string | null, result: string | null, now: number) {
    await this.db
      .prepare(
        `UPDATE agent_jobs SET status=?, error=?, result_json=?, updated_at=?
         WHERE id=? AND org_id=? AND created_by=? AND status='running'`,
      )
      .bind(status, error, result, now, id, this.owner.orgId, this.owner.userId)
      .run();
  }

  async list(now = Date.now()): Promise<AgentJobSummary[]> {
    const rows = await this.db
      .prepare(`SELECT * FROM agent_jobs WHERE org_id=? AND created_by=? ORDER BY created_at DESC, id DESC LIMIT ?`)
      .bind(this.owner.orgId, this.owner.userId, LIST_LIMIT)
      .all<JobRow>();
    return rows.results.map((row) => summary(row, now));
  }

  async get(id: string, now = Date.now()): Promise<AgentJob | null> {
    const row = await this.db
      .prepare(`SELECT * FROM agent_jobs WHERE id=? AND org_id=? AND created_by=?`)
      .bind(id, this.owner.orgId, this.owner.userId)
      .first<JobRow>();
    if (!row) return null;
    const result = row.result_json ? agentJobResultSchema.parse(JSON.parse(row.result_json)) : null;
    return { ...summary(row, now), result };
  }

  /** A job that is still running is deleted too, and its result is then not saved. */
  async remove(id: string): Promise<boolean> {
    const removed = await this.db
      .prepare(`DELETE FROM agent_jobs WHERE id=? AND org_id=? AND created_by=?`)
      .bind(id, this.owner.orgId, this.owner.userId)
      .run();
    return removed.meta.changes === 1;
  }
}
