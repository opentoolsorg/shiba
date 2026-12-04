import { AppAreaNavigation } from "../../layouts/AppShell";
import { useState, type ComponentType, type JSX, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export type Scope = "personal" | "workspace";

const iconButton =
  "size-11 rounded-md flex items-center justify-center text-[var(--muted-foreground-2)] hover:text-[var(--fg)] hover:bg-[var(--secondary)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:size-9 touch:size-11";

export function PanelIconButton({ label, onClick, children, quiet = false }: { label: string; onClick?: () => void; children: ReactNode; quiet?: boolean }): JSX.Element {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className={`${iconButton} ${quiet ? "panel-quiet-action" : ""}`}>{children}</button>;
}

/** ~265px context panel: title row, optional scope switch, then content. */
export function ContextPanel({ title, actions, children, className = "", scope, showAreaNavigation = true, beforeTitle }: {
  title: string;
  actions?: ReactNode;
  scope?: Scope;
  onScopeChange?: (scope: Scope) => void;
  showAreaNavigation?: boolean;
  beforeTitle?: ReactNode;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <aside aria-label={title} className={`shiba-destination-panel flex h-full shrink-0 flex-col overflow-hidden ${className}`.trim()}>
      {scope ? (
        <div className="flex shrink-0 items-center gap-2 px-3 pb-1 pt-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-[var(--secondary)] text-[11px] font-semibold text-[var(--muted-foreground-1)]" aria-hidden="true">
            {scope === "workspace" ? "T" : "P"}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
            {scope === "workspace" ? "Team workspace" : "Personal workspace"}
          </span>
        </div>
      ) : null}
      {beforeTitle}
      {showAreaNavigation ? <AppAreaNavigation /> : null}
      <div className="flex shrink-0 items-center justify-between min-h-12 px-4 py-2">
        <h2 className="text-[13px] font-medium tracking-tight text-[var(--fg)]">{title}</h2>
        <div className="panel-action-cluster flex items-center gap-1">{actions}</div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-4">{children}</div>
    </aside>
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
      className={`flex min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] ${active ? "bg-[var(--secondary)] font-medium text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--secondary-hover)] hover:text-[var(--fg)]"}`}>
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
          className="flex w-fit items-center gap-1.5 min-h-9 rounded py-1 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--muted-foreground-3)] hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
          {label}
          <ChevronDown className={`size-3 transition-transform duration-150 ${open ? "" : "-rotate-90"}`} strokeWidth={2} aria-hidden="true" />
        </button>
        {action}
      </div>
      {open ? empty ? emptyText ? <p className="px-1 py-1 text-[12px] text-[var(--muted-foreground-3)]">{emptyText}</p> : null : <div className="flex flex-col gap-0.5 pt-1">{children}</div> : null}
    </section>
  );
}

/** Main card: full-height rounded card beside the context panel. */
export function MainCard({ children, className = "" }: { children: ReactNode; className?: string }): JSX.Element {
  return <div className={`shiba-content-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${className}`.trim()}>{children}</div>;
}

/** Centered empty state: muted icon, bold title, muted description, optional action. */
export function EmptyState({ icon: Icon, title, description, action }: {
  icon?: ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean | "true" }>;
  title: string;
  description?: string;
  action?: ReactNode;
}): JSX.Element {
  return (
    <div className="flex flex-1 select-none flex-col items-center justify-center p-8 text-center">
      {Icon ? <Icon className="mb-2 size-8 text-[var(--muted-foreground-3)]" strokeWidth={1.5} aria-hidden="true" /> : null}
      <h3 className="text-sm font-semibold text-[var(--fg)]">{title}</h3>
      {description ? <p className="mt-1 text-[13px] text-[var(--muted-foreground-2)]">{description}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
