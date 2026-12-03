/**
 * Operational inbox wire contract shared by the Worker aggregation endpoint
 * and the dashboard triage view. It is intentionally read-only: targets point
 * back to the surface that owns the mutation.
 */
export type OperationalInboxKind =
  | "approval"
  | "automation"
  | "delegation"
  | "orphaned-run"
  | "orphaned-process";

export type OperationalInboxSeverity = "action" | "warning" | "critical";

export type OperationalInboxSurface =
  | "approvals"
  | "automations"
  | "work"
  | "threads"
  | "activity";

export type OperationalInboxSource =
  | "approvals"
  | "automations"
  | "delegations"
  | "orchestrators";

export interface OperationalInboxTarget {
  surface: OperationalInboxSurface;
  approvalId?: string;
  automationId?: string;
  runId?: string;
  /** Dashboard web-session id whose run registry owns `runId`, when applicable. */
  sessionId?: string;
  roomId?: string;
  handoffId?: string;
}

export interface OperationalInboxItem {
  id: string;
  kind: OperationalInboxKind;
  severity: OperationalInboxSeverity;
  state: string;
  title: string;
  detail: string;
  createdAt: number;
  updatedAt: number;
  target: OperationalInboxTarget;
  refs?: {
    approvalId?: string;
    automationId?: string;
    occurrenceId?: string;
    handoffId?: string;
    roomId?: string;
    runId?: string;
    sessionId?: string;
    sandboxId?: string;
  };
}

export interface OperationalInboxResponse {
  generatedAt: number;
  truncated: boolean;
  /** True when at least one source failed or was only partially readable. */
  incomplete?: boolean;
  incompleteSources?: OperationalInboxSource[];
  items: OperationalInboxItem[];
  counts: Record<OperationalInboxKind, number>;
}

/** Active automation/delegation work is triaged after the run deadline window. */
export const OPERATIONAL_STALLED_MS = 45 * 60 * 1000;
/** A never-started delegation needs attention sooner than an executing run. */
export const OPERATIONAL_DELEGATION_STALLED_MS = 30 * 60 * 1000;
