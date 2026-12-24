import type { JSX } from "react";

/** Asks before the conversation and its run records are deleted. */
export function ClearConversationDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}): JSX.Element {
  return (
    <div className="fixed inset-0 bg-(--overlay) z-50 flex items-center justify-center p-4">
      <div className="bg-(--card) border border-(--border-1) rounded-(--radius-button) max-w-md w-full p-6 shadow-overlay">
        <h3 className="text-lg font-bold text-(--fg) mb-2">
          Clear Conversation & Runs?
        </h3>
        <p className="text-sm text-(--muted-foreground-2) mb-5 leading-relaxed">
          This will erase all active conversation history, including lightweight employee
          runtime messages, and delete retained run registry records on the orchestrator.
          Active sandboxes will not be destroyed automatically.
        </p>
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            className="px-4 py-2 rounded-(--radius-button) text-sm font-medium text-(--muted-foreground-2) hover:text-(--fg) bg-(--card) border border-(--border-1) transition-colors"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="px-4 py-2 rounded-(--radius-button) text-sm font-semibold text-(--destructive-text) bg-(--destructive) hover:bg-[color-mix(in_oklch,var(--destructive)_90%,transparent)] transition-colors shadow-card"
            onClick={onConfirm}
          >
            Yes, Clear History
          </button>
        </div>
      </div>
    </div>
  );
}
