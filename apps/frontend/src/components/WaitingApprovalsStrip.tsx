import type { JSX } from "react";

/** The line above a conversation that says how many approvals wait, or what the last decision did. */
export function WaitingApprovalsStrip({
  pendingApprovalCount,
  hasSignInApproval,
  approvalAnnouncement,
  onReview,
}: {
  pendingApprovalCount: number;
  hasSignInApproval: boolean;
  approvalAnnouncement: string;
  /** Without it, the approvals are in the conversation itself. */
  onReview?: () => void;
}): JSX.Element {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-b border-(--border-1) px-3 py-2 sm:px-5 xl:px-6">
      <p
        className="text-sm font-medium text-(--fg)"
        role="status"
        aria-live="polite"
      >
        {pendingApprovalCount > 0 ? (
          <span className="flex items-center gap-2 text-(--warning-fg)">
            <span className="w-2.5 h-2.5 rounded-full bg-(--warning-fg) animate-pulse" />
            {hasSignInApproval && pendingApprovalCount === 1
              ? "Saved sign-in waiting for your approval."
              : `${pendingApprovalCount} ${hasSignInApproval ? "request" : "task"}${pendingApprovalCount === 1 ? "" : "s"} waiting for your approval.`}
          </span>
        ) : (
          <span className="text-(--success-fg) flex items-center gap-2">
            <svg
              aria-hidden="true"
              className="w-4 h-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M5 13l4 4L19 7"
              />
            </svg>
            {approvalAnnouncement}
          </span>
        )}
      </p>
      {onReview ? (
        <button
          type="button"
          onClick={onReview}
          className="min-h-9 shrink-0 rounded-(--radius-button) px-3 text-xs font-medium text-(--warning-fg) transition-colors hover:bg-(--secondary) touch:min-h-11"
        >
          Review
        </button>
      ) : null}
    </div>
  );
}
