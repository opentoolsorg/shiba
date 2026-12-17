import { CheckSquare, ChevronDown } from "lucide-react";
import type { JSX, KeyboardEvent, PointerEvent } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { statusLabel } from "../ui-helpers";
import { viewButtonClass } from "./ui/ViewChrome";
import { compareWorkOrder } from "./work-order";
import {
  addDays,
  dayOfWeek,
  diffDays,
  formatWorkDate,
  isWorkDate,
  startOfWeek,
  toWorkDate,
} from "./work-dates";
import { planningStatusOf, STATUS_TONE, WorkStatusGlyph } from "./work-status";

export interface WorkTimelineTask {
  id: string;
  title: string;
  status: string;
  /** Calendar day `YYYY-MM-DD` (a longer ISO string is cut to its date). */
  startDate?: string;
  endDate?: string;
  assigneeName?: string;
  canSchedule?: boolean;
  parentId?: string;
  rank?: number;
  createdAt?: number;
  updatedAt?: number;
  version?: number;
  waitingOn?: string[];
  doneWhen?: string[];
  blocked?: boolean;
}

export interface WorkTimelineViewProps {
  tasks: WorkTimelineTask[];
  onOpen(id: string): void;
  /** Opens the approval review for rows that are waiting on approval. */
  onReview?(id: string): void;
  /** Legacy path for surfaces that open the editor instead of saving dates directly. */
  onSchedule?(id: string): void;
  /** Persists start/end dates; enables drag, resize, keyboard scheduling and click-to-schedule. */
  onUpdateDates?(id: string, patch: { startDate: string; endDate: string }, expectedVersion?: number): void;
  selectedId?: string;
  className?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}

const DAY_W = 24;
const MIN_DAY_W = 7;
const ROW = 40;
const HEADER = 52;
const LABEL_WIDE = 300;
const LABEL_COMPACT = 132;
const OVERSCAN_ROWS = 12;
const DRAG_THRESHOLD_PX = 3;
const MAX_REACH_DAYS = 730;
const DAY_LETTERS = "SMTWTFS";

type Span = { start: string; end: string };
type TimelineRange = { start: string; days: number };
type DragMode = "move" | "start" | "end";
type DragState = { id: string; mode: DragMode; startX: number; base: Span; baseVersion?: number; moved: boolean };
type TimelineRow =
  | { kind: "objective"; item: WorkTimelineTask; span: Span | null; childCount: number }
  | { kind: "task"; item: WorkTimelineTask; span: Span | null; indented: boolean; groupId: string | null };

function validDay(value?: string): string | null {
  const day = value?.slice(0, 10);
  return day && isWorkDate(day) ? day : null;
}

function spanOf(item: WorkTimelineTask): Span | null {
  const start = validDay(item.startDate);
  const end = validDay(item.endDate);
  if (!start && !end) return null;
  const first = start ?? end!;
  const last = end ?? start!;
  return first <= last ? { start: first, end: last } : { start: last, end: first };
}

function unionSpan(spans: ReadonlyArray<Span | null>): Span | null {
  let start: string | null = null;
  let end: string | null = null;
  for (const span of spans) {
    if (!span) continue;
    if (start === null || span.start < start) start = span.start;
    if (end === null || span.end > end) end = span.end;
  }
  return start && end ? { start, end } : null;
}

/** Rows in display order: objectives followed by their descendants; groups by earliest date, then board rank. */
function buildRows(items: readonly WorkTimelineTask[]): TimelineRow[] {
  const ids = new Set(items.map((item) => item.id));
  const childrenOf = new Map<string, WorkTimelineTask[]>();
  for (const item of items) {
    if (item.parentId && ids.has(item.parentId)) {
      childrenOf.set(item.parentId, [...(childrenOf.get(item.parentId) ?? []), item]);
    }
  }
  const byStart = (a: WorkTimelineTask, b: WorkTimelineTask) => {
    const first = spanOf(a)?.start ?? "9999-12-31";
    const second = spanOf(b)?.start ?? "9999-12-31";
    return first < second ? -1 : first > second ? 1 : compareWorkOrder(a, b);
  };
  const below = (id: string, seen: Set<string>): WorkTimelineTask[] => {
    const out: WorkTimelineTask[] = [];
    for (const child of [...(childrenOf.get(id) ?? [])].sort(byStart)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      out.push(child, ...below(child.id, seen));
    }
    return out;
  };
  const groups: Array<{ first: string; rows: TimelineRow[] }> = [];
  for (const item of [...items].sort(compareWorkOrder)) {
    if (item.parentId && ids.has(item.parentId)) continue;
    const descendants = below(item.id, new Set([item.id]));
    if (descendants.length) {
      const span = unionSpan(descendants.map(spanOf)) ?? spanOf(item);
      groups.push({
        first: span?.start ?? "9999-12-31",
        rows: [
          { kind: "objective", item, span, childCount: descendants.length },
          ...descendants.map((child): TimelineRow => ({ kind: "task", item: child, span: spanOf(child), indented: true, groupId: item.id })),
        ],
      });
    } else {
      const span = spanOf(item);
      groups.push({ first: span?.start ?? "9999-12-31", rows: [{ kind: "task", item, span, indented: false, groupId: null }] });
    }
  }
  return groups.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0)).flatMap((group) => group.rows);
}

function rangeFor(rows: readonly TimelineRow[], today: string): TimelineRange {
  const earliest = addDays(today, -MAX_REACH_DAYS);
  const latest = addDays(today, MAX_REACH_DAYS);
  let first = today;
  let last = today;
  for (const row of rows) {
    if (!row.span) continue;
    if (row.span.start < first) first = row.span.start < earliest ? earliest : row.span.start;
    if (row.span.end > last) last = row.span.end > latest ? latest : row.span.end;
  }
  const start = startOfWeek(addDays(first, -7));
  const end = addDays(last, 14);
  const days = Math.max(56, Math.ceil((diffDays(start, end) + 1) / 7) * 7);
  return { start, days };
}

function barLayout(span: Span, range: TimelineRange, dayWidth: number): { left: number; width: number } {
  const lastDay = addDays(range.start, range.days - 1);
  const start = span.start < range.start ? range.start : span.start > lastDay ? lastDay : span.start;
  const end = span.end > lastDay ? lastDay : span.end < range.start ? range.start : span.end;
  return {
    left: diffDays(range.start, start) * dayWidth,
    width: (diffDays(start, end) + 1) * dayWidth,
  };
}

function dayAtX(x: number, range: TimelineRange, dayWidth: number): string {
  return addDays(range.start, Math.floor(x / dayWidth));
}

function applyDrag(span: Span, mode: DragMode, deltaDays: number): Span {
  if (mode === "move") return { start: addDays(span.start, deltaDays), end: addDays(span.end, deltaDays) };
  if (mode === "start") {
    const start = addDays(span.start, deltaDays);
    return { start: start > span.end ? span.end : start, end: span.end };
  }
  const end = addDays(span.end, deltaDays);
  return { start: span.start, end: end < span.start ? span.start : end };
}

function sameSpan(a: Span | null, b: Span | null): boolean {
  return a?.start === b?.start && a?.end === b?.end;
}

function dragScheduleChanged(state: DragState, tasks: readonly WorkTimelineTask[]): boolean {
  const item = tasks.find((task) => task.id === state.id);
  return !item || !sameSpan(spanOf(item), state.base);
}

type UpdateDates = NonNullable<WorkTimelineViewProps["onUpdateDates"]>;
function updateDates(update: UpdateDates, id: string, span: Span, expectedVersion?: number): void {
  const patch = { startDate: span.start, endDate: span.end };
  if (expectedVersion === undefined) update(id, patch);
  else update(id, patch, expectedVersion);
}

function fitDayWidth(available: number, days: number): number {
  if (!(available > 0) || days <= 0) return DAY_W;
  return Math.max(MIN_DAY_W, Math.floor((available / days) * 100) / 100);
}

function resizeGripWidth(width: number): number {
  const grip = Math.min(8, Math.floor(width / 4));
  return grip >= 3 ? grip : 0;
}

function weekColumns(range: TimelineRange, dayWidth: number): Array<{ start: string; left: number; width: number }> {
  const weeks = [];
  for (let offset = 0; offset < range.days; offset += 7) {
    weeks.push({ start: addDays(range.start, offset), left: offset * dayWidth, width: Math.min(7, range.days - offset) * dayWidth });
  }
  return weeks;
}

function dependencyArrow(from: { x: number; y: number }, to: { x: number; y: number }): { path: string; head: string } {
  const out = from.x + 8;
  const into = to.x - 6;
  const head = `${to.x},${to.y} ${to.x - 6},${to.y - 3.5} ${to.x - 6},${to.y + 3.5}`;
  if (into >= out) return { path: `M${from.x} ${from.y} H${out} V${to.y} H${into}`, head };
  const lane = (from.y < to.y ? to.y : from.y) - ROW / 2;
  const back = to.x - 14;
  return { path: `M${from.x} ${from.y} H${out} V${lane} H${back} V${to.y} H${into}`, head };
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "")).toUpperCase();
}

function progressOf(task: WorkTimelineTask): number {
  const status = task.status.toLowerCase();
  if (status === "done" || status === "completed") return 1;
  const entries = task.doneWhen ?? [];
  if (!entries.length) return 0;
  const done = entries.filter((entry) => /^\[(x|X)\] /.test(entry)).length;
  return done / entries.length;
}

function statusTextClass(status: string): string {
  const planning = planningStatusOf(status);
  if (planning) return STATUS_TONE[planning];
  const normalized = status.toLowerCase().replace(/[\s_]/g, "-");
  if (["running", "live", "in-progress"].includes(normalized)) return "text-amber-600 dark:text-amber-400";
  if (["pr-open", "pr-review", "pr-draft", "waiting-approval", "needs-approval", "in-review"].includes(normalized)) return "text-violet-600 dark:text-violet-400";
  if (["completed", "done", "pr-merged"].includes(normalized)) return "text-green-600 dark:text-green-400";
  if (["error", "failed", "blocked", "cancelled", "unknown", "needs-provider", "aborted"].includes(normalized)) return "text-red-600 dark:text-red-400";
  return "text-zinc-500 dark:text-zinc-400";
}

function statusGlyph(status: string): JSX.Element {
  const planning = planningStatusOf(status);
  if (planning) return <WorkStatusGlyph status={planning} size={16} />;
  const normalized = status.toLowerCase().replace(/[\s_]/g, "-");
  if (["running", "live"].includes(normalized)) return <WorkStatusGlyph status="in-progress" size={16} />;
  if (["pr-open", "pr-review", "pr-draft", "waiting-approval", "needs-approval"].includes(normalized)) return <WorkStatusGlyph status="in-review" size={16} />;
  if (["completed", "pr-merged"].includes(normalized)) return <WorkStatusGlyph status="done" size={16} />;
  return <WorkStatusGlyph status="todo" size={16} />;
}

function formatRange(span: Span, today: string): string {
  return span.start === span.end ? formatWorkDate(span.start, today) : `${formatWorkDate(span.start, today)} to ${formatWorkDate(span.end, today)}`;
}

function RowLabel({
  row,
  labelWidth,
  selected,
  collapsed,
  onToggle,
  onOpen,
  onReview,
}: {
  row: TimelineRow;
  labelWidth: number;
  selected: boolean;
  collapsed: boolean;
  onToggle(): void;
  onOpen(id: string): void;
  onReview?(id: string): void;
}) {
  const item = row.item;
  const indent = row.kind === "task" && row.indented ? "pl-9" : "pl-4";
  return (
    <div className={`sticky left-0 z-10 flex shrink-0 items-center gap-2.5 bg-(--card) pr-4 text-[13px] group-hover/row:bg-(--surface-subtle) ${indent} ${selected ? "bg-(--panel)" : ""}`} style={{ width: labelWidth }}>
      {row.kind === "objective" ? (
        <button
          type="button"
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${item.title}`}
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="grid h-4 w-4 place-items-center text-(--muted-foreground-2) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring)"
        >
          <ChevronDown className={`size-3.5 transition-transform ${collapsed ? "-rotate-90" : ""}`} aria-hidden />
        </button>
      ) : statusGlyph(item.status)}
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        className={`min-w-0 flex-1 truncate text-left text-(--fg) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring) ${row.kind === "objective" ? "font-medium" : ""}`}
      >
        {item.title || "Untitled task"}
        <span className="sr-only"> {statusLabel(item.status)}</span>
      </button>
      {row.kind === "objective" ? <span className="text-xs text-(--muted-foreground-2)">{row.childCount}</span> : item.assigneeName ? (
        <span
          role="img"
          aria-label={`Assigned to ${item.assigneeName}`}
          title={item.assigneeName}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-(--border-1) text-[10px] font-semibold text-(--fg)"
        >
          {initials(item.assigneeName)}
        </span>
      ) : (
        <span role="img" aria-label="Unassigned" title="Unassigned" className="hidden size-5 shrink-0 rounded-full border border-dashed border-(--border-3) sm:block" />
      )}
      {item.status === "waiting-approval" && onReview ? (
        <button
          type="button"
          onClick={() => onReview(item.id)}
          aria-label={`Review ${item.title}`}
          className={`${viewButtonClass} h-11 w-11 shrink-0 p-0 sm:h-auto sm:w-auto sm:px-3`}
        >
          <CheckSquare className="size-4 sm:hidden" aria-hidden="true" />
          <span className="hidden sm:inline">Review</span>
        </button>
      ) : null}
    </div>
  );
}

function TaskBar({
  item,
  span,
  base,
  live,
  layout,
  dayWidth,
  selected,
  editable,
  today,
  onOpen,
  beginDrag,
  keyMove,
  wasDragged,
}: {
  item: WorkTimelineTask;
  span: Span;
  base: Span;
  live: boolean;
  layout: { left: number; width: number };
  dayWidth: number;
  selected: boolean;
  editable: boolean;
  today: string;
  onOpen(id: string): void;
  beginDrag(event: PointerEvent, item: WorkTimelineTask, span: Span, mode: DragMode): void;
  keyMove(event: KeyboardEvent, item: WorkTimelineTask, span: Span): void;
  wasDragged(): boolean;
}) {
  const dates = formatRange(span, today);
  const width = Math.max(layout.width, dayWidth);
  const grip = resizeGripWidth(width);
  return (
    <div
      role="button"
      tabIndex={0}
      data-testid="work-bar"
      data-task-id={item.id}
      aria-label={`${item.title || "Untitled task"}, ${dates}`}
      aria-keyshortcuts={editable ? "ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight" : undefined}
      title={`${item.title || "Untitled task"}\n${dates}`}
      onPointerDown={(event) => beginDrag(event, item, base, "move")}
      onClick={() => { if (!wasDragged()) onOpen(item.id); }}
      onKeyDown={(event) => keyMove(event, item, span)}
      className={`group/bar absolute top-[9px] flex h-[22px] touch-none select-none items-center overflow-hidden whitespace-nowrap rounded-md border bg-(--card) text-[11.5px] outline-none transition-[border-color] hover:border-(--border-3) focus-visible:border-(--border-3) focus-visible:ring-2 focus-visible:ring-(--ring) ${selected || live ? "border-(--border-3)" : "border-(--border-1)"} ${editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} ${statusTextClass(item.status)}`}
      style={{ left: layout.left, width }}
    >
      <span className="absolute inset-0 bg-current opacity-[0.16]" aria-hidden />
      <span className="absolute inset-y-0 left-0 bg-current opacity-[0.28]" style={{ width: `${progressOf(item) * 100}%` }} aria-hidden />
      {editable && grip ? (
        <>
          <span data-testid="work-bar-start" onPointerDown={(event) => beginDrag(event, item, base, "start")} className="absolute inset-y-0 left-0 cursor-ew-resize" style={{ width: grip }} aria-hidden />
          <span data-testid="work-bar-end" onPointerDown={(event) => beginDrag(event, item, base, "end")} className="absolute inset-y-0 right-0 cursor-ew-resize" style={{ width: grip }} aria-hidden />
        </>
      ) : null}
    </div>
  );
}

function TimelineRowView({
  row,
  span,
  live,
  range,
  dayWidth,
  today,
  labelWidth,
  selected,
  collapsed,
  editable,
  onToggle,
  onOpen,
  onReview,
  onSchedule,
  onUpdateDates,
  beginDrag,
  keyMove,
  wasDragged,
}: {
  row: TimelineRow;
  span: Span | null;
  live: boolean;
  range: TimelineRange;
  dayWidth: number;
  today: string;
  labelWidth: number;
  selected: boolean;
  collapsed: boolean;
  editable: boolean;
  onToggle(): void;
  onOpen(id: string): void;
  onReview?(id: string): void;
  onSchedule?(id: string): void;
  onUpdateDates?(id: string, patch: { startDate: string; endDate: string }, expectedVersion?: number): void;
  beginDrag(event: PointerEvent, item: WorkTimelineTask, span: Span, mode: DragMode): void;
  keyMove(event: KeyboardEvent, item: WorkTimelineTask, span: Span): void;
  wasDragged(): boolean;
}) {
  const item = row.item;
  const layout = span ? barLayout(span, range, dayWidth) : null;
  const width = range.days * dayWidth;
  return (
    <div data-testid="work-timeline-row" data-task-id={item.id} className="group/row flex" style={{ height: ROW }}>
      <RowLabel row={row} labelWidth={labelWidth} selected={selected} collapsed={collapsed} onToggle={onToggle} onOpen={onOpen} onReview={onReview} />
      <div
        className="relative shrink-0"
        style={{ width, backgroundImage: "linear-gradient(to right, color-mix(in srgb, var(--border-1) 55%, transparent) 1px, transparent 1px)", backgroundSize: `${7 * dayWidth}px 100%` }}
      >
        {layout && row.kind === "objective" ? (
          <div className="absolute top-[15px] h-2.5 rounded-[3px] bg-zinc-800/80 dark:bg-zinc-100/75" style={{ left: layout.left, width: layout.width }} data-testid="work-objective-bar" aria-hidden>
            <span className="absolute -bottom-[5px] left-0 h-[7px] w-0.5 bg-zinc-800 dark:bg-zinc-100" />
            <span className="absolute -bottom-[5px] right-0 h-[7px] w-0.5 bg-zinc-800 dark:bg-zinc-100" />
          </div>
        ) : null}
        {layout && span && row.kind === "task" ? (
          <TaskBar item={item} span={span} base={row.span ?? span} live={live} layout={layout} dayWidth={dayWidth} selected={selected} editable={editable} today={today} onOpen={onOpen} beginDrag={beginDrag} keyMove={keyMove} wasDragged={wasDragged} />
        ) : null}
        {!span && row.kind === "task" && editable && onUpdateDates ? (
          <button
            type="button"
            aria-label={`Schedule ${item.title || "Untitled task"}`}
            className="absolute inset-0 cursor-pointer text-left"
            onClick={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              const date = dayAtX(event.clientX - bounds.left, range, dayWidth);
              updateDates(onUpdateDates, item.id, { start: date, end: date }, item.version);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              const end = addDays(range.start, range.days);
              const date = today >= range.start && today < end ? today : range.start;
              updateDates(onUpdateDates, item.id, { start: date, end: date }, item.version);
            }}
          >
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-(--muted-foreground-2) opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100">
              No dates. Choose a day to schedule it.
            </span>
          </button>
        ) : null}
        {!span && row.kind === "task" && !editable ? (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-(--muted-foreground-2) opacity-0 transition-opacity group-hover/row:opacity-100">
            No dates
          </span>
        ) : null}
        {!span && row.kind === "task" && !editable && onSchedule && item.canSchedule ? (
          <button
            type="button"
            onClick={() => onSchedule(item.id)}
            aria-label={`Schedule a task: ${item.title || "Untitled task"}`}
            className={`${viewButtonClass} absolute left-3 top-1/2 -translate-y-1/2`}
          >
            Schedule a task
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Week-grid timeline: hierarchical objective rows, dependency arrows, draggable/resizable bars and click-to-schedule. */
export function WorkTimelineView({
  tasks,
  onOpen,
  onReview,
  onSchedule,
  onUpdateDates,
  selectedId,
  className = "",
  emptyTitle = "No tasks yet",
  emptyDescription = "Add a task below. It lands in Todo.",
}: WorkTimelineViewProps): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollerNode, setScrollerNode] = useState<HTMLDivElement | null>(null);
  const bindScroller = useCallback((node: HTMLDivElement | null) => {
    scroller.current = node;
    setScrollerNode(node);
  }, []);
  const today = toWorkDate(new Date());
  const allRows = useMemo(() => buildRows(tasks), [tasks]);
  const range = useMemo(() => rangeFor(allRows, today), [allRows, today]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(
    () => allRows.filter((row) => !(row.kind === "task" && row.groupId !== null && collapsed.has(row.groupId))),
    [allRows, collapsed],
  );
  const [preview, setPreview] = useState<{ id: string; span: Span } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const drag = useRef<DragState | null>(null);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const dragged = useRef(false);
  const scrolled = useRef(false);
  const refocus = useRef<string | null>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 800, width: 0 });
  const compact = viewport.width > 0 && viewport.width < 640;
  const labelWidth = compact ? LABEL_COMPACT : LABEL_WIDE;
  const dayWidth = fitDayWidth(viewport.width - labelWidth, range.days);

  useLayoutEffect(() => {
    if (scrollerNode) setViewport({ top: scrollerNode.scrollTop, height: scrollerNode.clientHeight, width: scrollerNode.clientWidth });
  }, [scrollerNode]);

  useLayoutEffect(() => {
    if (scrolled.current || !scrollerNode || !viewport.width) return;
    scrolled.current = true;
    scrollerNode.scrollLeft = Math.max(0, diffDays(range.start, today) * dayWidth - 120);
  }, [dayWidth, range.start, scrollerNode, today, viewport.width]);

  useEffect(() => {
    if (!scrollerNode) return;
    let frame = 0;
    const measure = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => setViewport({ top: scrollerNode.scrollTop, height: scrollerNode.clientHeight, width: scrollerNode.clientWidth }));
    };
    scrollerNode.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(scrollerNode);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      scrollerNode.removeEventListener("scroll", measure);
    };
  }, [scrollerNode]);

  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    const bar = scroller.current?.querySelector<HTMLElement>(`[data-testid="work-bar"][data-task-id="${CSS.escape(id)}"]`);
    if (bar && document.activeElement !== bar) bar.focus();
    refocus.current = null;
  });

  const commit = useCallback((id: string, span: Span, expectedVersion?: number) => {
    if (onUpdateDates) updateDates(onUpdateDates, id, span, expectedVersion);
  }, [onUpdateDates]);

  useEffect(() => {
    const state = drag.current;
    if (state && dragScheduleChanged(state, tasks)) {
      drag.current = null;
      setPreview(null);
      setAnnouncement("Task dates changed while dragging. Drag cancelled.");
    }
  }, [tasks]);

  useEffect(() => {
    function move(event: globalThis.PointerEvent) {
      const state = drag.current;
      if (!state) return;
      const dx = event.clientX - state.startX;
      if (!state.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      state.moved = true;
      setPreview({ id: state.id, span: applyDrag(state.base, state.mode, Math.round(dx / dayWidth)) });
    }
    function up(event: globalThis.PointerEvent) {
      const state = drag.current;
      if (!state) return;
      drag.current = null;
      if (state.moved) {
        dragged.current = true;
        const next = applyDrag(state.base, state.mode, Math.round((event.clientX - state.startX) / dayWidth));
        if (dragScheduleChanged(state, tasksRef.current)) {
          setAnnouncement("Task dates changed while dragging. Drag cancelled.");
        } else if (!sameSpan(next, state.base)) {
          commit(state.id, next, state.baseVersion);
        }
        window.setTimeout(() => { dragged.current = false }, 0);
      }
      setPreview(null);
    }
    function cancel() {
      if (!drag.current) return;
      drag.current = null;
      setPreview(null);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [dayWidth, commit]);

  function beginDrag(event: PointerEvent, item: WorkTimelineTask, span: Span, mode: DragMode) {
    if (event.button !== 0 || !onUpdateDates || item.canSchedule === false) return;
    event.stopPropagation();
    drag.current = { id: item.id, mode, startX: event.clientX, base: span, baseVersion: item.version, moved: false };
  }

  function keyMove(event: KeyboardEvent, item: WorkTimelineTask, span: Span) {
    if (event.key === "Enter") {
      event.preventDefault();
      onOpen(item.id);
      return;
    }
    if ((event.key !== "ArrowLeft" && event.key !== "ArrowRight") || !onUpdateDates || item.canSchedule === false) return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next = applyDrag(span, event.shiftKey ? "end" : "move", delta);
    if (sameSpan(next, span)) return;
    setAnnouncement(`${item.title}: ${formatRange(next, today)}`);
    refocus.current = item.id;
    commit(item.id, next, item.version);
  }

  const arrows = useMemo(() => {
    const at = new Map<string, { x1: number; x2: number; y: number }>();
    rows.forEach((row, index) => {
      if (row.kind !== "task") return;
      const span = preview?.id === row.item.id ? preview.span : row.span;
      if (!span) return;
      const layout = barLayout(span, range, dayWidth);
      at.set(row.item.id, { x1: layout.left + Math.max(layout.width, dayWidth), x2: layout.left, y: index * ROW + ROW / 2 });
    });
    const ids = new Set(at.keys());
    const lines: Array<{ key: string; path: string; head: string }> = [];
    for (const row of rows) {
      if (row.kind !== "task") continue;
      const waiting = at.get(row.item.id);
      if (!waiting) continue;
      for (const blockerId of row.item.waitingOn ?? []) {
        if (!ids.has(blockerId)) continue;
        const blocker = at.get(blockerId)!;
        lines.push({ key: `${blockerId}>${row.item.id}`, ...dependencyArrow({ x: blocker.x1, y: blocker.y }, { x: waiting.x2, y: waiting.y }) });
      }
    }
    return lines;
  }, [dayWidth, preview, range, rows]);

  if (tasks.length === 0) {
    return (
      <div className={`flex h-full min-h-[300px] flex-col items-center justify-center p-8 text-center select-none ${className}`.trim()}>
        <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-(--panel) text-(--muted-foreground-3)">
          <CheckSquare className="size-5" aria-hidden="true" strokeWidth={1.75} />
        </div>
        <p className="text-sm font-semibold text-(--fg)">{emptyTitle}</p>
        <p className="mt-1 max-w-xs text-sm text-(--muted-foreground-1)">{emptyDescription}</p>
      </div>
    );
  }

  const firstRow = Math.max(0, Math.floor((viewport.top - HEADER) / ROW) - OVERSCAN_ROWS);
  const lastRow = Math.min(rows.length, Math.ceil((viewport.top + viewport.height - HEADER) / ROW) + OVERSCAN_ROWS);
  const drawn = rows.slice(firstRow, lastRow);
  const width = range.days * dayWidth;
  const todayX = diffDays(range.start, today) * dayWidth + dayWidth / 2;
  const weeks = weekColumns(range, dayWidth);
  const showDayLetters = dayWidth >= 14;

  return (
    <div ref={bindScroller} data-testid="timeline-scroller" className={`relative h-full w-full min-w-0 max-w-full overflow-auto ${className}`.trim()}>
      <div role="status" aria-live="polite" className="sr-only">{announcement}</div>
      <div className="relative" style={{ width: labelWidth + width }}>
        <div className="sticky top-0 z-20 flex bg-(--card)" style={{ height: HEADER }}>
          <div className="sticky left-0 z-10 shrink-0 bg-(--card)" style={{ width: labelWidth }} />
          <div className="relative shrink-0" style={{ width }}>
            {weeks.map((week) => (
              <div key={week.start} className="absolute top-0 h-full border-l border-(--border-1)" style={{ left: week.left, width: week.width }}>
                <b className={`block truncate whitespace-nowrap pt-[7px] font-medium text-(--fg) ${showDayLetters ? "px-2.5 text-xs" : "px-1 text-[11px]"}`}>{formatWorkDate(week.start, today)}</b>
                {showDayLetters ? (
                  <div className="flex pt-1">
                    {Array.from({ length: Math.round(week.width / dayWidth) }, (_, offset) => {
                      const day = addDays(week.start, offset);
                      return (
                        <span key={day} className={`flex-1 text-center text-[10px] ${day === today ? "font-semibold text-(--fg)" : "text-(--muted-foreground-2)"}`}>
                          {DAY_LETTERS[dayOfWeek(day)]}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        <div style={{ height: firstRow * ROW }} aria-hidden />
        <ul aria-label="Timeline tasks" className="relative">
          {drawn.map((row) => {
            const span = preview?.id === row.item.id ? preview.span : row.span;
            const editable = Boolean(onUpdateDates) && row.item.canSchedule !== false;
            return (
              <li key={row.item.id}>
                <TimelineRowView
                  row={row}
                  span={span}
                  live={preview?.id === row.item.id}
                  range={range}
                  dayWidth={dayWidth}
                  today={today}
                  labelWidth={labelWidth}
                  selected={row.item.id === selectedId}
                  collapsed={collapsed.has(row.item.id)}
                  editable={editable}
                  onToggle={() => setCollapsed((current) => {
                    const next = new Set(current);
                    if (next.has(row.item.id)) next.delete(row.item.id);
                    else next.add(row.item.id);
                    return next;
                  })}
                  onOpen={onOpen}
                  onReview={onReview}
                  onSchedule={onSchedule}
                  onUpdateDates={onUpdateDates}
                  beginDrag={beginDrag}
                  keyMove={keyMove}
                  wasDragged={() => dragged.current}
                />
              </li>
            );
          })}
        </ul>
        <div style={{ height: (rows.length - lastRow) * ROW }} aria-hidden />

        {arrows.length ? (
          <svg
            className="pointer-events-none absolute z-[1] overflow-visible text-(--muted-foreground-2)"
            style={{ left: labelWidth, top: HEADER }}
            width={width}
            height={rows.length * ROW}
            data-testid="work-dependencies"
            aria-hidden
          >
            {arrows.map((arrow) => (
              <g key={arrow.key} data-testid="work-dependency" data-edge={arrow.key}>
                <path d={arrow.path} fill="none" stroke="currentColor" strokeWidth="1.25" />
                <polygon points={arrow.head} fill="currentColor" />
              </g>
            ))}
          </svg>
        ) : null}

        <div className="pointer-events-none absolute bottom-0 z-10 w-0 border-l-[1.5px] border-red-500/60" style={{ left: labelWidth + todayX, top: HEADER }} data-testid="timeline-today-line">
          <span data-testid="timeline-today" className="absolute -left-4 -top-0.5 rounded bg-red-500 px-1.5 py-px text-[9.5px] text-white">Today</span>
        </div>
      </div>
    </div>
  );
}
