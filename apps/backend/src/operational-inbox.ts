import {
  isActiveStatus,
  OPERATIONAL_DELEGATION_STALLED_MS,
  OPERATIONAL_STALLED_MS,
  RUN_DEADLINE_MS,
  type OperationalInboxItem,
  type OperationalInboxKind,
  type RunStatus,
} from "@shiba/shared";

export const OPERATIONAL_INBOX_ITEM_LIMIT = 200;

export interface InboxApprovalRecord {
  approvalId: string;
  task?: string;
  repoUrl?: string;
  kind?: string;
  createdAt: number;
  threadKey?: string;
}

export interface InboxAutomationOccurrenceRecord {
  id: string;
  scheduledAt: number;
  status?: string;
  outcome?: string;
  updatedAt?: number;
  approvalId?: string;
  runId?: string;
}

export interface InboxAutomationRecord {
  id: string;
  name?: string;
  prompt?: string;
  enabled?: boolean;
  occurrences?: InboxAutomationOccurrenceRecord[];
}

export interface InboxDelegationRecord {
  handoffId: string;
  roomId: string;
  roomTitle?: string;
  recipientLabel?: string;
  taskId?: string;
  status: string;
  createdAt: number;
  remainingBudget?: number;
  currentRootBudget?: number;
  runId?: string;
  hasProgress?: boolean;
}

export interface InboxRunRecord {
  runId: string;
  task?: string;
  status: RunStatus;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
  sandboxId?: string;
  sessionId?: string;
  checkpoint?: "queued" | "dispatching" | "executing" | "settling" | "terminal";
}

export interface InboxProcessRecord {
  sandboxId: string;
  leakedAt: number;
  error?: string;
  runId?: string;
  task?: string;
  sessionId?: string;
}

export interface OperationalInboxInput {
  now: number;
  approvals: InboxApprovalRecord[];
  automations: InboxAutomationRecord[];
  delegations: InboxDelegationRecord[];
  runs: InboxRunRecord[];
  processes: InboxProcessRecord[];
}

export interface OperationalInboxBuildResult {
  items: OperationalInboxItem[];
  counts: Record<OperationalInboxKind, number>;
  truncated: boolean;
}

const KIND_ORDER: OperationalInboxKind[] = [
  "approval",
  "automation",
  "delegation",
  "orphaned-run",
  "orphaned-process",
];

/** One-line preview text, cut with an ellipsis. */
export function clip(text: string | undefined, length = 140): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean;
}

function automationName(automation: InboxAutomationRecord): string {
  return clip(automation.name || automation.prompt || automation.id, 72) || automation.id;
}

function failedOccurrence(outcome: string | undefined): boolean {
  return outcome === "error" || outcome === "aborted" || outcome === "cancelled" ||
    outcome === "expired" || outcome === "unknown" || outcome === "queue-outcome-unknown" || outcome === "not-queued";
}

function activeOccurrence(occurrence: InboxAutomationOccurrenceRecord): boolean {
  if (occurrence.outcome === "approved" || occurrence.outcome === "running") return true;
  return occurrence.status === "queued" || occurrence.status === "queue-unknown";
}

/** Pure aggregation: classify already-scoped source records without any mutation. */
export function buildOperationalInbox(input: OperationalInboxInput): OperationalInboxBuildResult {
  const items: OperationalInboxItem[] = [];
  const counts = Object.fromEntries(KIND_ORDER.map((kind) => [kind, 0])) as Record<OperationalInboxKind, number>;
  const add = (item: OperationalInboxItem) => {
    counts[item.kind] += 1;
    items.push(item);
  };

  for (const approval of input.approvals) {
    const title = clip(approval.task, 96) || "Approval requested";
    add({
      id: `approval:${approval.approvalId}`,
      kind: "approval",
      severity: "action",
      state: "pending",
      title,
      detail: `${approval.kind || "run"} approval${approval.repoUrl ? ` for ${approval.repoUrl}` : ""}.`,
      createdAt: approval.createdAt,
      updatedAt: approval.createdAt,
      target: { surface: "approvals", approvalId: approval.approvalId },
      refs: { approvalId: approval.approvalId },
    });
  }

  for (const automation of input.automations) {
    for (const occurrence of automation.occurrences ?? []) {
      const updatedAt = occurrence.updatedAt ?? occurrence.scheduledAt;
      const age = input.now - updatedAt;
      const failed = failedOccurrence(occurrence.outcome);
      const stalled = activeOccurrence(occurrence) && age >= OPERATIONAL_STALLED_MS;
      if (!failed && !stalled) continue;
      // A pending approval already owns its triage row; do not duplicate it as cron state.
      if (occurrence.outcome === "approval-pending" && occurrence.approvalId) continue;
      const state = failed ? "failed" : "stalled";
      add({
        id: `automation:${automation.id}:${occurrence.id}`,
        kind: "automation",
        severity: failed ? "critical" : "warning",
        state,
        title: `${automationName(automation)} ${failed ? "failed" : "stalled"}`,
        detail: clip(`Occurrence ${occurrence.id} is ${occurrence.outcome || occurrence.status || "not progressing"}.`),
        createdAt: occurrence.scheduledAt,
        updatedAt,
        target: { surface: "automations", automationId: automation.id },
        refs: {
          automationId: automation.id,
          occurrenceId: occurrence.id,
          ...(occurrence.approvalId ? { approvalId: occurrence.approvalId } : {}),
          ...(occurrence.runId ? { runId: occurrence.runId } : {}),
        },
      });
    }
  }

  for (const delegation of input.delegations) {
    if (delegation.status !== "active") continue;
    const age = input.now - delegation.createdAt;
    const budget = delegation.currentRootBudget ?? delegation.remainingBudget;
    const budgetExhausted = typeof budget === "number" && budget <= 0;
    const noProgress = delegation.hasProgress !== true;
    const stalled =
      (budgetExhausted && noProgress && age >= 10 * 60 * 1000) ||
      (!delegation.runId && noProgress && age >= OPERATIONAL_DELEGATION_STALLED_MS);
    if (!stalled) continue;
    add({
      id: `delegation:${delegation.handoffId}`,
      kind: "delegation",
      severity: budgetExhausted ? "critical" : "warning",
      state: budgetExhausted ? "budget-exhausted" : "not-started",
      title: `${delegation.recipientLabel || "An employee"} did not start the work`,
      detail: budgetExhausted
        ? "The delegation budget is exhausted and no progress has been recorded."
        : "No executor run or progress has been recorded for this delegation.",
      createdAt: delegation.createdAt,
      updatedAt: delegation.createdAt,
      target: { surface: "threads", roomId: delegation.roomId, handoffId: delegation.handoffId },
      refs: { handoffId: delegation.handoffId, roomId: delegation.roomId, ...(delegation.runId ? { runId: delegation.runId } : {}) },
    });
  }

  for (const run of input.runs) {
    if (run.archivedAt !== undefined) continue;
    const staleActive = isActiveStatus(run.status) && input.now - run.updatedAt >= RUN_DEADLINE_MS;
    // `unknown` is itself terminal outcome evidence: a terminal checkpoint only
    // means the uncertain execution finished, not that it is safe to hide.
    const unknownOutcome = run.status === "unknown";
    if (!staleActive && !unknownOutcome) continue;
    add({
      id: `orphaned-run:${run.runId}`,
      kind: "orphaned-run",
      severity: "critical",
      state: unknownOutcome ? "outcome-unknown" : "no-progress",
      title: clip(run.task, 96) || `Run ${run.runId}`,
      detail: unknownOutcome
        ? "The run outcome is unknown; inspect it before retrying."
        : `Still marked ${run.status}, but no progress has been recorded within the run deadline.`,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      target: { surface: "work", runId: run.runId, ...(run.sessionId ? { sessionId: run.sessionId } : {}) },
      refs: {
        runId: run.runId,
        ...(run.sessionId ? { sessionId: run.sessionId } : {}),
        ...(run.sandboxId ? { sandboxId: run.sandboxId } : {}),
      },
    });
  }

  for (const process of input.processes) {
    add({
      id: `orphaned-process:${process.sandboxId}`,
      kind: "orphaned-process",
      severity: "critical",
      state: "leaked-container",
      title: process.task ? clip(process.task, 96) : `Sandbox ${process.sandboxId}`,
      detail: clip(process.error || "Sandbox teardown failed; the process may still be running.", 180),
      createdAt: process.leakedAt,
      updatedAt: process.leakedAt,
      target: process.runId
        ? { surface: "work", runId: process.runId, ...(process.sessionId ? { sessionId: process.sessionId } : {}) }
        : { surface: "activity" },
      refs: {
        sandboxId: process.sandboxId,
        ...(process.runId ? { runId: process.runId } : {}),
        ...(process.sessionId ? { sessionId: process.sessionId } : {}),
      },
    });
  }

  const severityRank = { critical: 0, warning: 1, action: 2 } as const;
  items.sort((a, b) =>
    severityRank[a.severity] - severityRank[b.severity] ||
    b.updatedAt - a.updatedAt ||
    a.id.localeCompare(b.id),
  );
  return {
    items: items.slice(0, OPERATIONAL_INBOX_ITEM_LIMIT),
    counts,
    truncated: items.length > OPERATIONAL_INBOX_ITEM_LIMIT,
  };
}
