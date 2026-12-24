import type { JSX } from "react";
import type { IdentityIssue } from "../identity";

/** Says why the dashboard is not live, with a retry. */
export function ConnectionBanner({
  bannerMessage,
  online,
  identityIssue,
  onRetry,
}: {
  bannerMessage: string;
  online: boolean;
  identityIssue: IdentityIssue | null;
  onRetry: () => void;
}): JSX.Element {
  return (
    <div
      role="alert"
      className="shrink-0 flex items-center gap-3 px-4 py-2 bg-(--destructive-soft) border-b border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] text-xs text-(--destructive-fg)"
    >
      <span
        className="size-2 shrink-0 rounded-full bg-(--destructive) animate-pulse"
        aria-hidden="true"
      />
      <span className="flex-1 min-w-0 wrap-break-word">
        {bannerMessage}
        {online && identityIssue ? (
          <span className="text-(--muted-foreground-2)"> Retrying automatically.</span>
        ) : null}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 touch:min-h-11 px-3 py-1 rounded-(--radius-button) border border-[color-mix(in_oklch,var(--destructive)_40%,transparent)] bg-(--card) text-(--destructive-fg) font-medium hover:bg-(--destructive-soft) transition-colors"
      >
        Retry now
      </button>
    </div>
  );
}
