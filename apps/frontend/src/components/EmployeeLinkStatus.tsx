import type { JSX, ReactNode } from "react";

const MUTED = "text-[var(--muted-foreground-2)]";
const ACTION = "inline-flex min-h-11 items-center justify-center rounded-button border border-[var(--border-1)] bg-[var(--card)] px-4 text-xs font-medium text-[var(--fg)] hover:bg-[var(--card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]";

export interface EmployeeLinkStatusProps {
  state: "loading" | "failed" | "unavailable";
  onRetry?: () => void;
  /** Extra context for the unavailable state, such as an empty personal workspace. */
  notice?: ReactNode;
}

/**
 * What an employee link shows before, or instead of, the employee. Unavailable is one
 * message for unknown, unauthorized and other-workspace ids, so the page
 * never confirms that an employee exists or names it.
 */
export function EmployeeLinkStatus({ state, onRetry, notice }: EmployeeLinkStatusProps): JSX.Element {
  if (state === "loading") {
    return <section aria-label="Employee" aria-busy="true" className="flex flex-col gap-2 p-4 lg:p-8">
      <p role="status" className={`text-sm ${MUTED}`}>Loading employee…</p>
    </section>;
  }
  if (state === "failed") {
    return <section aria-label="Employee" className="flex flex-col gap-3 p-4 lg:p-8">
      <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold text-[var(--fg)]">Employees could not be loaded</h2>
      <p className={`text-sm ${MUTED}`}>Check your connection and try again.</p>
      {onRetry ? <div><button type="button" className={ACTION} onClick={onRetry}>Try again</button></div> : null}
    </section>;
  }
  return <section aria-label="Employee unavailable" className="flex flex-col gap-3 p-4 lg:p-8">
    <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold text-[var(--fg)]">Employee unavailable</h2>
    <p className={`max-w-prose text-sm ${MUTED}`}>This employee link can’t be opened here. It may point to an employee that was removed, or one in a workspace you don’t have access to.</p>
    {notice ? <div className="max-w-prose">{notice}</div> : null}
  </section>;
}
