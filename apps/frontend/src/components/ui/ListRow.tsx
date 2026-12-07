import type { JSX, MouseEventHandler, ReactNode } from "react";

/**
 * Bordered container for a collection of `ListRow`s; the default way to show a list on a page.
 * Renders a `ul`, so give it an `aria-label` when no visible heading names it.
 */
export function ListGroup({ children, className = "", "aria-label": ariaLabel }: { children: ReactNode; className?: string; "aria-label"?: string }): JSX.Element {
  return (
    <ul aria-label={ariaLabel} className={`min-w-0 divide-y divide-[var(--border-1)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] ${className}`.trim()}>
      {children}
    </ul>
  );
}

const ROW = "flex min-h-11 min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left";
const INTERACTIVE = "transition-colors hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50";

/**
 * One row of a `ListGroup`: media, title, description, meta and actions slots.
 * With `href` it is a link, with `onClick` a button, otherwise static. Actions sit outside
 * the link/button so they stay separate tab stops. `selected` marks the open item.
 */
export function ListRow({
  title,
  description,
  media,
  meta,
  actions,
  href,
  onClick,
  selected = false,
  disabled = false,
  className = "",
}: {
  title: ReactNode;
  description?: ReactNode;
  media?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  href?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  selected?: boolean;
  disabled?: boolean;
  className?: string;
}): JSX.Element {
  const body = (
    <>
      {media ? <span className="flex shrink-0 items-center text-[var(--icon-muted)]">{media}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium text-[var(--fg)]">{title}</span>
        {description ? <span className="truncate text-[12px] leading-5 text-[var(--muted-foreground-2)]">{description}</span> : null}
      </span>
      {meta ? <span className="shrink-0 text-[12px] tabular-nums text-[var(--muted-foreground-2)]">{meta}</span> : null}
    </>
  );
  const current = selected ? "true" : undefined;
  let main: JSX.Element;
  if (href && !disabled) {
    main = <a href={href} onClick={onClick} aria-current={current} className={`${ROW} ${INTERACTIVE}`}>{body}</a>;
  } else if (onClick || href) {
    main = <button type="button" onClick={onClick} disabled={disabled} aria-current={current} className={`${ROW} ${INTERACTIVE}`}>{body}</button>;
  } else {
    main = <div className={ROW}>{body}</div>;
  }
  return (
    <li data-selected={selected ? "" : undefined} className={`flex min-w-0 items-center ${selected ? "bg-[var(--secondary)]" : ""} ${className}`.replace(/\s+/g, " ").trim()}>
      {main}
      {actions ? <div className="flex shrink-0 items-center gap-1 pr-3">{actions}</div> : null}
    </li>
  );
}
