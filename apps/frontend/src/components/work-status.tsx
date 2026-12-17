export type PlanningStatus = "proposed" | "backlog" | "todo" | "in-progress" | "in-review" | "done";

export const PLANNING_STATUS_LABELS: Record<PlanningStatus, string> = {
  proposed: "Proposed",
  backlog: "Backlog",
  todo: "Todo",
  "in-progress": "In progress",
  "in-review": "In review",
  done: "Done",
};

export const STATUS_TONE: Record<PlanningStatus, string> = {
  proposed: "text-sky-600 dark:text-sky-400",
  backlog: "text-zinc-400 dark:text-zinc-500",
  todo: "text-zinc-500 dark:text-zinc-400",
  "in-progress": "text-amber-600 dark:text-amber-400",
  "in-review": "text-violet-600 dark:text-violet-400",
  done: "text-green-600 dark:text-green-400",
};

/** Compact status glyph: the shape carries the meaning before colour does. */
export function WorkStatusGlyph({ status, size = 16, className = "" }: { status: PlanningStatus; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className={`shrink-0 ${STATUS_TONE[status]} ${className}`} aria-hidden>
      {status === "proposed" ? (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.2 2.2" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </>
      ) : null}
      {status === "backlog" ? <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.2 2.2" /> : null}
      {status === "todo" ? <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" /> : null}
      {status === "in-progress" ? (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 4a4 4 0 0 1 0 8Z" fill="currentColor" />
        </>
      ) : null}
      {status === "in-review" ? (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 4a4 4 0 0 1 0 8a4 4 0 0 1 0-8Z" fill="currentColor" />
        </>
      ) : null}
      {status === "done" ? (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="m5 8.2 2 2 4-4.2" fill="none" stroke="var(--background)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : null}
    </svg>
  );
}

export function planningStatusOf(status: string | undefined): PlanningStatus | null {
  return status === "proposed" || status === "backlog" || status === "todo" || status === "in-progress" || status === "in-review" || status === "done" ? status : null;
}
