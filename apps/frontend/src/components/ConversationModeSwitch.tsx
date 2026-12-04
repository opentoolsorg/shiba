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
        status: "Conversation, no task tools",
      }
    : {
        title: "Review before Work runs",
        body: "Review the draft, employee and execution target below. Submitting work requests human approval before execution.",
        status: "Approval-gated execution",
      };

  return (
    <div className="flex shrink-0 items-center">
      <div role="tablist" aria-label="Conversation mode" className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-muted)] p-0.5">
        <button
          type="button"
          role="tab"
          aria-selected={value === "chat"}
          disabled={disabled}
          onClick={() => onChange("chat")}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-h-9 touch:min-h-11 ${value === "chat" ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"}`}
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
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-h-9 touch:min-h-11 ${value === "work" ? "bg-[var(--surface-subtle)] text-[var(--fg)]" : "text-[var(--muted-foreground-2)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"}`}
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
