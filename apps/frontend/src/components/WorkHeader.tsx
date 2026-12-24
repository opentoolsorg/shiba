import { AlertTriangle, Plus, Search } from "lucide-react";
import type { JSX, ReactNode } from "react";
import type { TeamWorkFilter } from "../team-work-items";
import { Tooltip } from "./Tooltip";
import { viewButtonClass } from "./ui/button-classes";

export type WorkHeaderViewMode = "list" | "board" | "timeline" | "organization";

export interface WorkHeaderProps {
  countLabel?: string;
  onSearch(): void;
  /** Whether the task filter input (id `work-search`) is currently shown. */
  searchOpen?: boolean;
  activeView: WorkHeaderViewMode;
  onViewChange(view: WorkHeaderViewMode): void;
  /** The team Work surface creates from the bottom composer, so its top bar omits New task. */
  newTask?: {
    onNewTask(): void;
    /** No task can be created yet, for example while the thread registry loads. */
    disabled?: boolean;
    /** Shown beside the disabled New task button to say why. */
    disabledReason?: string;
  };
}

const VIEWS = ["list", "board", "timeline", "organization"] as const;
const focusRing = "focus-visible:outline-2 focus-visible:outline-(--ring)";

/** Top bar of All tasks: the one title, how many tasks are open, the view switch, search and New task. */
export function WorkHeader({ countLabel, onSearch, searchOpen = false, activeView, onViewChange, newTask }: WorkHeaderProps): JSX.Element {
  return (
    <header className="flex min-h-[48px] w-full shrink-0 select-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1">
      <div className="flex min-w-0 flex-1 items-baseline gap-2 sm:flex-none">
        <h1 className="text-[15px] font-semibold text-(--fg)">All tasks</h1>
        {countLabel ? <span className="shrink-0 text-[12px] tabular-nums text-(--muted-foreground-3)">{countLabel}</span> : null}
      </div>

      <fieldset
        aria-label="Work views"
        className="order-last flex w-full items-center gap-0.5 rounded-lg border border-zinc-200/60 bg-(--panel) p-0.5 sm:order-0 sm:w-auto dark:border-zinc-700/60"
      >
        {VIEWS.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={activeView === mode}
            onClick={() => onViewChange(mode)}
            className={`min-h-11 flex-1 rounded-md px-2 py-0.5 text-xs font-medium transition-colors sm:flex-none lg:min-h-7 touch:min-h-11 ${focusRing} ${
              activeView === mode ? "bg-(--card) text-(--fg) shadow-card" : "text-(--muted-foreground-1) hover:text-(--fg)"
            }`}
          >
            {mode.charAt(0).toUpperCase() + mode.slice(1)}
          </button>
        ))}
      </fieldset>

      <div className="flex shrink-0 items-center gap-2 sm:ml-auto">
        <Tooltip content="Filter tasks" side="bottom">
          <button
            type="button"
            onClick={onSearch}
            aria-label="Filter tasks"
            aria-expanded={searchOpen}
            aria-controls="work-search"
            className="size-11 lg:size-7 touch:size-11 rounded-md flex items-center justify-center text-(--icon-muted) hover:text-(--fg) hover:bg-(--secondary,rgba(0,0,0,0.05)) transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-(--ring)"
          >
            <Search className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </Tooltip>

        {newTask?.disabled && newTask.disabledReason ? (
          <span role="status" className="max-w-[16rem] text-pretty wrap-break-word text-xs text-(--muted-foreground-2)">
            {newTask.disabledReason}
          </span>
        ) : null}
        {newTask ? (
          <button
            type="button"
            onClick={newTask.onNewTask}
            disabled={newTask.disabled}
            aria-label="New task"
            className={`${viewButtonClass} shrink-0 disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-8 touch:min-h-11`}
          >
            <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
            <span className="hidden sm:inline">New task</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}

/** Problems that are not tasks. The Needs you filter names them, because they are on another page. */
export interface WorkProblems { count: number; onOpen(): void }

export interface WorkFiltersProps {
  filter: TeamWorkFilter;
  onFilterChange(filter: TeamWorkFilter): void;
  /** Open tasks assigned to the viewer. Left out in the personal workspace, where a task has no assignee. */
  assigned?: number;
  needsYou: number;
  problems?: WorkProblems;
  /** Quiet links at the end of the row. */
  children?: ReactNode;
}

/** Whose tasks the list, board and timeline show. */
export function WorkFilters({ filter, onFilterChange, assigned, needsYou, problems, children }: WorkFiltersProps): JSX.Element {
  const options: { id: TeamWorkFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: 0 },
    ...(assigned === undefined ? [] : [{ id: "assigned" as const, label: "Assigned to me", count: assigned }]),
    { id: "needs-you", label: "Needs you", count: needsYou },
  ];
  return (
    <div className="shrink-0 border-b border-(--border-1) px-3 py-1">
      <div className="flex flex-wrap items-center gap-x-1">
        <fieldset aria-label="Show tasks" className="flex min-w-0 items-center gap-1">
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={filter === option.id}
              onClick={() => onFilterChange(option.id)}
              className={`inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] transition-colors lg:min-h-8 touch:min-h-11 ${focusRing} ${
                filter === option.id ? "bg-(--secondary) font-medium text-(--fg)" : "text-(--muted-foreground-1) hover:text-(--fg)"
              }`}
            >
              {option.label}
              {option.count > 0 ? <span className="tabular-nums text-[12px] text-(--muted-foreground-2)">{option.count}</span> : null}
            </button>
          ))}
        </fieldset>
        {children ? <div className="ml-auto flex items-center">{children}</div> : null}
      </div>
      {filter === "needs-you" && problems && problems.count > 0 ? (
        <button type="button" onClick={problems.onOpen} className={`flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-[13px] text-(--fg) hover:bg-(--surface-subtle) lg:min-h-9 touch:min-h-11 ${focusRing}`}>
          <AlertTriangle className="size-4 shrink-0 text-(--icon-muted)" strokeWidth={1.75} aria-hidden="true" />
          {problems.count === 1 ? "1 problem is on the Needs you page" : `${problems.count} problems are on the Needs you page`}
        </button>
      ) : null}
    </div>
  );
}
