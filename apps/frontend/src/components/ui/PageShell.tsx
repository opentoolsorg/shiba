import type { JSX, ReactNode } from "react";

const WIDTHS = {
  narrow: "max-w-2xl",
  default: "max-w-5xl",
  wide: "max-w-7xl",
  full: "",
} as const;

/**
 * The single scroll owner for a view. A fixed `header` (usually `ViewHeader`) sits above
 * one scrolling body; an optional `aside` scrolls on its own beside the body at lg+ and is
 * hidden below lg, so put only supplementary detail there.
 * Sized with `h-full`, never `h-screen`, so it fits whatever region the app shell gives it.
 * Content inside should not add its own `overflow-y-auto`.
 */
export function PageShell({
  header,
  aside,
  asideLabel,
  maxWidth = "default",
  padded = true,
  bodyLabel,
  children,
  className = "",
}: {
  header?: ReactNode;
  aside?: ReactNode;
  /** Accessible name for the aside landmark. */
  asideLabel?: string;
  maxWidth?: keyof typeof WIDTHS;
  /** Page gutters around the body content. Turn off for edge-to-edge lists or tables. */
  padded?: boolean;
  /** Accessible name for the scrolling body, so keyboard users can find it. */
  bodyLabel?: string;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  const container = `${WIDTHS[maxWidth]} ${maxWidth === "full" ? "" : "mx-auto"} w-full ${padded ? "px-4 py-6 lg:px-8" : ""}`.replace(/\s+/g, " ").trim();
  return (
    <div className={`flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${className}`.trim()}>
      {header}
      <div className="flex min-h-0 min-w-0 flex-1">
        <section data-page-body="" aria-label={bodyLabel} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className={container}>{children}</div>
        </section>
        {aside ? (
          <aside aria-label={asideLabel} className="hidden min-h-0 w-80 shrink-0 overflow-y-auto border-l border-[var(--border-1)] lg:block">
            {aside}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
