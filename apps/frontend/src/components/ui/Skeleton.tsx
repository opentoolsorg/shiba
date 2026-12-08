import type { JSX } from "react";

/*
 * Structural loading placeholders. The `.skeleton` class (styles.css) owns the shimmer and
 * turns it off under `prefers-reduced-motion: reduce`, so these add no motion of their own.
 */

const TITLE_WIDTHS = ["w-2/5", "w-1/3", "w-1/2", "w-1/4"] as const;
const DETAIL_WIDTHS = ["w-3/5", "w-1/2", "w-2/3", "w-2/5"] as const;

/** Stable keys for a fixed run of identical placeholders that never reorder. */
const placeholderKeys = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

/** Placeholder rows shaped like a `ListGroup` of `ListRow`s. */
export function ListSkeleton({ rows = 4, label = "Loading list", media = true }: { rows?: number; label?: string; media?: boolean }): JSX.Element {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)]">
      <div aria-hidden="true" className="divide-y divide-[var(--border-1)]">
        {placeholderKeys("row", rows).map((key, index) => (
          <div key={key} className="flex min-h-11 items-center gap-3 px-4 py-2.5">
            {media ? <div className="skeleton size-8 shrink-0 rounded-md" /> : null}
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className={`skeleton h-3 rounded-sm ${TITLE_WIDTHS[index % TITLE_WIDTHS.length]}`} />
              <div className={`skeleton h-2.5 rounded-sm ${DETAIL_WIDTHS[index % DETAIL_WIDTHS.length]}`} />
            </div>
            <div className="skeleton h-2.5 w-12 shrink-0 rounded-sm" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Placeholder for a whole page body: a heading block, then one or more list sections. */
export function PageSkeleton({ sections = 2, label = "Loading page" }: { sections?: number; label?: string }): JSX.Element {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="flex flex-col gap-8">
      <div aria-hidden="true" className="flex flex-col gap-2">
        <div className="skeleton h-5 w-48 rounded-sm" />
        <div className="skeleton h-3 w-80 max-w-full rounded-sm" />
      </div>
      <div aria-hidden="true" className="flex flex-col gap-8">
        {placeholderKeys("section", sections).map((key) => (
          <div key={key} className="flex flex-col gap-3">
            <div className="skeleton h-3.5 w-32 rounded-sm" />
            <ListSkeletonRows />
          </div>
        ))}
      </div>
    </div>
  );
}

function ListSkeletonRows(): JSX.Element {
  return (
    <div className="divide-y divide-[var(--border-1)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)]">
      {TITLE_WIDTHS.slice(0, 3).map((width) => (
        <div key={width} className="flex min-h-11 items-center gap-3 px-4 py-2.5">
          <div className="skeleton size-8 shrink-0 rounded-md" />
          <div className={`skeleton h-3 rounded-sm ${width}`} />
        </div>
      ))}
    </div>
  );
}
