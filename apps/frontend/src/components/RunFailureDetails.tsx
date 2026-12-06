import type { JSX } from "react";

/**
 * Collapsed disclosure for a failed run's preserved technical text
 * (`errorDetail`, secret-redacted server-side). It sits beneath the run's
 * plain-language reason and never replaces it; composed operator guidance is
 * rendered by the caller untouched. Renders nothing when there is no detail
 * or the detail only repeats the reason already shown.
 */
export function RunFailureDetails({
  detail,
  reason,
  className = "",
}: {
  detail?: string | null;
  /** The plain-language sentence already on screen, used to skip a duplicate. */
  reason?: string | null;
  className?: string;
}): JSX.Element | null {
  const text = detail?.trim();
  if (!text || text === reason?.trim()) return null;
  return (
    <details
      data-testid="run-failure-details"
      className={`text-[12px] text-[var(--muted-foreground-2)] ${className}`}
    >
      <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[var(--text-link)]">
        Show technical details
      </summary>
      <section aria-label="Technical failure details">
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words border border-[var(--border-1)] p-2 font-mono text-[12px] text-[var(--muted-foreground-1)]">
          {text}
        </pre>
      </section>
    </details>
  );
}
