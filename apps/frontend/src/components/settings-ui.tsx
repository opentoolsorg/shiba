/** Shared chrome for Settings surfaces — token-based card and rows. */
import type { JSX, ReactNode } from "react";

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <div
      className={`rounded-xl border border-[var(--border-1)] bg-[var(--card)] shadow-card overflow-hidden ${className}`.trim()}
    >
      {children}
    </div>
  );
}
