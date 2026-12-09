import type { JSX } from "react";
import { ChevronDown } from "lucide-react";
import { statusLabel } from "../ui-helpers";

/**
 * Phone-width stand-in for the run progress card and the live browser panel.
 * Below `md` both are tall enough to push the conversation and composer off
 * the first screen, so the chat shows this one-line row instead and reveals
 * them on tap. From `md` up the row is hidden and the panels render as before.
 */
export function RunProgressSummary({
  run,
  expanded,
  onToggle,
  controls,
}: {
  /** The run the card would show; without one the row names the browser panel. */
  run: { status: string; task: string } | undefined;
  expanded: boolean;
  onToggle: () => void;
  /** Ids of the regions the row shows and hides. */
  controls: string;
}): JSX.Element {
  return (
    <button
      type="button"
      data-testid="run-progress-summary"
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onToggle}
      className="mx-3 mt-2 flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg)] px-3 text-start text-xs text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] sm:mx-5 md:hidden"
    >
      {run ? (
        <>
          <span className="shrink-0 font-semibold">{statusLabel(run.status)}</span>
          <span aria-hidden="true" className="shrink-0 text-[var(--muted-foreground-2)]">·</span>
          <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground-2)]">{run.task}</span>
        </>
      ) : (
        <span className="min-w-0 flex-1 truncate font-semibold">Browser</span>
      )}
      <span className="ms-auto inline-flex shrink-0 items-center gap-1 font-medium text-[var(--text-link)]">
        {expanded ? "Hide" : "View"}
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </span>
    </button>
  );
}
