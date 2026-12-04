import type { WebThread } from "./agent-threads";
import { threadRunState, type ThreadRunState } from "./components/AgentThreadList";

export type AgentStatusTone = "needs-you" | "working";

export interface AgentStatusSummary {
  /** Threads waiting on the user (pending approval or ask). */
  needsYou: number;
  /** Threads currently running. */
  working: number;
  /** Most urgent non-zero signal, or null when the agent is quiet. */
  headline: { tone: AgentStatusTone; label: string } | null;
}

/**
 * Per-agent status for the Agents panel. "Needs you" and "working" come from the thread run
 * state. Shiba keeps no seen/unread marker for finished threads, so there is deliberately no
 * "ready" count: showing every completed thread as ready would be invented data.
 */
export function summarizeAgentStatus(
  threads: WebThread[],
  threadStates?: Record<string, ThreadRunState>,
): AgentStatusSummary {
  const states = threads.map((thread) => threadRunState(thread, threadStates));
  const needsYou = states.filter((state) => state === "waiting").length;
  const working = states.filter((state) => state === "working").length;
  const headline = needsYou
    ? { tone: "needs-you" as const, label: `${needsYou} needs you` }
    : working
      ? { tone: "working" as const, label: `${working} working` }
      : null;
  return { needsYou, working, headline };
}
