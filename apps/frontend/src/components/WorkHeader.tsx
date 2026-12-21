import { Plus, Search } from "lucide-react";
import type { JSX } from "react";
import { Tooltip } from "./Tooltip";
import { Breadcrumbs, SidebarToggle } from "./ui/ViewChrome";

export type WorkHeaderViewMode = "list" | "board" | "timeline" | "organization";

export interface WorkHeaderProps {
  crumbs: string[];
  countLabel?: string;
  sidebarCollapsed: boolean;
  onToggleSidebar(): void;
  onSearch(): void;
  /** Whether the task filter input (id `work-search`) is currently shown. */
  searchOpen?: boolean;
  onNewTask(): void;
  /** No task can be created yet, for example while the thread registry loads. */
  newTaskDisabled?: boolean;
  /** Shown beside the disabled New task button to say why. */
  newTaskDisabledReason?: string;
  activeView?: WorkHeaderViewMode;
  onViewChange?: (view: WorkHeaderViewMode) => void;
  /** The Work surface creates from the bottom composer, so the top bar can omit this button. */
  showNewTask?: boolean;
  className?: string;
}

/**
 * Top bar (48px) for the Work main card:
 * Left: sidebar toggle icon button, breadcrumb crumbs (Workspace > Work > List [> task title]), and optional count label (e.g. "0 open").
 * Center: visible segmented view switcher when sidebar is collapsed or on screens below lg.
 * Right: search icon button and "New task" button with plus icon.
 */
export function WorkHeader({
  crumbs,
  countLabel,
  sidebarCollapsed = false,
  onToggleSidebar,
  onSearch,
  searchOpen = false,
  onNewTask,
  newTaskDisabled = false,
  newTaskDisabledReason,
  activeView,
  onViewChange,
  showNewTask = true,
  className = "",
}: WorkHeaderProps): JSX.Element {
  return (
    <header
      className={`min-h-[48px] w-full px-4 py-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 select-none shrink-0 ${className}`.trim()}
    >
      {/* Left: sidebar toggle + breadcrumbs */}
      <div className="flex items-center gap-2.5 min-w-0">
        <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} />
        <Breadcrumbs crumbs={crumbs} count={countLabel} />
      </div>

      {/* Center: view switcher shown when sidebarCollapsed or below lg */}
      {activeView && onViewChange ? (
        <fieldset
          aria-label="Work views"
          className={`${sidebarCollapsed ? "flex" : "flex lg:hidden"} order-last w-full sm:order-0 sm:w-auto items-center gap-0.5 rounded-lg bg-(--panel) p-0.5 border border-zinc-200/60 dark:border-zinc-700/60`}
        >
          {(["list", "board", "timeline", "organization"] as const).map((mode) => {
            const label = mode.charAt(0).toUpperCase() + mode.slice(1);
            const isActive = activeView === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={isActive}
                onClick={() => onViewChange(mode)}
                className={`min-h-11 flex-1 sm:flex-none lg:min-h-0 px-2 py-0.5 text-xs font-medium rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-(--ring) ${
                  isActive
                    ? "bg-(--card) text-(--fg) shadow-card"
                    : "text-(--muted-foreground-1) hover:text-(--fg)"
                }`}
              >
                {label}
              </button>
            );
          })}
        </fieldset>
      ) : null}

      {/* Right: search + new task button */}
      <div className="flex items-center gap-2 shrink-0">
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

        {newTaskDisabled && newTaskDisabledReason ? (
          <span role="status" className="max-w-[16rem] text-pretty wrap-break-word text-xs text-(--muted-foreground-2)">
            {newTaskDisabledReason}
          </span>
        ) : null}
        {showNewTask ? (
          <button
            type="button"
            onClick={onNewTask}
            disabled={newTaskDisabled}
            aria-label="New task"
            className="h-11 min-w-11 lg:h-8 lg:min-w-0 touch:h-11 px-2.5 rounded-lg bg-(--primary) text-(--primary-text) hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed text-[13px] font-medium flex items-center justify-center gap-1.5 transition-opacity shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-(--ring)"
          >
            <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
            <span className="hidden sm:inline">New task</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
