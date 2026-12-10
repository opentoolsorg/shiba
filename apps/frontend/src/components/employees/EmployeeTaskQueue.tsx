import { useEffect, useState, type FormEvent, type JSX } from "react";
import type { TeamWorkItem } from "../../team-work-items";
import type { WorkTaskPatch } from "../../work-mutations";
import type { CustomAgentWire } from "../CustomAgentsView";
import { FIELD, MUTED, PRIMARY } from "./employee-styles";

const ACTIVE_QUEUE_STATUSES = new Set<TeamWorkItem["status"]>(["backlog", "todo", "queued", "in-progress", "running", "in-review", "needs-approval", "unknown"]);

function actorMatchesEmployee(task: TeamWorkItem, employeeId: string): boolean {
  const actorId = task.assigneeActorId ?? task.ownerId;
  const normalized = actorId?.startsWith("agent:") ? actorId.slice("agent:".length) : actorId;
  return task.assigneeKind === "agent" && normalized === employeeId;
}

export function employeeQueueTasks(tasks: readonly TeamWorkItem[], employeeId: string): TeamWorkItem[] {
  return tasks
    .filter((task) => actorMatchesEmployee(task, employeeId) && ACTIVE_QUEUE_STATUSES.has(task.status))
    .sort((a, b) => (a.createdAt ?? a.updatedAt) - (b.createdAt ?? b.updatedAt) || a.id.localeCompare(b.id));
}

const canCancelBoardTask = (task: TeamWorkItem): boolean => task.id.startsWith("task_") && ACTIVE_QUEUE_STATUSES.has(task.status);

export interface EmployeeTaskQueueProps {
  employee: CustomAgentWire;
  tasks: readonly TeamWorkItem[];
  loading?: boolean;
  /** Active employees of this workspace that queued work may move to. */
  reassignTargets: readonly CustomAgentWire[];
  onCreate?: (title: string, patch: WorkTaskPatch) => Promise<unknown> | unknown;
  onUpdate?: (id: string, patch: WorkTaskPatch) => Promise<unknown> | unknown;
  onOpen?: (task: TeamWorkItem) => void;
}

/** Oldest active team work for one employee. Queuing and moving work never starts a run: each run still needs its own approval. */
export function EmployeeTaskQueue({ employee, tasks, loading = false, reassignTargets, onCreate, onUpdate, onOpen }: EmployeeTaskQueueProps): JSX.Element {
  const [title, setTitle] = useState("");
  useEffect(() => setTitle(""), [employee.id]);
  const queue = employeeQueueTasks(tasks, employee.id);
  const targets = reassignTargets.filter((agent) => !agent.archivedAt);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = title.trim();
    if (!onCreate || !value) return;
    const created = await onCreate(value, { ownerId: `agent:${employee.id}`, status: "todo" });
    if (created) setTitle("");
  };
  return <section aria-label={`${employee.config.name} task queue`} className="rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--panel)] p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-xs font-medium text-[var(--fg)]">Task queue</h3>
        <p className={`mt-0.5 text-[12px] ${MUTED}`}>Oldest active work first. Approval-gated handoffs stay linked to their room.</p>
      </div>
      <span className="border border-[var(--line)] px-1.5 font-mono text-[12px] text-[var(--ink-2)]">{queue.length} active</span>
    </div>
    {onCreate ? <form onSubmit={(event) => void submit(event)} className="mt-3 flex gap-2">
      <label className="sr-only" htmlFor="employee-queue-task">Queue work for {employee.config.name}</label>
      <input id="employee-queue-task" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Queue work for this employee" className={`${FIELD} min-w-0 flex-1`} maxLength={200} />
      <button type="submit" disabled={!title.trim()} className={PRIMARY}>Queue</button>
    </form> : null}
    {loading ? <p className={`mt-3 text-xs ${MUTED}`}>Loading queue…</p> : queue.length === 0 ? <p className={`mt-3 text-xs ${MUTED}`}>No active work is assigned to this employee.</p> : <ol className="mt-3 flex flex-col gap-2">
      {queue.map((task, index) => <li key={task.id} className="flex flex-wrap items-center gap-2 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--card)] p-2 text-xs">
        <span className="w-6 text-center font-mono text-[12px] text-[var(--muted-foreground-3)]">{index + 1}</span>
        <button type="button" onClick={() => onOpen?.(task)} className="min-h-11 min-w-0 flex-1 truncate text-left font-medium text-[var(--fg)] hover:text-[var(--text-link)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">{task.title}</button>
        <span className={`capitalize ${MUTED}`}>{task.status.replaceAll("-", " ")}</span>
        <span className="text-[var(--muted-foreground-3)]">{task.roomTitle || "Board"}</span>
        {onUpdate && canCancelBoardTask(task) ? <>
          <label className="sr-only" htmlFor={`reassign-${task.id}`}>Reassign {task.title}</label>
          <select id={`reassign-${task.id}`} value={targets.some((agent) => agent.id === employee.id) ? employee.id : ""} disabled={!targets.some((agent) => agent.id !== employee.id)} onChange={(event) => void onUpdate(task.id, { ownerId: `agent:${event.target.value}` })} className="min-h-11 rounded-[var(--radius-button)] border border-[var(--border-1)] bg-[var(--panel)] px-2 text-[12px] text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
            {!targets.some((agent) => agent.id === employee.id) ? <option value="" disabled>Choose employee</option> : null}
            {targets.map((agent) => <option key={agent.id} value={agent.id}>{agent.config.name}</option>)}
          </select>
          <button type="button" onClick={() => void onUpdate(task.id, { status: "cancelled" })} className="min-h-11 rounded-[var(--radius-button)] border border-[color-mix(in_oklch,var(--destructive)_40%,transparent)] px-2 text-[12px] text-[var(--destructive)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Cancel</button>
        </> : null}
      </li>)}
    </ol>}
  </section>;
}
