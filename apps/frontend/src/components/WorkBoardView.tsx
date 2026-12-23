import type { RunStatus } from "@shiba/shared";
import { type DragEvent, type JSX, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { avatarStatusFromTask } from "../agent-mascots";
import { teamWorkReviewerActor } from "../team-work-items";
import { statusLabel } from "../ui-helpers";
import { AgentAvatar } from "./AgentAvatar";
import type { TaskDetailAgent } from "./TaskDetailPanel";
import type { TaskHistoryAttempt, TaskHistoryItem, TaskHistoryStatus } from "./TaskHistory";
import { viewButtonClass } from "./ui/ViewChrome";
import { sortByWorkOrder } from "./work-order";
import { dueTone, formatWorkDate, isWorkDate, toWorkDate } from "./work-dates";
import { WorkStatusGlyph } from "./work-status";
import { groupForPlanningStatus, planningStatusForGroup, WORK_LIST_GROUPS, type WorkListGroup, workListGroup } from "./WorkListView";
import { WorkStatusMenuPicker } from "./work-pickers";

export type BoardTaskStatus = TaskHistoryStatus | RunStatus | string;

export interface WorkBoardTask {
  id: string;
  title: string;
  status: BoardTaskStatus;
  updatedAt?: number;
  createdAt?: number;
  rank?: number;
  repoName?: string;
  error?: string;
  attempts?: TaskHistoryAttempt[];
  assigneeActorId?: string;
  assigneeUserId?: string;
  assigneeName?: string;
  assigneeKind?: "human" | "agent";
  ownerId?: string;
  reviewerId?: string;
  createdBy?: string;
  endDate?: string;
  blocked?: boolean;
  parentId?: string;
}

export type BoardMovePosition = { afterId?: string | null; beforeId?: string | null };

export interface WorkBoardViewProps {
  tasks: (WorkBoardTask | TaskHistoryItem)[];
  agents?: readonly TaskDetailAgent[];
  onOpen: (id: string) => void;
  /** Moves a task to another column; drag-and-drop and the status menu are disabled without it. */
  onMove?: (id: string, status: BoardWireStatus, position?: BoardMovePosition) => void;
  /** False when only a reviewer or admin may mark the task done: dropping it on Done is refused and the status menu omits Done. */
  canComplete?: (id: string) => boolean;
  /** Opens the approval review for a needs-approval card. */
  onReview?: (id: string) => void;
  /** Actor used to show Ready-for-review on workspace cards. */
  viewerActorId?: string;
  selectedId?: string;
  className?: string;
  /** Personal retained runs use execution states; workspace tasks keep their editable planning columns. */
  execution?: boolean;
}

export type KanbanColumnId =
  | "todo"
  | "queued"
  | "in_progress"
  | "needs_approval"
  | "attention"
  | "pr_open"
  | "done";

/** Run-oriented grouping kept for WorkView's status normalisation. */
export function deriveKanbanColumn(status: string): KanbanColumnId {
  switch (status.toLowerCase().trim()) {
    case "pending_approval":
    case "waiting-approval":
    case "needs-approval":
    case "needs_approval":
      return "needs_approval";
    case "pending":
    case "queued":
      return "queued";
    case "running":
    case "live":
    case "in_progress":
    case "in-progress":
      return "in_progress";
    case "pr-open":
    case "pr_open":
    case "pr-review":
    case "pr-draft":
      return "pr_open";
    case "pr-merged":
    case "pr-closed":
      return "done";
    case "error":
    case "failed":
    case "blocked":
    case "needs-provider":
    case "aborted":
    case "cancelled":
    case "rejected":
    case "expired":
    case "unknown":
      return "attention";
    case "completed":
    case "done":
      return "done";
    case "ready":
    case "todo":
    case "backlog":
      return "todo";
    default:
      return "attention";
  }
}

/** Hyphenated status as stored on TeamWorkItem; column ids stay underscored internally. */
export type BoardWireStatus = "proposed" | "backlog" | "todo" | "in-progress" | "in-review" | "done";

export function toWireStatus(column: WorkListGroup): BoardWireStatus {
  return column.replace("_", "-") as BoardWireStatus;
}

export function boardColumn(status: string): WorkListGroup {
  switch (status.toLowerCase().replace(/[\s-]/g, "_")) {
    case "live":
      return "in_progress";
    case "pr_merged":
    case "pr_closed":
      return "done";
    case "pr_open":
    case "pr_review":
    case "pr_draft":
    case "pending_approval":
    case "waiting_approval":
    case "needs_provider":
    case "attention":
    case "error":
    case "failed":
    case "aborted":
    case "rejected":
    case "expired":
      return "in_review";
    default:
      return workListGroup(status);
  }
}

export interface NormalizedBoardTask {
  id: string;
  title: string;
  status: string;
  error?: string;
  assigneeId?: string;
  assigneeName?: string;
  assigneeKind?: "human" | "agent";
  reviewerId?: string;
  createdBy?: string;
  endDate?: string;
  blocked?: boolean;
  rank?: number;
  createdAt?: number;
  updatedAt?: number;
}

/** Normalizes a TaskHistoryItem or WorkBoardTask into one shape without inventing fields. */
export function normalizeBoardTask(item: WorkBoardTask | TaskHistoryItem): NormalizedBoardTask {
  if ("taskId" in item && typeof item.taskId === "string") {
    const latestAttempt = item.attempts?.at(-1);
    return {
      id: item.taskId,
      title: item.title || "Untitled task",
      status: latestAttempt?.status ?? "pending",
      error: latestAttempt?.error,
    };
  }
  const task = item as WorkBoardTask;
  const latestAttempt = task.attempts?.at(-1);
  return {
    id: task.id,
    title: task.title || "Untitled task",
    status: task.status ?? latestAttempt?.status ?? "pending",
    error: task.error ?? latestAttempt?.error,
    assigneeId: task.assigneeActorId ?? task.assigneeUserId ?? task.ownerId,
    assigneeName: task.assigneeName,
    assigneeKind: task.assigneeKind,
    reviewerId: task.reviewerId,
    createdBy: task.createdBy,
    endDate: task.endDate,
    blocked: task.blocked,
    rank: task.rank,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

const BOARD_COLUMN_ORDER: readonly WorkListGroup[] = ["proposed", "backlog", "todo", "in_progress", "in_review", "done"];
const BOARD_COLUMNS = BOARD_COLUMN_ORDER.map((id) => WORK_LIST_GROUPS.find((group) => group.id === id)!);

type DropTarget = { column: WorkListGroup; slot: number };

function AssigneeSlot({ task, agents }: { task: NormalizedBoardTask; agents: readonly TaskDetailAgent[] }): JSX.Element {
  const name = task.assigneeName ?? task.assigneeId;
  if (!task.assigneeId || !name) {
    return (
      <span
        role="img"
        aria-label="Unassigned"
        title="Unassigned"
        className="size-5 shrink-0 rounded-full border border-dashed border-(--border-3)"
      />
    );
  }
  const agent = agents.find((item) => item.id === task.assigneeId);
  if (task.assigneeKind === "agent")
    return <AgentAvatar id={task.assigneeId} name={name} mascotPreset={agent?.mascotPreset} look={agent?.look} role={agent?.role} status={avatarStatusFromTask(task.status)} size={20} />;
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-(--border-1) text-[10px] font-semibold text-(--fg)"
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function Tag({ children, tone }: { children: string; tone: "danger" | "attention" | "neutral" }) {
  const tones = {
    neutral: "bg-(--section) text-(--muted-foreground-1)",
    danger: "bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400",
    attention: "bg-(--primary-soft) text-(--text-link)",
  } as const;
  return <span className={`inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-[5px] px-1.5 text-[11.5px] ${tones[tone]}`}>{children}</span>;
}

function DueLabel({ date, done }: { date?: string; done: boolean }) {
  if (!date || done || !isWorkDate(date)) return null;
  const today = toWorkDate(new Date());
  const tone = dueTone(date, done, today);
  const tones = {
    overdue: "text-red-600 dark:text-red-400",
    soon: "text-amber-600 dark:text-amber-400",
    later: "text-(--muted-foreground-2)",
    none: "text-(--muted-foreground-2)",
  } as const;
  return <span className={tones[tone]}>{formatWorkDate(date, today)}</span>;
}

function cardPosition<T extends { id: string }>(ordered: readonly T[], slot: number): Required<BoardMovePosition> {
  const index = Math.max(0, Math.min(slot, ordered.length));
  return { afterId: ordered[index - 1]?.id ?? null, beforeId: ordered[index]?.id ?? null };
}

function positionableItems(column: { id: WorkListGroup; items: NormalizedBoardTask[] }): NormalizedBoardTask[] {
  const wire = toWireStatus(column.id);
  return column.items.filter((item) => item.status === wire);
}

function keyboardMove(columns: ReadonlyArray<{ id: WorkListGroup; items: NormalizedBoardTask[] }>, id: string, direction: "up" | "down" | "left" | "right") {
  const columnIndex = columns.findIndex((column) => column.items.some((item) => item.id === id));
  if (columnIndex < 0) return null;
  const column = columns[columnIndex]!;
  const positionable = positionableItems(column);
  const currentIndex = positionable.findIndex((item) => item.id === id);
  if (currentIndex < 0) return null;
  if (direction === "up" || direction === "down") {
    const ordered = positionable.filter((item) => item.id !== id);
    const slot = direction === "up" ? Math.max(0, currentIndex - 1) : Math.min(ordered.length, currentIndex + 1);
    return { column: column.id, slot };
  }
  const targetIndex = direction === "left" ? columnIndex - 1 : columnIndex + 1;
  const target = columns[targetIndex];
  if (!target) return null;
  const ordered = positionableItems(target).filter((item) => item.id !== id);
  const slot = Math.min(currentIndex, ordered.length);
  return { column: target.id, slot };
}

function BoardCard({
  task,
  column,
  movable,
  selected,
  dragging,
  agents,
  canComplete,
  readyForReview,
  onOpen,
  onMove,
  onDragStart,
  onDragEnd,
  onKeyMove,
  execution,
}: {
  task: NormalizedBoardTask;
  column: WorkListGroup;
  movable?: (id: string, status: BoardWireStatus, position?: BoardMovePosition) => void;
  selected: boolean;
  dragging: boolean;
  agents: readonly TaskDetailAgent[];
  canComplete?: (id: string) => boolean;
  readyForReview: boolean;
  onOpen: (id: string) => void;
  onMove: (id: string, column: WorkListGroup) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onKeyMove: (event: KeyboardEvent<HTMLElement>) => void;
  execution: boolean;
}) {
  const status = toWireStatus(column);
  const done = status === "done";
  // The board has no column of its own for cancelled work, so the card says it. A run says its status itself.
  const cancelled = !execution && task.status === "cancelled";
  const positionable = task.status === status;
  const canMove = Boolean(movable && positionable);
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={canMove}
      data-testid={`board-card-${task.id}`}
      data-card-id={task.id}
      data-positionable={positionable ? "true" : "false"}
      aria-label={task.title}
      aria-keyshortcuts={canMove ? "Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" : undefined}
      onClick={() => onOpen(task.id)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter") {
          event.preventDefault();
          onOpen(task.id);
        } else if (canMove && event.altKey && event.key.startsWith("Arrow")) onKeyMove(event);
      }}
      className={`flex cursor-pointer flex-col gap-2.5 rounded-[10px] border bg-(--card) p-3 text-left outline-none shadow-card transition-[border-color,opacity] hover:border-(--border-3) focus-visible:border-(--border-3) focus-visible:ring-2 focus-visible:ring-(--ring) ${selected ? "border-(--border-3)" : "border-zinc-200/80 dark:border-zinc-800"} ${dragging ? "opacity-35" : ""} ${canMove ? "active:cursor-grabbing" : ""}`}
    >
      <div className={`text-sm leading-snug ${done ? "text-(--muted-foreground-2) line-through decoration-(--muted-foreground-3)" : "text-(--fg)"}`}>{task.title}</div>
      {task.blocked || readyForReview || cancelled ? (
        <div className="flex gap-1.5">
          {cancelled ? <Tag tone="neutral">Cancelled</Tag> : null}
          {task.blocked ? <Tag tone="danger">Blocked</Tag> : null}
          {readyForReview ? <Tag tone="attention">Ready for review</Tag> : null}
        </div>
      ) : null}
      {task.error ? <p className="line-clamp-1 text-[12px] text-(--destructive-fg)">{task.error}</p> : null}
      <div className="flex items-center gap-2 text-xs text-(--muted-foreground-2)">
        {canMove ? (
          <span
            className="relative z-10 grid h-5 w-5 place-items-center opacity-50 transition-opacity hover:opacity-100 focus-within:opacity-100"
          >
            <WorkStatusMenuPicker
              value={status}
              label={`Status of ${task.title}`}
              options={BOARD_COLUMNS.filter((group) => (group.id !== "proposed" || column === "proposed") && (group.id !== "done" || column === "done" || canComplete?.(task.id) !== false)).map((group) => ({ value: planningStatusForGroup(group.id), label: group.label }))}
              onChange={(next) => onMove(task.id, groupForPlanningStatus(next))}
            />
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-[12px] text-(--muted)">
            <WorkStatusGlyph status={status} size={16} />
            {execution ? statusLabel(task.status) : null}
          </span>
        )}
        <span className="min-w-0 flex-1" />
        <DueLabel date={task.endDate} done={done} />
        <span className="relative z-10">
          <AssigneeSlot task={task} agents={agents} />
        </span>
      </div>
    </div>
  );
}

/** Kanban board: Proposed, Backlog, Todo, In progress, In review and Done, with positional drag-and-drop and keyboard moves. */
export function WorkBoardView({
  tasks,
  agents = [],
  onOpen,
  onMove,
  canComplete,
  onReview,
  viewerActorId,
  selectedId,
  className = "",
  execution = false,
}: WorkBoardViewProps): JSX.Element {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const focusAfterMove = useRef<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const normalized = useMemo(() => tasks.map(normalizeBoardTask), [tasks]);
  const movable = execution ? undefined : onMove;
  const columns = useMemo(
    () => BOARD_COLUMNS.map((column) => ({
      ...column,
      items: sortByWorkOrder(normalized.filter((task) => boardColumn(task.status) === column.id)),
    })).filter((column) => column.id !== "proposed" || column.items.length > 0),
    [normalized],
  );

  useEffect(() => {
    const id = focusAfterMove.current;
    if (!id) return;
    focusAfterMove.current = null;
    board.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)?.focus();
  }, [columns]);

  const move = (id: string, to: WorkListGroup, slot?: number) => {
    const task = normalized.find((item) => item.id === id);
    if (!task || to === "done" && canComplete?.(id) === false) return;
    const from = boardColumn(task.status);
    if (!movable || task.status !== toWireStatus(from)) return;
    if (slot === undefined) {
      if (from !== to) movable(id, toWireStatus(to));
      return;
    }
    const column = columns.find((entry) => entry.id === to);
    const ordered = (column?.items ?? []).filter((item) => item.id !== id && item.status === toWireStatus(to));
    const position = cardPosition(ordered, slot);
    if (to === "proposed" && from !== "proposed") return;
    if (from === to && !position.afterId && !position.beforeId) return;
    if (position.afterId || position.beforeId) movable(id, toWireStatus(to), position);
    else movable(id, toWireStatus(to));
  };

  function slotAt(event: DragEvent<HTMLElement>, columnElement: HTMLElement): number {
    const middles = [...columnElement.querySelectorAll<HTMLElement>("[data-card-id]")]
      .filter((card) => card.dataset.cardId !== draggingId && card.dataset.positionable === "true")
      .map((card) => {
        const box = card.getBoundingClientRect();
        return box.top + box.height / 2;
      });
    let slot = 0;
    for (const middle of middles) if (event.clientY > middle) slot += 1;
    return slot;
  }

  function drop(column: WorkListGroup, slot: number) {
    const id = draggingId;
    setDraggingId(null);
    setTarget(null);
    if (!id) return;
    move(id, column, slot);
  }

  function moveWithKeys(event: KeyboardEvent<HTMLElement>, id: string) {
    const direction = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as const)[event.key as "ArrowUp"];
    if (!direction) return;
    event.preventDefault();
    const result = keyboardMove(columns, id, direction);
    const task = normalized.find((item) => item.id === id);
    if (!result || !task || result.column === "done" && canComplete?.(id) === false) return;
    if (result.column === "proposed" && boardColumn(task.status) !== "proposed") return;
    const targetColumn = columns.find((column) => column.id === result.column);
    const targetPositionable = targetColumn ? positionableItems(targetColumn) : [];
    const count = targetPositionable.length + (targetPositionable.some((item) => item.id === id) ? 0 : 1);
    setAnnouncement(`Moved to ${targetColumn?.label ?? result.column}, position ${Math.min(result.slot + 1, Math.max(count, 1))} of ${count}`);
    focusAfterMove.current = id;
    move(id, result.column, result.slot);
  }

  return (
    <section
      aria-label="Work board"
      className={`flex min-h-0 w-full flex-1 flex-col ${className}`.trim()}
    >
      <div ref={board} className="flex h-full min-w-min flex-1 snap-x snap-mandatory gap-3.5 overflow-x-auto px-3 pb-6 pt-4 sm:snap-none sm:px-4" data-testid="work-board">
        <div role="status" aria-live="polite" className="sr-only">{announcement}</div>
        {columns.map((column) => {
          const over = target?.column === column.id;
          const others = column.items.filter((task) => task.id !== draggingId);
          let slotIndex = 0;
          return (
            <section
              key={column.id}
              aria-label={`${column.label}, ${column.items.length} tasks`}
              data-testid={`board-column-${column.id}`}
              className="flex min-h-0 shrink-0 basis-[82vw] snap-start flex-col sm:max-w-85 sm:flex-1 sm:shrink sm:basis-59"
              onDragOver={(event) => {
                if (!draggingId || !movable) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                const slot = slotAt(event, event.currentTarget);
                if (!target || target.column !== column.id || target.slot !== slot) setTarget({ column: column.id, slot });
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setTarget((current) => (current?.column === column.id ? null : current));
                }
              }}
              onDrop={(event) => {
                if (!draggingId || !movable) return;
                event.preventDefault();
                drop(column.id, slotAt(event, event.currentTarget));
              }}
            >
              <h3 className="flex items-center gap-2 px-1.5 pb-2.5 text-[13px] font-medium text-(--fg) select-none">
                <WorkStatusGlyph status={toWireStatus(column.id)} size={16} />
                {column.label}
                <span className="font-normal tabular-nums text-(--muted-foreground-2)">{column.items.length}</span>
              </h3>
              <div
                className={`flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto rounded-xl p-0.5 pb-5 transition-colors ${over ? "bg-(--panel)" : ""}`}
              >
                {column.items.length === 0 ? (
                  <div className="rounded-[10px] border border-dashed border-(--border-3) p-4 text-center text-[12.5px] text-(--muted-foreground-2) select-none">
                    {draggingId ? "Drop a task here" : "Nothing here"}
                  </div>
                ) : null}
                {column.items.map((task) => {
                  const isDragged = task.id === draggingId;
                  const marker = !isDragged && over && target.slot === slotIndex;
                  if (!isDragged) slotIndex += 1;
                  return (
                    <div key={task.id} className="flex flex-col gap-2">
                      {marker ? <div className="h-0.5 rounded bg-zinc-500/60" aria-hidden /> : null}
                      <BoardCard
                        task={task}
                        column={column.id}
                        movable={movable}
                        selected={task.id === selectedId}
                        dragging={isDragged}
                        agents={agents}
                        canComplete={canComplete}
                        readyForReview={toWireStatus(column.id) === "in-review" && Boolean(viewerActorId && teamWorkReviewerActor(task) === viewerActorId)}
                        onOpen={onOpen}
                        onMove={(id, nextColumn) => move(id, nextColumn)}
                        onDragStart={(event) => {
                          if (event.dataTransfer) {
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData("text/plain", task.id);
                          }
                          setDraggingId(task.id);
                        }}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setTarget(null);
                        }}
                        onKeyMove={(event) => moveWithKeys(event, task.id)}
                        execution={execution}
                      />
                      {deriveKanbanColumn(task.status) === "needs_approval" && task.status !== "needs-provider" && onReview ? (
                        <button
                          type="button"
                          onClick={() => onReview(task.id)}
                          aria-label={`Review ${task.title}`}
                          className={`${viewButtonClass} w-fit`}
                        >
                          Review
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                {over && target.slot >= others.length && others.length > 0 ? <div className="h-0.5 rounded bg-zinc-500/60" aria-hidden /> : null}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
