import type { JSX } from "react";
import { ChevronDown, MessageCircle, Workflow } from "lucide-react";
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 sm:px-5 xl:px-8 shrink-0">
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
      <details className="group min-w-44 flex-1 text-[11px]">
        <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-[11px] leading-5 text-[var(--muted-foreground-2)] transition-colors hover:text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 truncate font-medium text-[var(--muted-foreground-1)]">{copy.title}</span>
          <ChevronDown className="size-3 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="pb-1 pl-2 leading-5 text-[var(--muted-foreground-2)]">
          <p>{copy.body}</p>
          <p className="mt-0.5 font-mono text-[10px] lowercase text-[var(--muted-foreground-3)]">{copy.status}</p>
        </div>
      </details>
    </div>
  );
}
