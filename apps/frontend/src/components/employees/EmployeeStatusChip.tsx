import type { JSX } from "react";
import { Activity, AlertCircle, Archive, CircleDashed, Clock, HelpCircle } from "../../icons";
import type { EmployeeStatus } from "../../agent-status";
import { formatTimeAgo } from "../../ui-helpers";

const TONE: Record<EmployeeStatus["kind"], string> = {
  "needs-you": "text-[var(--warning-fg)] border-[color-mix(in_oklch,var(--warning)_35%,transparent)]",
  working: "text-[var(--success-fg)] border-[color-mix(in_oklch,var(--success)_35%,transparent)]",
  quiet: "text-[var(--muted-foreground-2)] border-[var(--border-1)]",
  unavailable: "text-[var(--muted-foreground-2)] border-[var(--border-1)]",
  archived: "text-[var(--muted-foreground-2)] border-[var(--border-1)]",
  loading: "text-[var(--muted-foreground-3)] border-[var(--border-1)]",
};

export function employeeStatusText(status: EmployeeStatus): string {
  switch (status.kind) {
    case "needs-you": return `Needs you · ${status.count}`;
    case "working": return `Working · ${status.count}`;
    case "quiet": return status.lastActiveAt === null ? "No active work" : `No active work · last active ${formatTimeAgo(status.lastActiveAt)}`;
    case "unavailable": return "Status unavailable";
    case "archived": return "Archived";
    case "loading": return "Checking status…";
  }
}

const GLYPH = { "needs-you": AlertCircle, working: Activity, quiet: Clock, unavailable: HelpCircle, archived: Archive, loading: CircleDashed } as const;

/** Text plus glyph, never colour alone. There is no presence dot and no "Idle" or "Ready" claim. */
export function EmployeeStatusChip({ status }: { status: EmployeeStatus }): JSX.Element {
  const Glyph = GLYPH[status.kind];
  return <span
    data-employee-status={status.kind}
    className={`inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] leading-5 ${TONE[status.kind]}`}
  >
    <Glyph className="size-3.5 shrink-0" aria-hidden="true" />
    <span className="min-w-0 break-words">{employeeStatusText(status)}</span>
  </span>;
}
