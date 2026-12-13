/**
 * Usage breakdown: who and what spent a workspace's money over a period.
 *
 * With prepaid credits on, the amounts come from the debit ledger
 * (`workspace_billing_debits`), so they match the balance exactly. Each
 * debit is labelled by an attribution row written beside it when its run
 * settles; the ledger itself is never changed. With credits off, a person's
 * own retained run records stand in, priced the way the spending limits
 * price them.
 */
import {
  isActiveStatus,
  USAGE_BREAKDOWN_DEFAULT_PERIOD,
  isUsageBreakdownPeriod,
  type DelegatedRun,
  type UsageBreakdown,
  type UsageBreakdownPeriod,
  type UsageBreakdownRow,
} from "@shiba/shared";
import type { BudgetMeter } from "./usage-budget.js";
import { initiatorUserIdFromOrchestratorName } from "./subscription-routing.js";
import { DEFAULT_SESSION_ID, parseSessionAgentName } from "./web-sessions.js";

const DAY_MS = 86_400_000;
const MICRO = 1_000_000;
/** Rows past this many buckets fold into one "Everything else" row. */
export const USAGE_BREAKDOWN_MAX_ROWS = 25;

/** The labels one run's spend carries. Ids only: no task text or names are stored. */
export interface RunAttribution {
  runId: string;
  userId: string | null;
  employeeId: string | null;
  threadId: string | null;
  automationId: string | null;
  modelId: string | null;
}

export interface UsageEntry extends Omit<RunAttribution, "runId"> {
  costUsd: number;
}

function clean(value: string | null | undefined, max = 256): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * Labels for one run. The person is the human whose store queued it, falling
 * back to the recorded queuing principal; the thread is the room handoff when
 * there is one, otherwise the dashboard conversation the store belongs to.
 */
export function runAttribution(run: DelegatedRun, storeName: string): RunAttribution {
  const userId = clean(initiatorUserIdFromOrchestratorName(storeName) ?? run.queuedBy)?.toLowerCase() ?? null;
  const handoff = clean(run.collaborationHandoffId);
  const session = parseSessionAgentName(storeName)?.sessionId
    ?? (initiatorUserIdFromOrchestratorName(storeName) !== undefined ? DEFAULT_SESSION_ID : null);
  return {
    runId: run.runId,
    userId,
    employeeId: clean(run.customAgentId),
    threadId: handoff !== null ? `handoff:${handoff}` : session !== null ? `session:${session}` : null,
    automationId: clean(run.routineRun?.automationId),
    modelId: clean(run.route?.modelId),
  };
}

/** Labels a debit. A repeat for the same run is a no-op, like the debit itself. */
export async function recordRunAttribution(db: D1Database, subject: string, attribution: RunAttribution, now = Date.now()): Promise<void> {
  await db.prepare(`INSERT OR IGNORE INTO workspace_billing_run_attribution
    (subject, run_id, user_id, employee_id, thread_id, automation_id, model_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(subject, attribution.runId, attribution.userId, attribution.employeeId, attribution.threadId,
      attribution.automationId, attribution.modelId, now).run();
}

interface LedgerUsageRow {
  amount_micro_usd: number;
  user_id: string | null;
  employee_id: string | null;
  thread_id: string | null;
  automation_id: string | null;
  model_id: string | null;
}

/**
 * Run debits for one subject since `since`. With `userId`, only debits
 * labelled as that person's work: an unlabelled debit is never shown to a
 * member, because it cannot be proven to be theirs.
 */
export async function readLedgerUsage(db: D1Database, subject: string, since: number, userId?: string): Promise<UsageEntry[]> {
  const self = userId !== undefined;
  const { results } = await db.prepare(`SELECT d.amount_micro_usd, a.user_id, a.employee_id, a.thread_id, a.automation_id, a.model_id
    FROM workspace_billing_debits d
    LEFT JOIN workspace_billing_run_attribution a ON a.subject = d.subject AND a.run_id = d.run_id
    WHERE d.subject = ? AND d.kind = 'run' AND d.recorded_at >= ?${self ? " AND a.user_id = ?" : ""}`)
    .bind(...(self ? [subject, since, userId.trim().toLowerCase()] : [subject, since]))
    .all<LedgerUsageRow>();
  return results.map((row) => ({
    costUsd: row.amount_micro_usd / MICRO,
    userId: row.user_id, employeeId: row.employee_id, threadId: row.thread_id,
    automationId: row.automation_id, modelId: row.model_id,
  }));
}

/**
 * Retained runs that settled (or are still working) inside the period,
 * priced as the spending limits price them: reported model cost plus the
 * metered computer time.
 */
export function runUsageEntries(runs: DelegatedRun[], storeName: string, since: number, now: number, meter: BudgetMeter): UsageEntry[] {
  const entries: UsageEntry[] = [];
  for (const run of runs) {
    const stamp = isActiveStatus(run.status) ? now : run.updatedAt;
    if (stamp < since) continue;
    const costUsd = (run.usage?.costUsd ?? 0) + meter(run, now).costUsd;
    if (costUsd <= 0) continue;
    const { runId: _runId, ...labels } = runAttribution(run, storeName);
    entries.push({ costUsd, ...labels });
  }
  return entries;
}

/** `?days=` accepts only the offered periods; anything else reads the default. */
export function parseBreakdownDays(raw: string | null): UsageBreakdownPeriod {
  const parsed = raw === null ? NaN : Number(raw);
  return isUsageBreakdownPeriod(parsed) ? parsed : USAGE_BREAKDOWN_DEFAULT_PERIOD;
}

export function breakdownSince(now: number, days: UsageBreakdownPeriod): number {
  return now - days * DAY_MS;
}

type Dimension = "userId" | "employeeId" | "threadId" | "automationId" | "modelId";
export type BreakdownLabels = Partial<Record<Dimension, (key: string) => string | undefined>>;

const UNRECORDED: Record<Dimension, string> = {
  userId: "Not recorded",
  employeeId: "No employee",
  threadId: "Not recorded",
  automationId: "Not from an automation",
  modelId: "Not recorded",
};

function threadLabel(key: string): string {
  if (key === `session:${DEFAULT_SESSION_ID}`) return "Main conversation";
  if (key.startsWith("note:")) return `Note chat ${key.slice("note:".length, "note:".length + 8)}`;
  if (key.startsWith("session:")) return `Conversation ${key.slice("session:".length, "session:".length + 8)}`;
  if (key.startsWith("handoff:")) return `Room task ${key.slice("handoff:".length, "handoff:".length + 8)}`;
  return key;
}

function rowsBy(entries: UsageEntry[], dimension: Dimension, labels: BreakdownLabels): UsageBreakdownRow[] {
  const buckets = new Map<string | null, { costUsd: number; runs: number }>();
  for (const entry of entries) {
    const key = entry[dimension];
    const bucket = buckets.get(key) ?? { costUsd: 0, runs: 0 };
    bucket.costUsd += entry.costUsd;
    bucket.runs += 1;
    buckets.set(key, bucket);
  }
  const label = (key: string | null): string => {
    if (key === null) return UNRECORDED[dimension];
    return labels[dimension]?.(key) ?? (dimension === "threadId" ? threadLabel(key) : key);
  };
  const sorted = [...buckets.entries()]
    .map(([key, bucket]) => ({ key, label: label(key), costUsd: roundUsd(bucket.costUsd), runs: bucket.runs }))
    .sort((a, b) => b.costUsd - a.costUsd || b.runs - a.runs || a.label.localeCompare(b.label));
  if (sorted.length <= USAGE_BREAKDOWN_MAX_ROWS) return sorted;
  const kept = sorted.slice(0, USAGE_BREAKDOWN_MAX_ROWS - 1);
  const rest = sorted.slice(USAGE_BREAKDOWN_MAX_ROWS - 1);
  return [...kept, { key: null, label: `Everything else (${rest.length})`,
    costUsd: roundUsd(rest.reduce((sum, row) => sum + row.costUsd, 0)), runs: rest.reduce((sum, row) => sum + row.runs, 0) }];
}

/** Cents are enough for display; micro-dollars of float noise are not. */
function roundUsd(value: number): number {
  return Math.round(value * MICRO) / MICRO;
}

export function aggregateUsageBreakdown(
  entries: UsageEntry[],
  meta: Pick<UsageBreakdown, "periodDays" | "since" | "generatedAt" | "scope" | "visibility" | "source">,
  labels: BreakdownLabels = {},
): UsageBreakdown {
  return {
    ...meta,
    totalUsd: roundUsd(entries.reduce((sum, entry) => sum + entry.costUsd, 0)),
    runs: entries.length,
    byPerson: rowsBy(entries, "userId", labels),
    byEmployee: rowsBy(entries, "employeeId", labels),
    byThread: rowsBy(entries, "threadId", labels),
    byAutomation: rowsBy(entries, "automationId", labels),
    byModel: rowsBy(entries, "modelId", labels),
  };
}
