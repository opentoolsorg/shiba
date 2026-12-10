import { type JSX, useState } from "react";
import type { TaskConversationContext } from "../task-conversation-context";
import { primaryButtonClass, viewButtonClass } from "./ui/button-classes";

/** The task brief an employee page was opened with. It is text on screen: nothing here runs, approves or sends. */
export function TaskConversationCard({ context, onDismiss, onStartConversation }: {
  context: TaskConversationContext;
  onDismiss(): void;
  /** Opens a private chat with the employee. Given only where the viewer may start one; it sends no message. */
  onStartConversation?(): Promise<void>;
}): JSX.Element {
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = async () => {
    if (!navigator.clipboard?.writeText) return false;
    try {
      await navigator.clipboard.writeText(context.brief);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
      return true;
    } catch {
      return false;
    }
  };
  const start = async () => {
    if (!onStartConversation) return;
    setStarting(true);
    setError(null);
    await copy();
    try {
      await onStartConversation();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The conversation could not be opened.");
    }
    setStarting(false);
  };
  return (
    <section aria-label="Task brief" className="mx-4 mt-3 rounded-lg border border-[var(--border-1)] bg-[var(--section)] p-3 text-[13px]">
      <h2 className="font-medium">Task brief</h2>
      <p className="mt-1 text-[var(--muted-foreground-2)]">
        Opened from “{context.title}”. {onStartConversation
          ? "Starting a conversation copies the brief so you can paste it. This page starts no run and sends nothing."
          : "Copy the brief to share it with this employee. This page starts no run and sends nothing."}
      </p>
      <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-sans">{context.brief}</pre>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        {onStartConversation ? (
          <button type="button" disabled={starting} onClick={() => void start()} className={`${primaryButtonClass} w-full disabled:opacity-50 sm:w-auto`}>
            {starting ? "Opening chat…" : "Start conversation"}
          </button>
        ) : null}
        <button type="button" onClick={() => void copy()} className={`${viewButtonClass} w-full sm:w-auto`}>{copied ? "Copied" : "Copy brief"}</button>
        <button type="button" onClick={onDismiss} className={`${viewButtonClass} w-full sm:w-auto`}>Dismiss</button>
      </div>
      {error ? <p role="alert" className="mt-2 text-[var(--destructive-fg)]">{error}</p> : null}
    </section>
  );
}
