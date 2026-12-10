import { type JSX, useState } from "react";
import type { TaskConversationContext } from "../task-conversation-context";
import { viewButtonClass } from "./ui/button-classes";

/** The task brief an employee page was opened with. It is text on screen: nothing here runs, approves or sends. */
export function TaskConversationCard({ context, onDismiss }: { context: TaskConversationContext; onDismiss(): void }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(context.brief).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    }).catch(() => undefined);
  };
  return (
    <section aria-label="Task brief" className="mx-4 mt-3 rounded-lg border border-[var(--border-1)] bg-[var(--section)] p-3 text-[13px]">
      <h2 className="font-medium">Task brief</h2>
      <p className="mt-1 text-[var(--muted-foreground-2)]">
        Opened from “{context.title}”. Copy it into a conversation with this employee. Opening this page starts no run and sends nothing.
      </p>
      <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-sans">{context.brief}</pre>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={copy} className={`${viewButtonClass} w-full sm:w-auto`}>{copied ? "Copied" : "Copy brief"}</button>
        <button type="button" onClick={onDismiss} className={`${viewButtonClass} w-full sm:w-auto`}>Dismiss</button>
      </div>
    </section>
  );
}
