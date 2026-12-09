import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, CircleDashed, PanelLeft } from "lucide-react";
import { Tooltip } from "../Tooltip";
import { viewButtonClass } from "./button-classes";
import { EmptyState } from "./EmptyState";

/** Sidebar toggle shared by every view header. Only shown at lg+, where the side panel exists. */
export function SidebarToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = collapsed ? "Expand sidebar" : "Collapse sidebar";
  return (
    <Tooltip content={label} shortcut="⌘B" side="bottom">
      <button
        type="button"
        onClick={onToggle}
        aria-label={label}
        aria-expanded={!collapsed}
        className="hidden size-7 touch:size-11 shrink-0 items-center justify-center rounded-md text-[var(--icon-muted)] transition-colors hover:bg-[var(--secondary,rgba(0,0,0,0.05))] hover:text-[var(--fg)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)] lg:flex"
      >
        <PanelLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

/**
 * Breadcrumb trail, `Workspace > Area > Item`; the last crumb is the current page.
 * Below `sm` only the immediate parent and the current crumb show. Parents keep their
 * intrinsic width (capped), so only the current crumb truncates and a parent never
 * collapses to a few letters or a bare chevron.
 */
export function Breadcrumbs({ crumbs, count, heading = false }: { crumbs: readonly string[]; count?: string; heading?: boolean }) {
  const parentIdx = crumbs.length - 2;
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
      <ol className="flex min-w-0 items-center gap-1.5">
        {crumbs.map((crumb, idx) => {
          const isLast = idx === crumbs.length - 1;
          const Crumb = heading && isLast ? "h1" : "span";
          const itemClass = isLast ? "flex min-w-0" : idx < parentIdx ? "sr-only shrink-0 sm:not-sr-only sm:flex" : "flex shrink-0";
          return (
            <li key={`${crumb}-${idx}`} className={`${itemClass} items-center gap-1.5`}>
              {idx > 0 ? <ChevronRight className={`size-3.5 shrink-0 text-[var(--muted-foreground-3)] ${idx === parentIdx ? "hidden sm:block" : ""}`.trim()} strokeWidth={1.5} aria-hidden="true" /> : null}
              <Crumb
                className={isLast ? "min-w-0 max-w-[12rem] truncate text-[14px] font-medium text-[var(--fg)] sm:max-w-[20rem]" : "max-w-[8rem] truncate whitespace-nowrap text-[14px] text-[var(--muted-foreground-2)] sm:max-w-[12rem]"}
                title={crumb}
                aria-current={isLast ? "page" : undefined}
              >
                {crumb}
              </Crumb>
            </li>
          );
        })}
      </ol>
      {count ? <span className="ml-1 shrink-0 text-[12px] font-normal tabular-nums text-[var(--muted-foreground-3)]">{count}</span> : null}
    </nav>
  );
}

/**
 * The one header every area uses: a 48px row aligned with the side-panel header.
 * Left: sidebar toggle and a `Workspace > Area > Item` breadcrumb. Right: the view's actions
 * (`actions`, or `children` for existing call sites). An optional `description` line and a
 * `tabs` row sit under the 48px row inside the same header, so the page body stays one scroller.
 */
export function ViewHeader({ workspace = "Personal", section, view, crumbs: crumbsOverride, count, children, actions, description, tabs, leading, sidebarCollapsed = false, onToggleSidebar }: {
  workspace?: string;
  section: string;
  view?: string;
  /** Replaces the `workspace > section > view` trail when a view needs its own crumbs. */
  crumbs?: readonly string[];
  count?: string;
  children?: ReactNode;
  actions?: ReactNode;
  description?: ReactNode;
  tabs?: ReactNode;
  leading?: ReactNode;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}) {
  const crumbs = crumbsOverride ?? (view && view !== section ? [workspace, section, view] : [workspace, section]);
  const row = (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        {onToggleSidebar ? <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} /> : null}
        {leading}
        <Breadcrumbs crumbs={crumbs} count={count} />
      </div>
      {actions || children ? <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}{children}</div> : null}
    </>
  );
  if (!description && !tabs) {
    return (
      <header className="flex min-h-12 shrink-0 select-none flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-[var(--border-1)] bg-[var(--chrome)] px-4 py-1">
        {row}
      </header>
    );
  }
  return (
    <header className="flex shrink-0 flex-col border-b border-[var(--border-1)] bg-[var(--chrome)]">
      <div className="flex min-h-12 select-none flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-1">{row}</div>
      {description ? <p className="max-w-2xl px-4 pb-3 text-[13px] leading-5 text-[var(--muted-foreground-2)]">{description}</p> : null}
      {tabs ? <div className="min-w-0 px-4">{tabs}</div> : null}
    </header>
  );
}

export function ViewGroup({ title, count, children, dotClass, icon }: { title: string; count?: number; children: ReactNode; dotClass?: string; icon?: ReactNode }) {
  return (
    <details open className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-[13px] font-medium text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-3.5 -rotate-90 text-[var(--icon-muted)] group-open:rotate-0" />
        {icon ?? <span aria-hidden="true" className={`size-2 rounded-full border border-[var(--border-3)] ${dotClass ?? ""}`} />}
        {title}
        {count !== undefined ? <span className="font-normal tabular-nums text-[var(--muted-foreground-2)]">{count}<span className="sr-only"> {count === 1 ? "item" : "items"}</span></span> : null}
      </summary>
      {children}
    </details>
  );
}

/** Quiet empty state: one line of explanation and at most one clear action. Delegates to the shared `EmptyState`. */
export function ViewEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <EmptyState icon={CircleDashed} description={children} action={action} />;
}

export { viewButtonClass };
