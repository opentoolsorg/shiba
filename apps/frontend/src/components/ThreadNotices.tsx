import type { JSX } from "react";
import { isModelConnectionFailure, MODEL_SEND_FAILED_MESSAGE } from "./ComposerModelGate";

/** The last notice of a conversation, and why its chat or its runs did not load. */
export function ThreadNotices({
  notice,
  chat,
  runsError,
}: {
  notice: string | null;
  chat: { error?: Error };
  runsError: string | null;
}): JSX.Element {
  return (
    <div className="px-3 sm:px-5 xl:px-6 pt-3 flex flex-col gap-2 shrink-0">
      {notice ? (
        <div
          role="status"
          aria-live="polite"
          className="text-xs text-(--muted-foreground-2) bg-(--card) p-3 rounded-(--radius-button) border border-(--border-1) flex items-start gap-2"
        >
          <svg
            aria-hidden="true"
            className="w-4 h-4 text-(--text-link) shrink-0 mt-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <div className="wrap-break-word whitespace-pre-line">{notice}</div>
        </div>
      ) : null}
      {chat.error ? (
        <div
          role="alert"
          className="text-xs text-(--destructive-fg) bg-(--destructive-soft) p-3 rounded-(--radius-button) border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] flex items-start gap-2"
        >
          <svg
            aria-hidden="true"
            className="w-4 h-4 text-(--destructive) shrink-0 mt-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
          <div className="wrap-break-word">
            {isModelConnectionFailure(chat.error.message)
              ? MODEL_SEND_FAILED_MESSAGE
              : `Chat error: ${chat.error.message}`}
          </div>
        </div>
      ) : null}
      {runsError ? (
        <div className="text-xs text-(--destructive-fg) bg-(--destructive-soft) p-3 rounded-(--radius-button) border border-[color-mix(in_oklch,var(--destructive)_30%,transparent)] flex items-start gap-2">
          <svg
            aria-hidden="true"
            className="w-4 h-4 text-(--destructive) shrink-0 mt-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <div className="wrap-break-word">Runs registry: {runsError}</div>
        </div>
      ) : null}
    </div>
  );
}
