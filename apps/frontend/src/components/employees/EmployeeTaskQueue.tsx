import { useEffect, useState, type FormEvent, type JSX } from "react";
import { canCancelBoardTask, employeeQueueTasks } from "../../employee-tasks";
import type { TeamWorkItem } from "../../team-work-items";
import type { WorkTaskPatch } from "../../work-mutations";
import type { CustomAgentWire } from "../CustomAgentsView";
import { ACTION, FIELD, MUTED } from "./employee-styles";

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

/** Open team tasks of one employee, oldest first. Adding or moving a task never starts the employee: a person asks in the chat, and each run still needs its own approval. */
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
  return <section aria-label={`Tasks assigned to ${employee.config.name}`} className="rounded-(--radius-button) border border-(--border-1) bg-(--panel) p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-xs font-medium text-(--fg)">Assigned tasks</h3>
        <p className={`mt-0.5 text-[12px] ${MUTED}`}>{employee.config.name} does not start a saved task by itself. Open the task to ask.</p>
      </div>
      {queue.length ? <span className={`text-[12px] tabular-nums ${MUTED}`}>{queue.length} open</span> : null}
    </div>
    {onCreate ? <form onSubmit={(event) => void submit(event)} className="mt-3 flex gap-2">
      <label className="sr-only" htmlFor="employee-queue-task">Add a task for {employee.config.name}</label>
      <input id="employee-queue-task" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={`Add a task for ${employee.config.name}`} className={`${FIELD} min-w-0 flex-1`} maxLength={200} />
      <button type="submit" disabled={!title.trim()} className={ACTION}>Add task</button>
    </form> : null}
    {loading ? <p className={`mt-3 text-xs ${MUTED}`}>Loading tasks…</p> : queue.length === 0 ? <p className={`mt-3 text-xs ${MUTED}`}>No open tasks.</p> : <ol className="mt-3 flex flex-col gap-2">
      {queue.map((task, index) => <li key={task.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-center gap-x-2 rounded-(--radius-button) border border-(--border-1) bg-(--card) p-2 text-xs">
        <span className="text-center font-mono text-[12px] text-(--muted-foreground-3)">{index + 1}</span>
        <button type="button" onClick={() => onOpen?.(task)} className="flex min-h-11 min-w-0 items-center text-left font-medium text-(--fg) hover:text-(--text-link) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)"><span className="line-clamp-2 wrap-anywhere">{task.title}</span></button>
        <div className="col-start-2 flex flex-wrap items-center gap-2">
        <span className={`capitalize ${MUTED}`}>{task.status.replaceAll("-", " ")}</span>
        <span className="text-(--muted-foreground-3)">{task.roomTitle || "Board"}</span>
        {onUpdate && canCancelBoardTask(task) ? <>
          <label className="sr-only" htmlFor={`reassign-${task.id}`}>Reassign {task.title}</label>
          <select id={`reassign-${task.id}`} value={targets.some((agent) => agent.id === employee.id) ? employee.id : ""} disabled={!targets.some((agent) => agent.id !== employee.id)} onChange={(event) => void onUpdate(task.id, { ownerId: `agent:${event.target.value}` })} className="min-h-11 rounded-(--radius-button) border border-(--border-1) bg-(--panel) px-2 text-[12px] text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">
            {!targets.some((agent) => agent.id === employee.id) ? <option value="" disabled>Choose employee</option> : null}
            {targets.map((agent) => <option key={agent.id} value={agent.id}>{agent.config.name}</option>)}
          </select>
          <button type="button" onClick={() => void onUpdate(task.id, { status: "cancelled" })} className="min-h-11 rounded-(--radius-button) border border-[color-mix(in_oklch,var(--destructive)_40%,transparent)] px-2 text-[12px] text-(--destructive) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring)">Cancel</button>
        </> : null}
        </div>
      </li>)}
    </ol>}
  </section>;
}
