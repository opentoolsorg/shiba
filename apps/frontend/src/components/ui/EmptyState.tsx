import type { ComponentType, JSX, ReactNode } from "react";
import { Search } from "lucide-react";
import { viewButtonClass } from "./button-classes";

export type EmptyStateIcon = ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean | "true" }>;

type HeadingLevel = 2 | 3 | 4;

/**
 * The one empty state for page content: optional icon, title, one line of
 * description, one clear primary action and at most one secondary action.
 *
 * `variant="filtered"` is for "nothing matches these filters": it defaults to a
 * search icon and renders a "Clear filters" button when `onClearFilters` is set.
 * `framed` draws the dashed card used inside page sections; leave it off when the
 * empty state fills a panel or list region on its own.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  variant = "default",
  onClearFilters,
  clearFiltersLabel = "Clear filters",
  framed = false,
  headingLevel = 3,
  className = "",
}: {
  icon?: EmptyStateIcon;
  title?: string;
  description?: ReactNode;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  variant?: "default" | "filtered";
  onClearFilters?: () => void;
  clearFiltersLabel?: string;
  framed?: boolean;
  headingLevel?: HeadingLevel;
  className?: string;
}): JSX.Element {
  const Icon = icon ?? (variant === "filtered" ? Search : undefined);
  const Heading = `h${headingLevel}` as const;
  const primary = action ?? (variant === "filtered" && onClearFilters ? (
    <button type="button" onClick={onClearFilters} className={viewButtonClass}>{clearFiltersLabel}</button>
  ) : null);
  const frame = framed ? "rounded-[var(--radius-card)] border border-dashed border-[var(--border-1)] bg-[var(--card)] px-6 py-10" : "px-4 py-8";
  return (
    <div data-variant={variant} className={`flex min-h-32 flex-col items-center justify-center gap-1.5 text-center ${frame} ${className}`.trim()}>
      {Icon ? <Icon className="mb-1.5 size-6 text-[var(--icon-muted)]" strokeWidth={1.5} aria-hidden="true" /> : null}
      {title ? <Heading className="text-sm font-semibold text-[var(--fg)]">{title}</Heading> : null}
      {description ? <p className="max-w-sm text-balance text-[13px] leading-6 text-[var(--muted-foreground-2)]">{description}</p> : null}
      {primary || secondaryAction ? (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {primary}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
