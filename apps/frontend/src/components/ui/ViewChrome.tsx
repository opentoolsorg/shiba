import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, CircleDashed, PanelLeft } from "lucide-react";
import { Tooltip } from "../Tooltip";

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
        className="hidden size-7 touch:size-11 shrink-0 items-center justify-center rounded-md text-[var(--icon-muted,#71717a)] transition-colors hover:bg-[var(--secondary,rgba(0,0,0,0.05))] hover:text-[var(--fg,#0a0a0a)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)] lg:flex"
      >
        <PanelLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

/** Breadcrumb trail, `Workspace > Area > Item`; the last crumb is the current page. */
export function Breadcrumbs({ crumbs, count, heading = false }: { crumbs: readonly string[]; count?: string; heading?: boolean }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
      <ol className="flex min-w-0 items-center gap-1.5">
        {crumbs.map((crumb, idx) => {
          const isLast = idx === crumbs.length - 1;
          const Crumb = heading && isLast ? "h1" : "span";
          return (
            <li key={`${crumb}-${idx}`} className="flex min-w-0 items-center gap-1.5">
              {idx > 0 ? <ChevronRight className="size-3.5 shrink-0 text-[var(--muted-foreground-3,#a5a69b)]" strokeWidth={1.5} aria-hidden="true" /> : null}
              <Crumb
                className={isLast ? "max-w-[12rem] truncate text-[14px] font-medium text-[var(--fg,#0a0a0a)] sm:max-w-[20rem]" : "truncate text-[14px] text-[var(--muted-foreground-2,#71717a)]"}
                title={crumb}
                aria-current={isLast ? "page" : undefined}
              >
                {crumb}
              </Crumb>
            </li>
          );
        })}
      </ol>
      {count ? <span className="ml-1 shrink-0 text-[12px] font-normal tabular-nums text-[var(--muted-foreground-3,#a5a69b)]">{count}</span> : null}
    </nav>
  );
}

/**
 * The one header every area uses: a 48px row aligned with the side-panel header.
 * Left: sidebar toggle and a `Workspace > Area > Item` breadcrumb. Right: the view's actions.
 */
export function ViewHeader({ workspace = "Personal", section, view, count, children, leading, sidebarCollapsed = false, onToggleSidebar }: { workspace?: string; section: string; view?: string; count?: string; children?: ReactNode; leading?: ReactNode; sidebarCollapsed?: boolean; onToggleSidebar?: () => void }) {
  const crumbs = view && view !== section ? [workspace, section, view] : [workspace, section];
  return (
    <header className="flex min-h-12 shrink-0 select-none flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-[var(--border-1)] bg-[var(--chrome)] px-4 py-1">
      <div className="flex min-w-0 items-center gap-2.5">
        {onToggleSidebar ? <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} /> : null}
        {leading}
        <Breadcrumbs crumbs={crumbs} count={count} />
      </div>
      {children ? <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div> : null}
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

/** Quiet empty state: one line of explanation and at most one clear action. */
export function ViewEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-3 px-4 py-8 text-center text-[13px] leading-6 text-[var(--muted-foreground-2)]">
      <CircleDashed aria-hidden="true" className="size-6 text-[var(--icon-muted)]" strokeWidth={1.5} />
      <p className="max-w-sm text-balance">{children}</p>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export const viewButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--secondary)] px-3 text-[13px] font-medium text-[var(--fg)] transition-colors hover:bg-[var(--secondary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";
