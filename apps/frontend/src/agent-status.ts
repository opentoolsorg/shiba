import { agentThreads, type WebThread } from "./agent-threads";
import { teamWorkWaitsForAsk, type TeamWorkItem } from "./team-work-items";
import { taskBelongsToEmployee } from "./employee-tasks";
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

/** One place status is read from. `hidden` means this scope has no such source for an employee, so it can neither count nor fail. */
export type StatusSource<T> =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "hidden" }
  | { state: "ready"; items: readonly T[] };

export interface EmployeeStatusSources {
  threads: StatusSource<WebThread>;
  /** Live state of the thread on screen; every other thread falls back to its stored metadata. */
  threadStates?: Record<string, ThreadRunState>;
  tasks: StatusSource<TeamWorkItem>;
}

export type EmployeeStatus =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "archived" }
  | { kind: "needs-you"; count: number }
  | { kind: "working"; count: number }
  | { kind: "quiet"; lastActiveAt: number | null };

/** A saved task that only names the employee is not its work: nobody asked it yet, so it is never "working". */
const workOf = (task: TeamWorkItem, employeeId: string) => taskBelongsToEmployee(task, employeeId) && !teamWorkWaitsForAsk(task);

const WORKING_TASKS = new Set<TeamWorkItem["status"]>(["running", "in-progress"]);

/**
 * What an employee is doing, from sources the dashboard already holds. It never reports
 * availability: no work is "quiet", and an unreadable source is "unavailable", never quiet.
 */
export function employeeStatus(
  employee: { id: string; archivedAt?: number },
  sources: EmployeeStatusSources,
): EmployeeStatus {
  if (employee.archivedAt !== undefined) return { kind: "archived" };
  const states = [sources.threads, sources.tasks].map((source) => source.state);
  if (states.includes("unavailable")) return { kind: "unavailable" };
  if (states.includes("loading")) return { kind: "loading" };
  const threads = sources.threads.state === "ready" ? agentThreads([...sources.threads.items], employee.id) : [];
  const tasks = sources.tasks.state === "ready" ? sources.tasks.items.filter((task) => workOf(task, employee.id)) : [];
  const threadSummary = summarizeAgentStatus(threads, sources.threadStates);
  const needsYou = threadSummary.needsYou + tasks.filter((task) => task.status === "needs-approval").length;
  const working = threadSummary.working
    + tasks.filter((task) => WORKING_TASKS.has(task.status)).length;
  if (needsYou) return { kind: "needs-you", count: needsYou };
  if (working) return { kind: "working", count: working };
  const stamps = [...threads.map((thread) => thread.updatedAt), ...tasks.map((task) => task.updatedAt)];
  return { kind: "quiet", lastActiveAt: stamps.length ? Math.max(...stamps) : null };
}

/** Title of the newest thing an employee did, from the same sources as its status. Null when there is none. */
export function latestEmployeeWork(
  employeeId: string,
  threads: readonly WebThread[],
  tasks: readonly TeamWorkItem[],
): string | null {
  const work = [
    ...agentThreads([...threads], employeeId).map((thread) => ({ title: thread.name, updatedAt: thread.updatedAt })),
    ...tasks.filter((task) => workOf(task, employeeId)),
  ];
  return work.reduce<(typeof work)[number] | null>((newest, item) => (newest && newest.updatedAt >= item.updatedAt ? newest : item), null)?.title ?? null;
}
