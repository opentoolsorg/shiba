/**
 * Work events for pattern finding. Each source keeps its own access rule:
 * runs come from the caller's own orchestrator, learning turns from threads
 * the caller owns, and brain claims only when the brain's own source check
 * lets the caller see them.
 */
import { AGENT_BUILDER_LIMITS } from "@shiba/shared";
import { BrainAccess } from "../brain/brain-access.js";
import type { BrainClaimRow } from "../brain/brain-store.js";
import type { Env } from "../env.js";
import { redactContextImportText } from "../owner-memory-ingestion.js";
import type { WorkEvent } from "./pattern-cluster.js";

export interface RunLike {
  runId: string;
  task: string;
  status: string;
  createdAt: number;
  queuedBy?: string;
  parentRunId?: string;
  reviewOf?: string;
}

const DAY_MS = 24 * 60 * 60_000;

export function scanSince(now: number): number {
  return now - AGENT_BUILDER_LIMITS.scanWindowDays * DAY_MS;
}

/**
 * Runs a person asked for. Routine runs, child runs and reviews are left out,
 * because they are already automated or are not the person's own ask.
 */
export function runEvents(runs: readonly RunLike[], ownerId: string, since: number): WorkEvent[] {
  return runs
    .filter((run) => run.createdAt >= since && run.task.trim())
    .filter((run) => !run.queuedBy && !run.parentRunId && !run.reviewOf)
    .map((run) => ({
      sourceKind: "run" as const,
      sourceId: run.runId,
      actorId: ownerId,
      text: redactContextImportText(run.task).slice(0, 2_000),
      at: run.createdAt,
    }));
}

type Row = Record<string, unknown>;

/** Turns in the caller's own employee threads. */
export async function learningTurnEvents(db: D1Database, workspaceId: string, ownerId: string, since: number): Promise<WorkEvent[]> {
  const rows = await db.prepare(`SELECT t.thread_key, t.seq, t.run_id, t.text, t.completed_at
    FROM learning_turns t JOIN learning_threads h ON h.thread_key = t.thread_key
    WHERE h.workspace_id = ? AND h.owner_id = ? AND t.completed_at >= ?
    ORDER BY t.completed_at DESC LIMIT 500`).bind(workspaceId, ownerId, since).all<Row>();
  return (rows.results ?? []).map((row) => ({
    sourceKind: "learning_turn" as const,
    sourceId: String(row.run_id),
    actorId: ownerId,
    text: redactContextImportText(String(row.text)).slice(0, 2_000),
    at: Number(row.completed_at),
  }));
}

const BRAIN_WORK_PREDICATES = ["decision", "deadline", "status", "note", "works_on", "owns"] as const;

/** Brain workspace ids drop the `team:` prefix that org ids carry. */
export function brainWorkspaceFor(orgId: string): string {
  return orgId.startsWith("team:") ? orgId.slice("team:".length) : orgId;
}

/**
 * Accepted brain claims the caller may see, as work events. Pending, rejected
 * and unresolved claims are left out, and every claim passes the brain's own
 * per-source access check, so a pattern never shows a fact its owner cannot read.
 */
export async function brainClaimEvents(env: Env, orgId: string, viewerUserId: string, since: number): Promise<WorkEvent[]> {
  const marks = BRAIN_WORK_PREDICATES.map(() => "?").join(",");
  const rows = await env.AGENT_AUDIT.prepare(`SELECT * FROM brain_claims
    WHERE workspace_id = ? AND status IN ('current','history') AND predicate IN (${marks}) AND stated_at >= ?
    ORDER BY stated_at DESC LIMIT 500`).bind(brainWorkspaceFor(orgId), ...BRAIN_WORK_PREDICATES, since).all<BrainClaimRow>();
  const visible = await new BrainAccess(env, viewerUserId).filter(rows.results ?? []);
  return visible.map((claim) => ({
    sourceKind: "brain_claim" as const,
    sourceId: claim.id,
    actorId: claim.source_created_by,
    text: redactContextImportText(`${claim.subject} ${claim.predicate}: ${claim.value}`).slice(0, 2_000),
    at: claim.stated_at,
  }));
}

/** The text a person produced for a run: its newest status or result milestone. */
export async function runResultText(db: D1Database, runId: string): Promise<string | null> {
  const row = await db.prepare(`SELECT text FROM run_milestones WHERE run_id = ? AND kind IN ('result','status')
    ORDER BY created_at DESC LIMIT 1`).bind(runId).first<Row>().catch(() => null);
  return row && typeof row.text === "string" && row.text.trim() ? redactContextImportText(row.text).slice(0, 8_000) : null;
}
