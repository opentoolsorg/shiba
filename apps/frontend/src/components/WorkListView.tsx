import { ChevronRight, ListChecks } from "lucide-react";
import { type JSX, type KeyboardEvent, useState } from "react";
import type { TeamWorkItem } from "../team-work-items";
import { avatarStatusFromTask } from "../agent-mascots";
import { AgentAvatar } from "./AgentAvatar";
import type { TaskDetailAgent } from "./TaskDetailPanel";
import { viewButtonClass } from "./ui/ViewChrome";

export type WorkListGroup = "backlog" | "todo" | "in_progress" | "in_review" | "done";

export const WORK_LIST_GROUPS: readonly { id: WorkListGroup; label: string }[] = [
  { id: "in_review", label: "In review" },
  { id: "in_progress", label: "In progress" },
  { id: "todo", label: "Todo" },
  { id: "backlog", label: "Backlog" },
  { id: "done", label: "Done" },
];

/** A failed outcome is its own state in the product contract, never "awaiting review". Personal Work shows it as a separate group. */
export type WorkStatusGroup = WorkListGroup | "failed";

/** Run and thread statuses that end in failure: the contract's "error or unknown" plus aborted. */
const FAILED_STATUSES: ReadonlySet<string> = new Set(["error", "failed", "aborted", "unknown"]);

export function isFailedStatus(status: string | undefined): boolean {
  return status !== undefined && FAILED_STATUSES.has(status.toLowerCase().replace(/[\s-]/g, "_"));
}

/** Maps the server's run-oriented status onto the five planning groups. */
export function workListGroup(status: string): WorkListGroup {
  switch (status.toLowerCase().replace(/[\s-]/g, "_")) {
    case "backlog":
    case "unknown":
      return "backlog";
    case "running":
    case "in_progress":
    case "blocked":
      return "in_progress";
    case "needs_approval":
    case "in_review":
      return "in_review";
    case "completed":
    case "done":
    case "cancelled":
      return "done";
    default:
      return "todo";
  }
}

export function WorkStatusIcon({
  group,
  className = "size-4",
}: {
  group: WorkStatusGroup;
  className?: string;
}): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 ${className}`}>
      {group === "backlog" ? (
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          strokeWidth="1.5"
          strokeDasharray="2.4 2"
          className="stroke-[var(--muted)]"
        />
      ) : group === "todo" ? (
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          strokeWidth="1.5"
          className="stroke-[var(--muted)]"
        />
      ) : group === "in_progress" ? (
        <g className="stroke-[var(--warning-fg)] fill-[var(--warning-fg)]">
          <circle cx="8" cy="8" r="6" fill="none" strokeWidth="1.5" />
          <path d="M8 4a4 4 0 0 1 0 8z" stroke="none" />
        </g>
      ) : group === "in_review" ? (
        <g className="stroke-[var(--accent)] fill-[var(--accent)]">
          <circle cx="8" cy="8" r="6" fill="none" strokeWidth="1.5" />
          <circle cx="8" cy="8" r="2.5" stroke="none" />
        </g>
      ) : group === "failed" ? (
        <g className="stroke-[var(--destructive)]">
          <circle cx="8" cy="8" r="6" fill="none" strokeWidth="1.5" />
          <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" fill="none" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      ) : (
        <g>
          <circle cx="8" cy="8" r="7" className="fill-[var(--success)]" />
          <path
            d="M5 8.2l2 2 4-4.2"
            fill="none"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-white"
          />
        </g>
      )}
    </svg>
  );
}


function dueLabel(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function taskStateLabel(task: TeamWorkItem): { label: string; className: string } | null {
  if (task.blocked || task.status === "blocked") return { label: "Blocked", className: "text-[var(--danger-fg)]" };
  if (workListGroup(task.status) === "in_review") return { label: "Ready for review", className: "text-[var(--accent)]" };
  return null;
}

function WorkRowMetadata({ task }: { task: TeamWorkItem }): JSX.Element {
  const state = taskStateLabel(task);
  const due = dueLabel(task.endDate);
  if (!state && !task.roomTitle && !due) return <span className="hidden sm:block" />;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs sm:flex-nowrap sm:justify-end">
      {state ? <span className={`shrink-0 font-medium ${state.className}`}>{state.label}</span> : null}
      {task.roomTitle ? <span className="hidden max-w-40 truncate sm:inline text-[var(--muted)]" title={task.roomTitle}>{task.roomTitle}</span> : null}
      {due ? <span className="shrink-0 tabular-nums text-[var(--muted)]">{due}</span> : null}
    </span>
  );
}

function AssigneeSlot({ task, agents }: { task: TeamWorkItem; agents: readonly TaskDetailAgent[] }): JSX.Element {
  const id = task.assigneeActorId ?? task.assigneeUserId ?? task.ownerId;
  const name = task.assigneeName ?? id;
  if (!id || !name) {
    return (
      <span
        role="img"
        aria-label="Unassigned"
        className="size-5 shrink-0 rounded-full border border-dashed border-[var(--border-3)]"
      />
    );
  }
  const agent = agents.find((item) => item.id === id);
  return <AgentAvatar id={id} name={name} mascotPreset={agent?.mascotPreset} look={agent?.look} role={agent?.role} status={avatarStatusFromTask(task.status)} size={20} />;
}

/** Footer prompt shared by the team and personal lists; the handler only opens the create flow. */
export function WorkListFooter({ onNewTask }: { onNewTask: () => void }): JSX.Element {
  return (
    <div className="mt-2 flex items-center justify-between gap-3 border-t border-[var(--border-1)] px-4 py-3 text-xs text-[var(--muted-foreground-2)]">
      <span>Have something in mind?</span>
      <button type="button" onClick={onNewTask} className={viewButtonClass}>
        Describe a new task
      </button>
    </div>
  );
}

export interface WorkListViewProps {
  tasks: TeamWorkItem[];
  agents?: readonly TaskDetailAgent[];
  selectedId?: string;
  onOpen: (id: string) => void;
  onToggleDone: (id: string) => void;
  /** False when only a reviewer or admin may mark the task done; its done toggle is then disabled. */
  canComplete?: (task: TeamWorkItem) => boolean;
  /** Renders the "Describe a new task" footer; omit when creating is unavailable. */
  onNewTask?: () => void;
  /** First load has not answered yet: show a placeholder, never the empty state. */
  loading?: boolean;
  /** Load failure; replaces the list so stale or empty data is never presented as real. */
  error?: string;
  /** Retries the failed load; the Retry button renders only when given. */
  onRetry?: () => void;
  /** Active search text; an empty result then reads as "no matches", not "no tasks". */
  query?: string;
  onClearQuery?: () => void;
}

export function WorkListView({
  tasks,
  agents = [],
  selectedId,
  onOpen,
  onToggleDone,
  canComplete,
  onNewTask,
  loading = false,
  error,
  onRetry,
  query = "",
  onClearQuery,
}: WorkListViewProps): JSX.Element {
  const [collapsed, setCollapsed] = useState<ReadonlySet<WorkListGroup>>(new Set());
  const visible = tasks.filter((task) => !task.archived);
  const searchText = query.trim();

  if (error) {
    return (
      <section aria-label="Task list" className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-16 text-center">
        <p role="alert" className="max-w-md text-sm text-[var(--destructive-fg)]">{error}</p>
        {onRetry ? (
          <button type="button" onClick={onRetry} className={viewButtonClass}>
            Retry
          </button>
        ) : null}
      </section>
    );
  }

  if (visible.length === 0 && loading) {
    return (
      <section aria-label="Task list" aria-busy="true" className="flex flex-1 flex-col gap-2 px-4 py-4">
        <p role="status" className="text-xs text-[var(--muted-foreground-2)]">Loading tasks…</p>
        {[0, 1, 2].map((row) => (
          <div key={row} aria-hidden="true" className="h-9 rounded-md bg-[var(--surface-subtle)] motion-safe:animate-pulse" />
        ))}
      </section>
    );
  }

  if (visible.length === 0) {
    return (
      <section
        aria-label="Task list"
        className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-16 text-center"
      >
        <ListChecks className="size-8 text-[var(--muted-foreground-3)]" aria-hidden="true" />
        {searchText ? (
          <>
            <p className="text-sm font-medium text-[var(--fg)]">No tasks match “{searchText}”</p>
            {onClearQuery ? (
              <button type="button" onClick={onClearQuery} className={viewButtonClass}>
                Clear search
              </button>
            ) : null}
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-[var(--fg)]">No tasks yet</p>
            {onNewTask ? (
              <>
                <p className="text-xs text-[var(--muted-foreground-1)]">New tasks land in Todo.</p>
                <button type="button" onClick={onNewTask} className={viewButtonClass}>
                  Describe a new task
                </button>
              </>
            ) : null}
          </>
        )}
      </section>
    );
  }

  const toggleGroup = (id: WorkListGroup) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-work-row]"));
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (index === -1) return;
    event.preventDefault();
    rows[
      Math.min(rows.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))
    ]?.focus();
  };

  return (
    <section
      aria-label="Task list"
      className="flex flex-1 flex-col overflow-y-auto py-2"
      onKeyDown={moveFocus}
    >
      {WORK_LIST_GROUPS.map((group) => {
        const rows = visible.filter((task) => workListGroup(task.status) === group.id);
        if (rows.length === 0) return null;
        const open = !collapsed.has(group.id);
        const listId = `work-list-group-${group.id}`;
        return (
          <div key={group.id} className="mb-1">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => toggleGroup(group.id)}
              className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-xs font-medium text-[var(--fg)] hover:bg-[var(--panel)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
            >
              <ChevronRight
                aria-hidden="true"
                className={`size-3.5 text-[var(--muted-foreground-3)] motion-safe:transition-transform ${open ? "rotate-90" : ""}`}
              />
              <WorkStatusIcon group={group.id} className="size-3.5" />
              <span>{group.label}</span>
              <span className="tabular-nums text-[var(--muted-foreground-3)]">{rows.length}</span>
            </button>
            {open ? (
              <ul id={listId} aria-label={group.label}>
                {rows.map((task) => {
                  const selected = task.id === selectedId;
                  const done = group.id === "done";
                  return (
                    <li
                      key={task.id}
                      className={`flex items-start gap-2 px-4 sm:items-center ${selected ? "bg-[var(--panel)]" : "hover:bg-[var(--surface-subtle)]"}`}
                    >
                      <button
                        type="button"
                        aria-label={
                          done ? `Mark ${task.title} not done` : `Mark ${task.title} done`
                        }
                        aria-pressed={done}
                        disabled={!done && canComplete?.(task) === false}
                        title={!done && canComplete?.(task) === false ? "Only the reviewer or a workspace admin can mark this done" : undefined}
                        onClick={() => onToggleDone(task.id)}
                        className="mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-3)] hover:bg-[var(--panel)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] sm:mt-0"
                      >
                        <WorkStatusIcon group={group.id} />
                      </button>
                      <button
                        type="button"
                        data-work-row
                        aria-current={selected ? "true" : undefined}
                        onClick={() => onOpen(task.id)}
                        className="flex min-w-0 flex-1 items-start gap-3 rounded py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] sm:items-center"
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3">
                          <span
                            className={`min-w-0 flex-1 truncate text-sm ${done ? "text-[var(--muted-foreground-1)]" : "text-[var(--fg)]"}`}
                          >
                            {task.title || "Untitled task"}
                          </span>
                          <WorkRowMetadata task={task} />
                        </span>
                        <AssigneeSlot task={task} agents={agents} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        );
      })}
      {onNewTask ? <WorkListFooter onNewTask={onNewTask} /> : null}
    </section>
  );
}
