import type { JSX } from "react";
import { agentThreads, type WebThread } from "../../agent-threads";
import type { TeamWorkItem } from "../../team-work-items";
import type { RetainedRun } from "../../types";
import type { WorkTaskPatch } from "../../work-mutations";
import { formatTimeAgo, statusLabel } from "../../ui-helpers";
import type { CustomAgentWire } from "../CustomAgentsView";
import { EmployeeRoutines } from "../RoutinesView";
import type { EmployeeStatus } from "../../agent-status";
import { ACTION, MUTED } from "./employee-styles";
import { EmployeeStatusChip } from "./EmployeeStatusChip";
import { EmployeeTaskQueue } from "./EmployeeTaskQueue";

export interface EmployeeWorkSectionProps {
  employee: CustomAgentWire;
  employees?: readonly CustomAgentWire[];
  workspaceId?: string;
  status?: EmployeeStatus;
  /** Hides queue create, reassign and cancel: archived employees and viewers below chat access only read the queue. */
  readOnly?: boolean;
  threads?: readonly WebThread[];
  threadsLoading?: boolean;
  threadsUnavailable?: boolean;
  onOpenThread?: (threadId: string) => void;
  sharedTasks?: readonly TeamWorkItem[];
  sharedTasksLoading?: boolean;
  onCreateSharedTask?: (title: string, patch: WorkTaskPatch) => Promise<unknown> | unknown;
  onUpdateSharedTask?: (id: string, patch: WorkTaskPatch) => unknown;
  onOpenSharedTask?: (task: TeamWorkItem) => void;
  runs?: readonly RetainedRun[];
  onInspectRun?: (runId: string) => void;
  onOpenOutputs?: (employeeId: string) => void;
  onOpenMemory?: (employeeId: string) => void;
}

export function EmployeeWorkSection({
  employee, employees = [], workspaceId, status, readOnly = false, threads, threadsLoading = false, threadsUnavailable = false, onOpenThread,
  sharedTasks = [], sharedTasksLoading = false, onCreateSharedTask, onUpdateSharedTask, onOpenSharedTask, runs = [], onInspectRun, onOpenOutputs, onOpenMemory,
}: EmployeeWorkSectionProps): JSX.Element {
  const actorKey = `agent:${employee.id}`;
  const recentWork = sharedTasks
    .filter((task) => task.assigneeActorId === actorKey || task.ownerId === actorKey || task.assigneeName === employee.config.name)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);
  const employeeRuns = runs
    .filter((run) => run.customAgentId === employee.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);
  const employeeThreads = threads ? agentThreads([...threads], employee.id) : [];
  return <div className="flex flex-col gap-5 text-sm">
    {status ? <div>
      <h3 className="text-xs font-medium">Status</h3>
      <div className="mt-1"><EmployeeStatusChip status={status} /></div>
      <p className={`mt-1 text-xs ${MUTED}`}>{workspaceId ? "Read from this workspace's shared tasks." : "Read from this employee's threads and runs."} It says what is in progress, not whether the employee is available.</p>
    </div> : null}
    {onOpenThread ? <div>
      <h3 className="text-xs font-medium">Recent threads</h3>
      {threadsLoading ? <p className={`mt-1 text-xs ${MUTED}`}>Loading threads…</p>
        : threadsUnavailable ? <p className="mt-1 text-xs text-[var(--warning-fg)]">Thread history is unavailable. Try refreshing the page.</p>
        : employeeThreads.length === 0 ? <p className={`mt-1 text-xs ${MUTED}`}>No threads yet.</p>
        : <ul aria-label={`${employee.config.name} threads`} className="mt-1 flex flex-col">{employeeThreads.map((thread) => <li key={thread.id}>
          <button type="button" onClick={() => onOpenThread(thread.id)} className="flex min-h-9 w-full items-center gap-2 rounded-[var(--radius-button)] text-left text-xs text-[var(--fg)] hover:text-[var(--text-link)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)] touch:min-h-11">
            <span className="truncate">{thread.name}</span>
            <span className="shrink-0 text-[12px] text-[var(--muted-foreground-3)]">{formatTimeAgo(thread.updatedAt)}</span>
          </button>
        </li>)}</ul>}
    </div> : null}
    {workspaceId ? <EmployeeTaskQueue employee={employee} tasks={sharedTasks} loading={sharedTasksLoading} reassignTargets={employees}
      onCreate={readOnly ? undefined : onCreateSharedTask} onUpdate={readOnly ? undefined : onUpdateSharedTask} onOpen={onOpenSharedTask} /> : null}
    <div>
      <h3 className="text-xs font-medium">Recent work</h3>
      {recentWork.length === 0 ? <p className={`mt-1 text-xs ${MUTED}`}>No recent assigned work is visible in this scope.</p>
        : <ul aria-label="Recent work" className="mt-2 flex flex-col gap-2">{recentWork.map((task) => <li key={task.id} className="rounded-button border border-[var(--border-1)] p-3"><p className="break-words text-sm font-medium text-[var(--fg)]">{task.title}</p><p className={`mt-1 text-xs ${MUTED}`}>{task.status} · updated {formatTimeAgo(task.updatedAt)}</p></li>)}</ul>}
    </div>
    <div>
      <h3 className="text-xs font-medium">Runs</h3>
      {employeeRuns.length === 0 ? <p className={`mt-1 text-xs ${MUTED}`}>No runs are visible for this employee in the current scope.</p>
        : <ul aria-label="Employee runs" className="mt-2 flex flex-col gap-2">{employeeRuns.map((run) => <li key={run.runId} className="rounded-button border border-[var(--border-1)] p-3"><p className="break-words text-sm font-medium text-[var(--fg)]">{run.task}</p><p className={`mt-1 text-xs ${MUTED}`}>{statusLabel(run.status)} · updated {formatTimeAgo(run.updatedAt)}</p>{onInspectRun ? <button type="button" className={`mt-2 ${ACTION}`} onClick={() => onInspectRun(run.runId)}>Open evidence bundle</button> : null}</li>)}</ul>}
    </div>
    {!workspaceId ? <EmployeeRoutines key={employee.id} employeeId={employee.id} /> : null}
    <div className="flex flex-col gap-2">
      <p className={`text-xs ${MUTED}`}>Outputs and handoffs are listed in the Outputs page. Memory is scoped: this page never widens personal, employee, or team memory access.</p>
      <div className="flex flex-wrap gap-2">
        {onOpenOutputs ? <button type="button" className={ACTION} onClick={() => onOpenOutputs(employee.id)}>Open outputs</button> : null}
        {onOpenMemory ? <button type="button" className={ACTION} onClick={() => onOpenMemory(employee.id)}>Open employee memory</button> : null}
      </div>
    </div>
  </div>;
}
