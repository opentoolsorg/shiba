import { ChevronDown, ListChecks } from "lucide-react";
import { type JSX, type KeyboardEvent, useState } from "react";
import { isRoomTask, teamWorkReviewerActor, type TeamWorkItem, type TeamWorkReviewerCandidate } from "../team-work-items";
import { useRowLimit } from "../row-limit";
import type { TaskDetailAgent } from "./TaskDetailPanel";
import { viewButtonClass } from "./ui/ViewChrome";
import { sortByWorkOrder } from "./work-order";
import { OwnerAvatar, WorkOwnerMenuPicker, WorkStatusMenuPicker } from "./work-pickers";
import { dueTone, formatWorkDate, isWorkDate, toWorkDate } from "./work-dates";
import { type PlanningStatus, WorkStatusGlyph } from "./work-status";

export type WorkListGroup = "proposed" | "backlog" | "todo" | "in_progress" | "in_review" | "done";

export function planningStatusForGroup(group: WorkListGroup): PlanningStatus {
  return group.replace("_", "-") as PlanningStatus;
}

export function groupForPlanningStatus(status: PlanningStatus): WorkListGroup {
  return status.replace("-", "_") as WorkListGroup;
}

export const WORK_LIST_GROUPS: readonly { id: WorkListGroup; label: string }[] = [
  { id: "proposed", label: "Proposed" },
  { id: "in_review", label: "In review" },
  { id: "in_progress", label: "In progress" },
  { id: "todo", label: "Todo" },
  { id: "backlog", label: "Backlog" },
  { id: "done", label: "Done" },
];

/** A failed or cancelled outcome is its own state in the product contract, never "awaiting review" or "done". */
export type WorkStatusGroup = WorkListGroup | "failed" | "cancelled";

const LIST_SECTIONS: readonly { id: WorkListGroup | "cancelled"; label: string }[] = [...WORK_LIST_GROUPS, { id: "cancelled", label: "Cancelled" }];
const listSection = (task: TeamWorkItem) => task.status === "cancelled" ? "cancelled" : workListGroup(task.status);

/** Run and thread statuses that end in failure: the contract's "error or unknown" plus aborted. */
const FAILED_STATUSES: ReadonlySet<string> = new Set(["error", "failed", "aborted", "unknown"]);

export function isFailedStatus(status: string | undefined): boolean {
  return status !== undefined && FAILED_STATUSES.has(status.toLowerCase().replace(/[\s-]/g, "_"));
}

/** Maps the server's run-oriented status onto the five planning groups. */
export function workListGroup(status: string): WorkListGroup {
  switch (status.toLowerCase().replace(/[\s-]/g, "_")) {
    case "proposed":
      return "proposed";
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

function planningStatus(group: WorkListGroup): PlanningStatus {
  return group.replace("_", "-") as PlanningStatus;
}

export function WorkStatusIcon({
  group,
  className = "size-4",
}: {
  group: WorkStatusGroup;
  className?: string;
}): JSX.Element {
  if (group !== "failed" && group !== "cancelled") return <WorkStatusGlyph status={planningStatus(group)} size={16} className={className} />;
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 ${className}`}>
      <g className={group === "failed" ? "stroke-(--destructive)" : "stroke-(--muted-foreground-3)"}>
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="1.5" />
        <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" fill="none" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

function dueLabel(task: TeamWorkItem): { label: string; className: string } | null {
  if (!task.endDate || !isWorkDate(task.endDate) || workListGroup(task.status) === "done") return null;
  const today = toWorkDate(new Date());
  const tone = dueTone(task.endDate, false, today);
  const tones = {
    overdue: "text-red-600 dark:text-red-400",
    soon: "text-amber-600 dark:text-amber-400",
    later: "text-(--muted-foreground-2)",
    none: "text-(--muted-foreground-2)",
  } as const;
  return { label: formatWorkDate(task.endDate, today), className: tones[tone] };
}

function Tag({ children, tone }: { children: string; tone: "danger" | "attention" }) {
  const tones = {
    danger: "bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400",
    attention: "bg-(--primary-soft) text-(--text-link)",
  } as const;
  return <span className={`inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-[5px] px-1.5 text-[11.5px] ${tones[tone]}`}>{children}</span>;
}

function WorkRowMetadata({ task, tasks, viewerActorId }: { task: TeamWorkItem; tasks: readonly TeamWorkItem[]; viewerActorId?: string }): JSX.Element {
  const due = dueLabel(task);
  const parent = task.parentId ? tasks.find((item) => item.id === task.parentId) : undefined;
  const readyForReview = workListGroup(task.status) === "in_review" && (viewerActorId === undefined || teamWorkReviewerActor(task) === viewerActorId);
  if (!task.blocked && !readyForReview && !parent && !task.roomTitle && !due) return <span className="hidden sm:block" />;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:flex-nowrap sm:justify-end">
      {task.blocked || task.status === "blocked" ? <Tag tone="danger">Blocked</Tag> : null}
      {readyForReview ? <Tag tone="attention">Ready for review</Tag> : null}
      {parent ? <span className="hidden max-w-32 truncate text-(--muted-foreground-2) lg:inline" title={parent.title}>in {parent.title}</span> : null}
      {task.roomTitle ? <span className="hidden max-w-40 truncate text-(--muted-foreground-2) sm:inline" title={task.roomTitle}>{task.roomTitle}</span> : null}
      {due ? <span className={`shrink-0 tabular-nums ${due.className}`}>{due.label}</span> : null}
    </span>
  );
}

function AssigneeSlot({
  task,
  agents,
  owners,
  editable,
  onChange,
}: {
  task: TeamWorkItem;
  agents: readonly TaskDetailAgent[];
  owners: readonly TeamWorkReviewerCandidate[];
  editable: boolean;
  onChange?: (ownerId: string | null) => void;
}): JSX.Element {
  const id = task.assigneeActorId ?? task.assigneeUserId ?? task.ownerId;
  const name = task.assigneeName ?? owners.find((owner) => owner.id === id)?.name ?? id;
  const owner = id && name ? owners.find((candidate) => candidate.id === id) ?? { id, name } : null;
  const avatar = <OwnerAvatar owner={owner} agents={agents} forceAgent={task.assigneeKind === "agent"} />;
  if (!editable || !onChange) return avatar;
  return (
    <span className="relative z-10 flex size-7 shrink-0 items-center justify-center *:shrink-0">
      <WorkOwnerMenuPicker
        value={id}
        owners={owners}
        agents={agents}
        label={`Owner of ${task.title}`}
        trigger={avatar}
        onChange={onChange}
      />
    </span>
  );
}

export interface WorkListViewProps {
  tasks: TeamWorkItem[];
  agents?: readonly TaskDetailAgent[];
  owners?: readonly TeamWorkReviewerCandidate[];
  selectedId?: string;
  viewerActorId?: string;
  onOpen: (id: string) => void;
  onToggleDone: (id: string) => void;
  /** Updates a workspace task; enables status changes, inline rename and assignee selection. */
  onUpdateTask?: (id: string, patch: { status?: TeamWorkItem["status"]; title?: string; ownerId?: string | null }) => void;
  /** False when only a reviewer or admin may mark the task done; Done is then unavailable. */
  canComplete?: (task: TeamWorkItem) => boolean;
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

const PAGE_SIZE = 100;

export function WorkListView({
  tasks,
  agents = [],
  owners = [],
  selectedId,
  viewerActorId,
  onOpen,
  onToggleDone,
  onUpdateTask,
  canComplete,
  loading = false,
  error,
  onRetry,
  query = "",
  onClearQuery,
}: WorkListViewProps): JSX.Element {
  const [collapsed, setCollapsed] = useState<ReadonlySet<WorkStatusGroup>>(new Set(["done", "cancelled"]));
  const [shown, setShown] = useState<Partial<Record<WorkStatusGroup, number>>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const visible = sortByWorkOrder(tasks.filter((task) => !task.archived));
  const rowLimit = useRowLimit(visible.length);
  const searchText = query.trim();

  if (error) {
    return (
      <section aria-label="Task list" className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-16 text-center">
        <p role="alert" className="max-w-md text-sm text-(--destructive-fg)">{error}</p>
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
        <p role="status" className="text-xs text-(--muted-foreground-2)">Loading tasks…</p>
        {[0, 1, 2].map((row) => (
          <div key={row} aria-hidden="true" className="h-9 rounded-md bg-(--surface-subtle) motion-safe:animate-pulse" />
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
        <ListChecks className="size-8 text-(--muted-foreground-3)" aria-hidden="true" />
        {searchText ? (
          <>
            <p className="text-sm font-medium text-(--fg)">No tasks match “{searchText}”</p>
            {onClearQuery ? (
              <button type="button" onClick={onClearQuery} className={viewButtonClass}>
                Clear search
              </button>
            ) : null}
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-(--fg)">No tasks yet</p>
            <p className="text-xs text-(--muted-foreground-1)">Describe a task below. It lands in Todo.</p>
          </>
        )}
      </section>
    );
  }

  const toggleGroup = (id: WorkStatusGroup) =>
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

  const changeStatus = (task: TeamWorkItem, group: WorkListGroup) => {
    if (group === workListGroup(task.status)) return;
    if (group === "done" && canComplete?.(task) === false) return;
    if (onUpdateTask) onUpdateTask(task.id, { status: group.replace("_", "-") as TeamWorkItem["status"] });
    else if (group === "done" || workListGroup(task.status) === "done") onToggleDone(task.id);
  };

  const commitRename = (task: TeamWorkItem) => {
    const title = editingTitle.trim();
    setEditingId(null);
    if (title && title !== task.title) onUpdateTask?.(task.id, { title });
  };

  return (
    <section
      aria-label="Task list"
      className="flex flex-1 flex-col overflow-y-auto py-2"
      onKeyDown={moveFocus}
    >
      {LIST_SECTIONS.map((group) => {
        const rows = sortByWorkOrder(visible.filter((task) => listSection(task) === group.id));
        if (rows.length === 0) return null;
        const open = !collapsed.has(group.id);
        const limit = shown[group.id] ?? PAGE_SIZE;
        const listId = `work-list-group-${group.id}`;
        return (
          <div key={group.id} className="mb-1" role="rowgroup" data-testid={`work-group-${group.id}`}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => toggleGroup(group.id)}
              className="flex w-full items-center gap-2.5 px-6 pb-1.5 pt-5 text-left text-[13px] font-medium text-(--fg) hover:bg-(--surface-subtle) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring)"
            >
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 text-(--muted-foreground-3) motion-safe:transition-transform ${open ? "" : "-rotate-90"}`}
              />
              <WorkStatusIcon group={group.id} className="size-4" />
              <span>{group.label}</span>
              <span className="font-normal tabular-nums text-(--muted-foreground-3)">{rows.length}</span>
              {group.id === "proposed" ? <span className="hidden truncate font-normal text-(--muted-foreground-2) sm:inline">Agents want to do these. Approve to start them.</span> : null}
            </button>
            {open ? (
              <ul id={listId} aria-label={group.label}>
                {rows.slice(0, Math.min(limit, rowLimit)).map((task) => {
                  const selected = task.id === selectedId;
                  const done = group.id === "done";
                  const planning = workListGroup(task.status);
                  const inRoom = isRoomTask(task);
                  const editable = Boolean(onUpdateTask) && !inRoom;
                  const editing = editingId === task.id;
                  return (
                    <li key={task.id}>
                      <div
                        role="row"
                        tabIndex={0}
                        data-work-row
                        data-task-id={task.id}
                        aria-selected={selected}
                        onClick={() => { if (!editing) onOpen(task.id); }}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key === "Enter") {
                            event.preventDefault();
                            onOpen(task.id);
                          } else if (event.key === "F2" && editable) {
                            event.preventDefault();
                            setEditingId(task.id);
                            setEditingTitle(task.title);
                          }
                        }}
                        className={`flex h-11 cursor-pointer items-center gap-3 px-6 sm:h-10 touch:h-11 transition-colors hover:bg-(--surface-subtle) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring) ${selected ? "bg-(--panel)" : ""}`}
                      >
                        {inRoom ? (
                          <span className="grid size-6 shrink-0 place-items-center"><WorkStatusIcon group={group.id} className="size-4" /></span>
                        ) : editable ? (
                          <span className="relative z-10 flex size-6 shrink-0 items-center justify-center *:shrink-0">
                            <WorkStatusMenuPicker
                              value={planningStatusForGroup(planning)}
                              label={`Status of ${task.title}`}
                              options={WORK_LIST_GROUPS.filter((option) => (option.id !== "proposed" || planning === "proposed") && (option.id !== "done" || planning === "done" || canComplete?.(task) !== false)).map((option) => ({ value: planningStatusForGroup(option.id), label: option.label }))}
                              onChange={(next) => changeStatus(task, groupForPlanningStatus(next))}
                            />
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={done ? `Mark ${task.title} not done` : `Mark ${task.title} done`}
                            aria-pressed={done}
                            disabled={!done && canComplete?.(task) === false}
                            title={!done && canComplete?.(task) === false ? "Only the reviewer or a workspace admin can mark this done" : undefined}
                            onClick={(event) => {
                              event.stopPropagation();
                              onToggleDone(task.id);
                            }}
                            className="relative z-10 grid size-6 shrink-0 place-items-center rounded-full hover:bg-(--surface-subtle) disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring)"
                          >
                            <WorkStatusIcon group={group.id} className="size-4" />
                          </button>
                        )}
                        <span className="flex min-w-0 flex-1 items-center gap-3">
                          {editing ? (
                            <input
                              aria-label={`Rename ${task.title}`}
                              value={editingTitle}
                              ref={(input) => input?.focus()}
                              onChange={(event) => setEditingTitle(event.target.value)}
                              onClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => {
                                event.stopPropagation();
                                if (event.key === "Enter") commitRename(task);
                                if (event.key === "Escape") setEditingId(null);
                              }}
                              onBlur={() => commitRename(task)}
                              className="h-7 min-w-0 flex-1 rounded-md border border-(--border-3) bg-(--card) px-2 text-sm text-(--fg) outline-hidden focus:ring-2 focus:ring-(--ring)"
                            />
                          ) : (
                            <button
                              type="button"
                              className={`min-h-11 min-w-0 flex-1 truncate rounded-sm text-left text-sm sm:min-h-0 touch:min-h-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring) ${done ? "text-(--muted-foreground-1) line-through decoration-(--muted-foreground-3)" : "text-(--fg)"}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                onOpen(task.id);
                              }}
                              onDoubleClick={(event) => {
                                if (!editable) return;
                                event.stopPropagation();
                                setEditingId(task.id);
                                setEditingTitle(task.title);
                              }}
                            >
                              {task.title || "Untitled task"}
                            </button>
                          )}
                          <WorkRowMetadata task={task} tasks={visible} viewerActorId={viewerActorId} />
                        </span>
                        <AssigneeSlot
                          task={task}
                          agents={agents}
                          owners={owners}
                          editable={editable}
                          onChange={onUpdateTask ? (ownerId) => onUpdateTask(task.id, { ownerId }) : undefined}
                        />
                      </div>
                    </li>
                  );
                })}
                {rows.length > limit ? (
                  <li className="px-6 py-1">
                    <button
                      type="button"
                      onClick={() => setShown((current) => ({ ...current, [group.id]: limit + PAGE_SIZE }))}
                      className="rounded-full px-2 py-1 text-xs text-(--muted-foreground-1) hover:bg-(--surface-subtle) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring)"
                    >
                      Show {Math.min(PAGE_SIZE, rows.length - limit)} more
                    </button>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
