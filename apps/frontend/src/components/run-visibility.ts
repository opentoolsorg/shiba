import type { RetainedRun } from "../types";
import { statusLabel } from "../ui-helpers";

/** A pending run carrying budgetHold is paused behind a budget-override approval, not merely waiting in line. */
export function isBudgetHeldRun(run: Pick<RetainedRun, "status" | "budgetHold">): boolean {
  return run.status === "pending" && run.budgetHold !== undefined;
}

/** User-facing execution state for work surfaces; unknown fields stay unknown rather than becoming progress. */
export function runVisibilityLabel(run: Pick<RetainedRun, "status" | "budgetHold">): string {
  return isBudgetHeldRun(run) ? "Paused for budget approval" : statusLabel(run.status);
}

const PERIOD_LABELS: Record<"daily" | "monthly" | "run", string> = {
  daily: "daily",
  monthly: "monthly",
  run: "per-run",
};

/** Human-readable budget periods recorded on the hold, with no invented limit when the list is empty. */
export function budgetHoldPeriodLabel(run: Pick<RetainedRun, "budgetHold">): string {
  const periods = run.budgetHold?.blockedPeriods.map((period) => PERIOD_LABELS[period]).filter(Boolean) ?? [];
  return periods.length > 0 ? `${periods.join(" and ")} spending limit` : "configured spending limit";
}
