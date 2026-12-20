/**
 * Work events for pattern finding. Each source keeps its own access rule:
 * runs come from the caller's own orchestrator, learning turns from threads
 * the caller owns. Other sources, such as the company brain, plug in through WorkEventSource.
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
 * A source of work events that lives outside this module, such as the company
 * brain. The brain is built on a separate branch; its claims join the scan
 * through this hook once its tables exist in a migration.
 */
export type WorkEventSource = (workspaceId: string, since: number) => Promise<WorkEvent[]>;

/** The text a person produced for a run: its newest status or result milestone. */
export async function runResultText(db: D1Database, runId: string): Promise<string | null> {
  const row = await db.prepare(`SELECT text FROM run_milestones WHERE run_id = ? AND kind IN ('result','status')
    ORDER BY created_at DESC LIMIT 1`).bind(runId).first<Row>().catch(() => null);
  return row && typeof row.text === "string" && row.text.trim() ? redactContextImportText(row.text).slice(0, 8_000) : null;
}
