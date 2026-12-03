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
    <div className="flex items-center justify-center px-3 py-1 sm:px-5 xl:px-8 shrink-0">
      <div role="tablist" aria-label="Conversation mode" className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-muted)] p-1">
        <button
          type="button"
          role="tab"
          aria-selected={value === "chat"}
          disabled={disabled}
          onClick={() => onChange("chat")}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-h-9 touch:min-h-11 ${value === "chat" ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"}`}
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
          className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-h-9 touch:min-h-11 ${value === "work" ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"}`}
        >
          <Workflow className="size-4" aria-hidden="true" />
          Work
        </button>
      </div>
      <div className="sr-only">
        <p>{copy.title}</p>
        <p>{copy.body}</p>
        <p>{copy.status}</p>
      </div>
    </div>
  );
}
