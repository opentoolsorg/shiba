import { Check, AlertCircle, Loader2, MessageSquare } from "lucide-react";
import type { JSX } from "react";
import type { WebThread } from "../agent-threads";
import { formatTimeAgo } from "../ui-helpers";

export type ThreadRunState = "idle" | "working" | "waiting";

/** Live state from the caller wins; persisted session metadata is the fallback. */
export function threadRunState(
  thread: WebThread,
  threadStates?: Record<string, ThreadRunState>,
): ThreadRunState {
  const live = threadStates?.[thread.id];
  if (live) return live;
  const status = thread.metadata?.status;
  if (status === "running" || status === "working" || status === "live") return "working";
  if (status === "waiting-approval" || status === "waiting") return "waiting";
  return "idle";
}

export function agentRunState(
  threads: WebThread[],
  threadStates?: Record<string, ThreadRunState>,
): ThreadRunState {
  const states = threads.map((thread) => threadRunState(thread, threadStates));
  return states.includes("working") ? "working" : states.includes("waiting") ? "waiting" : "idle";
}

const stateLabel: Record<ThreadRunState, string> = {
  idle: "Idle",
  working: "Working",
  waiting: "Waiting",
};
const stateText: Record<ThreadRunState, string> = {
  idle: "",
  working: "text-[var(--success-fg)]",
  waiting: "text-[var(--warning-fg)]",
};

/** Status glyph: spinner while running, alert when waiting on you, check once completed. */
function ThreadGlyph({ state, done }: { state: ThreadRunState; done: boolean }): JSX.Element {
  const base = "size-3.5 shrink-0";
  if (state === "working") {
    return <Loader2 className={`${base} text-[var(--success-fg)] motion-safe:animate-spin`} strokeWidth={2} aria-hidden="true" />;
  }
  if (state === "waiting") {
    return <AlertCircle className={`${base} text-[var(--warning-fg)]`} strokeWidth={2} aria-hidden="true" />;
  }
  if (done) return <Check className={`${base} text-[var(--success-fg)]`} strokeWidth={2} aria-hidden="true" />;
  return <MessageSquare className={`${base} opacity-70`} strokeWidth={1.75} aria-hidden="true" />;
}

export function AgentThreadList({
  id,
  agentName,
  threads,
  activeId,
  threadStates,
  onSelect,
}: {
  id?: string;
  agentName: string;
  threads: WebThread[];
  activeId?: string;
  threadStates?: Record<string, ThreadRunState>;
  onSelect: (threadId: string) => void;
}): JSX.Element {
  return (
    <div
      id={id}
      className="relative ml-5 mt-0.5 flex flex-col border-l border-[var(--border-1)] pl-2.5"
      role="group"
      aria-label={`${agentName} threads`}
    >
      {threads.length === 0 ? (
        <span className="py-1 text-[12px] text-[var(--muted-foreground-2)]">No threads yet</span>
      ) : (
        threads.map((thread) => {
          const isActive = activeId === thread.id;
          const state = threadRunState(thread, threadStates);
          return (
            <button
              key={thread.id}
              type="button"
              aria-current={isActive ? "page" : undefined}
              onClick={() => onSelect(thread.id)}
              className={`relative flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)] ${
                isActive
                  ? "bg-[var(--surface-subtle)] font-medium text-[var(--fg)]"
                  : "text-[var(--muted-foreground-2)] hover:bg-[var(--card-hover)] hover:text-[var(--fg)]"
              }`}
            >
              <span
                className="absolute -left-2.5 top-1/2 h-px w-2 bg-[var(--border-1)]"
                aria-hidden="true"
              />
              <ThreadGlyph state={state} done={thread.metadata?.status === "completed"} />
              <span className="min-w-0 flex-1 truncate">{thread.name || "Untitled thread"}</span>
              <span className={`shrink-0 text-[10px] ${stateText[state]}`}>
                {state !== "idle"
                  ? stateLabel[state]
                  : thread.updatedAt
                    ? formatTimeAgo(thread.updatedAt)
                    : ""}
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}
