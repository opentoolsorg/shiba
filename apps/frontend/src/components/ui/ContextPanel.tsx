import { useState, type ComponentType, type JSX, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { EmptyState as SharedEmptyState, type EmptyStateIcon } from "./EmptyState";

export type Scope = "personal" | "workspace";

const iconButton =
  "size-11 rounded-md flex items-center justify-center text-(--muted-foreground-2) hover:text-(--fg) hover:bg-(--secondary) transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) sm:size-9 touch:size-11";

export function PanelIconButton({ label, onClick, children, quiet = false }: { label: string; onClick?: () => void; children: ReactNode; quiet?: boolean }): JSX.Element {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className={`${iconButton} ${quiet ? "panel-quiet-action" : ""}`}>{children}</button>;
}

/** The column beside the menu that holds a page's own list: title row, content, then a footer that stays in view. */
export function ContextPanel({ title, actions, footer, children, className = "" }: {
  title: string;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <aside aria-label={title} className={`shiba-destination-panel flex h-full shrink-0 flex-col overflow-hidden ${className}`.trim()}>
      <div className="flex shrink-0 items-center justify-between min-h-12 px-4 py-2">
        <h2 className="text-[13px] font-medium text-(--fg)">{title}</h2>
        <div className="panel-action-cluster flex items-center gap-1">{actions}</div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-4">{children}</div>
      {footer ? <div className="shrink-0 border-t border-(--border-1) px-3 py-2">{footer}</div> : null}
    </aside>
  );
}

export interface PanelPage {
  label: string;
  active: boolean;
  onOpen: () => void;
}
/** The other pages of an area. The menu has one item for each area, so its list has the rest. */
export function PanelPages({ label, pages }: { label: string; pages: readonly PanelPage[] }): JSX.Element {
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5">
      {pages.map((page) => <PanelNavItem key={page.label} label={page.label} active={page.active} onClick={page.onOpen} />)}
    </nav>
  );
}

export function PanelNavItem({ icon: Icon, label, active = false, disabled = false, onClick, trailing }: {
  icon?: ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean | "true" }>;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  trailing?: ReactNode;
}): JSX.Element {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-current={active ? "page" : undefined}
      className={`flex min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring) ${active ? "bg-(--secondary-hover) font-medium text-(--fg)" : "text-(--muted-foreground-2) hover:bg-(--shiba-hover) hover:text-(--fg)"}`}>
      {Icon ? <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" /> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );
}

/** Collapsible muted group ("Needs you", "Recents", "Channels"…) with its own empty line. */
export function PanelGroup({ label, emptyText, action, defaultOpen = true, children }: {
  label: string;
  emptyText?: string;
  action?: ReactNode;
  defaultOpen?: boolean;
  children?: ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);
  const empty = children === undefined || children === null || (Array.isArray(children) && children.length === 0);
  return (
    <section aria-label={label} className="mt-4 flex flex-col first:mt-1">
      <div className="flex items-center justify-between px-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex w-fit items-center gap-1.5 min-h-9 rounded py-1 text-[12px] font-medium text-(--muted-foreground-2) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)">
          {label}
          <ChevronDown className={`size-3 transition-transform duration-150 ${open ? "" : "-rotate-90"}`} strokeWidth={2} aria-hidden="true" />
        </button>
        {action}
      </div>
      {open ? empty ? emptyText ? <p className="px-1 py-1 text-[12px] text-(--muted-foreground-3)">{emptyText}</p> : null : <div className="flex flex-col gap-0.5 pt-1">{children}</div> : null}
    </section>
  );
}

/** Main card: full-height rounded card beside the context panel. */
export function MainCard({ children, className = "" }: { children: ReactNode; className?: string }): JSX.Element {
  return <div className={`shiba-content-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${className}`.trim()}>{children}</div>;
}

/** Centered empty state that fills its region. Delegates to the shared `EmptyState` in `./EmptyState`. */
export function EmptyState({ icon, title, description, action }: {
  icon?: EmptyStateIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}): JSX.Element {
  return <SharedEmptyState icon={icon} title={title} description={description} action={action} className="flex-1" />;
}
