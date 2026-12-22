import type { JSX } from "react";

/** Inline failed-fetch state for list panels, so a load error never reads as "empty". */
export function LoadErrorState({
  message,
  onRetry,
  retryLabel = "Retry",
  action,
}: {
  message: string;
  onRetry: () => void;
  retryLabel?: string;
  /** An optional fix the user can take besides retrying, such as signing in again. */
  action?: { label: string; onClick: () => void };
}): JSX.Element {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 py-8 border border-dashed border-[color-mix(in_oklch,var(--destructive)_40%,transparent)] rounded-button bg-[color-mix(in_oklch,var(--destructive)_5%,transparent)] text-center px-4"
    >
      <p className="text-xs text-(--destructive) wrap-break-word">{message}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="text-xs font-semibold text-(--text-link) border border-[color-mix(in_oklch,var(--accent-border)_40%,transparent)] bg-(--primary-soft) hover:bg-(--primary-soft-hover) rounded-button px-3 py-1.5 touch:min-h-11 transition-colors"
        >
          {action.label}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onRetry}
        className="text-xs font-semibold text-(--text-link) border border-[color-mix(in_oklch,var(--accent-border)_40%,transparent)] bg-(--primary-soft) hover:bg-(--primary-soft-hover) rounded-button px-3 py-1.5 touch:min-h-11 transition-colors"
      >
        {retryLabel}
      </button>
      </div>
    </div>
  );
}
