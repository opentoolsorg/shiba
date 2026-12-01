import type { JSX } from "react";
import { MessageCircle, Workflow } from "lucide-react";
import type { ConversationMode } from "../conversation-mode";

export function ConversationModeSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: ConversationMode;
  onChange: (mode: ConversationMode) => void;
  disabled?: boolean;
}): JSX.Element {
  const copy = value === "chat"
    ? {
        title: "Shape the plan in Chat",
        body: "Use Chat to shape your plan. Switch to Work to review the same draft before requesting approval.",
        status: "CONVERSATION · NO TASK TOOLS",
      }
    : {
        title: "Review before Work runs",
        body: "Review the draft, employee and execution target below. Submitting work requests human approval before execution.",
        status: "APPROVAL-GATED EXECUTION",
      };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-[var(--line)] px-3 py-3 sm:px-5 xl:px-8 shrink-0">
      <div role="tablist" aria-label="Conversation mode" className="inline-flex items-center gap-1 rounded-full border border-[var(--border-1)] bg-[var(--panel)] p-1 shadow-[var(--sh-plate)]">
        <button
          type="button"
          role="tab"
          aria-selected={value === "chat"}
          disabled={disabled}
          onClick={() => onChange("chat")}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] ${value === "chat" ? "bg-[var(--primary)] text-[var(--primary-text)] shadow-[var(--sh-plate)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--card)] hover:text-[var(--fg)]"}`}
        >
          <MessageCircle className="size-4" aria-hidden="true" />
          Chat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={value === "work"}
          disabled={disabled}
          onClick={() => onChange("work")}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] ${value === "work" ? "bg-[var(--primary)] text-[var(--primary-text)] shadow-[var(--sh-plate)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--card)] hover:text-[var(--fg)]"}`}
        >
          <Workflow className="size-4" aria-hidden="true" />
          Work
        </button>
      </div>
      <div className="min-w-56 flex-1">
        <p className="text-xs font-medium text-[var(--fg)]">{copy.title}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--muted-foreground-2)]">{copy.body}</p>
      </div>
      <span className="hidden rounded-full border border-[var(--border-1)] bg-[var(--card)] px-2.5 py-1 font-mono text-[10px] tracking-wide text-[var(--muted-foreground-3)] sm:inline-flex">
        {copy.status}
      </span>
    </div>
  );
}
