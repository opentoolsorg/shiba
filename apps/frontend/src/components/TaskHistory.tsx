import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Circle,
  Clock,
  ListChecks,
  LoaderCircle,
  RotateCcw,
  Square,
  TriangleAlert,
} from "lucide-react";

export type TaskHistoryStatus =
  | "submitting"
  | "pending_approval"
  | "pending"
  | "running"
  | "completed"
  | "error"
  | "aborted"
  | "cancelled"
  | "unknown"
  | "rejected"
  | "expired";

export interface TaskHistoryAttempt {
  attempt: number;
  runId?: string;
  approvalId?: string;
  status: TaskHistoryStatus;
  updatedAt: number;
  error?: string;
  retryable?: boolean;
}

export interface TaskHistoryItem {
  taskId: string;
  title: string;
  updatedAt: number;
  attempts: TaskHistoryAttempt[];
}

export interface TaskHistoryProps {
  tasks: TaskHistoryItem[];
  loading?: boolean;
  error?: string | null;
  onRetry?: (taskId: string) => void;
  onCancel?: (taskId: string, attempt: number) => void;
  onSelectRun?: (runId: string) => void;
  className?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  "aria-label"?: string;
}

export function isTaskHistoryRetryable(attempt: TaskHistoryAttempt): boolean {
  return (
    attempt.retryable !== false &&
    ["error", "aborted", "cancelled", "rejected", "expired"].includes(attempt.status)
  );
}

function TaskStatusIcon({ status }: { status: TaskHistoryStatus }) {
  switch (status) {
    case "completed":
      return (
        <CheckCircle2
          className="h-4 w-4 shrink-0 text-[var(--muted-foreground-3)]"
          aria-label="Completed"
        />
      );
    case "running":
    case "submitting":
      return (
        <LoaderCircle
          className="h-4 w-4 shrink-0 animate-spin text-blue-500 dark:text-blue-400"
          aria-label="Running"
        />
      );
    case "pending":
    case "pending_approval":
      return (
        <Clock
          className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400"
          aria-label="Pending"
        />
      );
    case "error":
    case "aborted":
    case "rejected":
    case "expired":
      return (
        <AlertCircle
          className="h-4 w-4 shrink-0 text-rose-500 dark:text-rose-400"
          aria-label="Error"
        />
      );
    case "cancelled":
      return (
        <Ban
          className="h-4 w-4 shrink-0 text-[var(--muted-foreground-3)]"
          aria-label="Cancelled"
        />
      );
    case "unknown":
      return (
        <TriangleAlert
          className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400"
          aria-label="Unknown"
        />
      );
    default:
      return (
        <Circle
          className="h-4 w-4 shrink-0 text-[var(--muted-foreground-3)]"
          aria-label="Todo"
        />
      );
  }
}

export function TaskHistory({
  tasks,
  loading = false,
  error,
  onRetry,
  onCancel,
  onSelectRun,
  className = "",
  emptyTitle = "No task attempts yet.",
  emptyDescription,
  "aria-label": ariaLabel = "Task list",
}: TaskHistoryProps) {
  return (
    <section
      aria-label={ariaLabel}
      className={`flex w-full flex-1 flex-col ${className}`.trim()}
    >
      {error ? (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-[var(--destructive-fg)] dark:border-rose-900/50 dark:bg-rose-950/20"
        >
          {error}
        </div>
      ) : null}

      {loading ? (
        <div role="status" aria-busy="true" className="flex min-h-[240px] flex-1 flex-col gap-4 p-6 select-none">
          <span className="sr-only">Loading tasks…</span>
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3" aria-hidden="true">
              <div className="skeleton size-4 shrink-0 rounded-full" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="skeleton h-3.5 w-2/5" />
                <div className="skeleton h-3 w-3/5" />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {!loading && tasks.length === 0 ? (
        <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center p-8 text-center select-none">
          <ListChecks
            className="mb-2 h-8 w-8 stroke-[1.5] text-[var(--muted-foreground-3)]"
            aria-hidden="true"
          />
          <h3 className="text-sm font-bold text-[var(--fg)]">
            {emptyTitle}
          </h3>
          {emptyDescription ? (
            <p className="mt-1 text-sm text-[var(--muted-foreground-1)]">
              {emptyDescription}
            </p>
          ) : null}
        </div>
      ) : null}

      {!loading && tasks.length > 0 ? (
        <ul className="flex w-full flex-col gap-0.5">
          {tasks.map((task) => {
            const latest = task.attempts.at(-1);
            if (!latest) return null;
            const latestRunId = latest.runId;
            const active =
              latest.status === "pending" ||
              latest.status === "running" ||
              latest.status === "pending_approval" ||
              latest.status === "submitting";
            const retryable = isTaskHistoryRetryable(latest);

            return (
              <li
                key={task.taskId}
                data-testid={`task-history-${task.taskId}`}
                className="group flex flex-col rounded-lg transition-colors hover:bg-[var(--panel)]"
              >
                <div className="flex min-h-[36px] items-center justify-between gap-3 px-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <TaskStatusIcon status={latest.status} />
                    <span className="truncate text-sm font-medium text-[var(--fg)]">
                      {task.title || "Untitled task"}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs tabular-nums text-[var(--muted-foreground-3)]">
                      {task.attempts.length}{" "}
                      {task.attempts.length === 1 ? "attempt" : "attempts"} · latest{" "}
                      {latest.status.replaceAll("_", " ")}
                    </span>

                    {latestRunId && onSelectRun ? (
                      <button
                        type="button"
                        onClick={() => onSelectRun(latestRunId)}
                        className="inline-flex items-center rounded px-2 py-0.5 text-xs text-[var(--muted-foreground-1)] hover:bg-[var(--border-1)] max-lg:min-h-11 max-lg:min-w-11 max-lg:justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      >
                        Open
                      </button>
                    ) : null}

                    {active && onCancel ? (
                      <button
                        type="button"
                        onClick={() => onCancel(task.taskId, latest.attempt)}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-[var(--destructive-fg)] hover:bg-rose-50 dark:hover:bg-rose-950/30 max-lg:min-h-11 max-lg:min-w-11 max-lg:justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      >
                        <Square size={12} aria-hidden="true" /> Cancel
                      </button>
                    ) : null}

                    {retryable && onRetry ? (
                      <button
                        type="button"
                        onClick={() => onRetry(task.taskId)}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/30 max-lg:min-h-11 max-lg:min-w-11 max-lg:justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      >
                        <RotateCcw size={12} aria-hidden="true" /> Retry
                      </button>
                    ) : null}
                  </div>
                </div>

                {latest.status === "unknown" ? (
                  <p className="flex items-center gap-1 px-2.5 pb-2 pt-0.5 text-xs text-[var(--warning-fg)]">
                    <TriangleAlert size={12} aria-hidden="true" /> Outcome uncertain;
                    inspect before retrying.
                  </p>
                ) : null}

                {latest.error ? (
                  <p className="line-clamp-2 px-2.5 pb-2 pt-0.5 text-xs text-[var(--destructive-fg)]">
                    {latest.error}
                  </p>
                ) : null}

                {task.attempts.length > 1 ? (
                  <ol
                    aria-label="Attempts"
                    className="mx-2.5 mb-2 space-y-1 border-l border-[var(--border-1)] pl-3"
                  >
                    {task.attempts.map((attempt) => (
                      <li
                        key={`${task.taskId}:${attempt.attempt}`}
                        className="flex items-center justify-between gap-3 text-[12px] text-[var(--muted-foreground-3)]"
                      >
                        <span>Attempt {attempt.attempt}</span>
                        <span>
                          {attempt.status.replaceAll("_", " ")}
                          {attempt.runId
                            ? ` · ${attempt.runId}`
                            : attempt.approvalId
                              ? ` · approval ${attempt.approvalId}`
                              : ""}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

