import { useId, type JSX, type ReactNode } from "react";

/**
 * A titled group of page content. The heading names the section landmark, so pick
 * `headingLevel` to fit the page outline (2 under the page title, 3 inside another section).
 */
export function Section({
  title,
  description,
  actions,
  headingLevel = 2,
  children,
  className = "",
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  const headingId = useId();
  const Heading = `h${headingLevel}` as const;
  return (
    <section aria-labelledby={headingId} className={`flex flex-col gap-3 ${className}`.trim()}>
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <Heading id={headingId} className="text-sm font-semibold text-[var(--fg)]">{title}</Heading>
          {description ? <p className="mt-1 max-w-2xl text-[13px] leading-5 text-[var(--muted-foreground-2)]">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
