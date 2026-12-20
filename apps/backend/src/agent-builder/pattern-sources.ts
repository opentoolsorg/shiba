/**
 * Work events for pattern finding. Each source keeps its own access rule:
 * runs come from the caller's own orchestrator, learning turns from threads
 * the caller owns, and brain claims only from the caller's workspace.
 */
import { AGENT_BUILDER_LIMITS } from "@shiba/shared";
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

/**
 * Columns this reader expects from the company brain's `brain_claims` table,
 * taken from the brain design doc. The brain is built on a separate branch;
 * until its migration lands the table is absent and this returns nothing.
 */
export const BRAIN_CLAIM_COLUMNS = ["id", "workspace_id", "predicate", "object_text", "stated_at", "status", "invalid_at"] as const;
const BRAIN_WORK_PREDICATES = ["decision", "deadline", "status", "note", "works_on", "owns"] as const;

export async function brainClaimEvents(db: D1Database, workspaceId: string, since: number): Promise<WorkEvent[]> {
  const table = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'brain_claims'`).first<Row>()
    .catch(() => null);
  if (!table) return [];
  try {
    const marks = BRAIN_WORK_PREDICATES.map(() => "?").join(",");
    const rows = await db.prepare(`SELECT id, predicate, object_text, stated_at FROM brain_claims
      WHERE workspace_id = ? AND status IN ('current','history') AND predicate IN (${marks}) AND stated_at >= ?
      ORDER BY stated_at DESC LIMIT 500`).bind(workspaceId, ...BRAIN_WORK_PREDICATES, since).all<Row>();
    return (rows.results ?? []).map((row) => ({
      sourceKind: "brain_claim" as const,
      sourceId: String(row.id),
      actorId: "workspace",
      text: redactContextImportText(`${String(row.predicate)}: ${String(row.object_text ?? "")}`).slice(0, 2_000),
      at: Number(row.stated_at),
    }));
  } catch {
    // A brain schema that differs from the design doc must not break the scan.
    return [];
  }
}

/** The text a person produced for a run: its newest status or result milestone. */
export async function runResultText(db: D1Database, runId: string): Promise<string | null> {
  const row = await db.prepare(`SELECT text FROM run_milestones WHERE run_id = ? AND kind IN ('result','status')
    ORDER BY created_at DESC LIMIT 1`).bind(runId).first<Row>().catch(() => null);
  return row && typeof row.text === "string" && row.text.trim() ? redactContextImportText(row.text).slice(0, 8_000) : null;
}
