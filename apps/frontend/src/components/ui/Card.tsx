import type { JSX, ReactNode } from "react";

const PADDING = {
  none: "",
  sm: "p-3",
  md: "p-4",
  lg: "p-6",
} as const;

/**
 * One page-content card: token border for structure, card radius, no shadow.
 * `header` and `footer` get their own bordered rows; `padding` applies to the body only.
 */
export function Card({
  header,
  footer,
  padding = "md",
  children,
  className = "",
}: {
  header?: ReactNode;
  footer?: ReactNode;
  padding?: keyof typeof PADDING;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <div className={`min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] ${className}`.trim()}>
      {header ? <div className="flex min-h-11 items-center justify-between gap-3 border-b border-[var(--border-1)] px-4 py-2">{header}</div> : null}
      <div className={PADDING[padding]}>{children}</div>
      {footer ? <div className="flex min-h-11 items-center justify-end gap-2 border-t border-[var(--border-1)] px-4 py-2">{footer}</div> : null}
    </div>
  );
}
