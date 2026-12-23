import type { JSX } from "react";
import { employeeQueueTasks } from "../../employee-tasks";
import type { TeamWorkItem } from "../../team-work-items";
import type { RetainedRun } from "../../types";
import type { WorkTaskPatch } from "../../work-mutations";
import { formatTimeAgo, statusLabel } from "../../ui-helpers";
import type { CustomAgentWire } from "../CustomAgentsView";
import { EmployeeRoutines } from "../RoutinesView";
import { ACTION, MUTED } from "./employee-styles";
import { EmployeeTaskQueue } from "./EmployeeTaskQueue";
import { TeamRoutines } from "./TeamRoutines";

export interface EmployeeWorkSectionProps {
  employee: CustomAgentWire;
  employees?: readonly CustomAgentWire[];
  workspaceId?: string;
  /** Hides queue create, reassign and cancel: archived employees and viewers below chat access only read the queue. */
  readOnly?: boolean;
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
  employee, employees = [], workspaceId, readOnly = false,
  sharedTasks = [], sharedTasksLoading = false, onCreateSharedTask, onUpdateSharedTask, onOpenSharedTask, runs = [], onInspectRun, onOpenOutputs, onOpenMemory,
}: EmployeeWorkSectionProps): JSX.Element {
  const actorKey = `agent:${employee.id}`;
  const queued = new Set(employeeQueueTasks(sharedTasks, employee.id));
  const recentWork = sharedTasks
    .filter((task) => !queued.has(task))
    .filter((task) => task.assigneeActorId === actorKey || task.ownerId === actorKey || task.assigneeName === employee.config.name)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);
  const employeeRuns = runs
    .filter((run) => run.customAgentId === employee.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);
  return <div className="flex flex-col gap-5 text-sm">
    {workspaceId ? <EmployeeTaskQueue employee={employee} tasks={sharedTasks} loading={sharedTasksLoading} reassignTargets={employees}
      onCreate={readOnly ? undefined : onCreateSharedTask} onUpdate={readOnly ? undefined : onUpdateSharedTask} onOpen={onOpenSharedTask} /> : null}
    {workspaceId ? <TeamRoutines key={employee.id} employeeId={employee.id} employeeName={employee.config.name} workspaceId={workspaceId} /> : null}
    {recentWork.length ? <div>
      <h3 className="text-xs font-medium">Recent work</h3>
      <ul aria-label="Recent work" className="mt-1 flex flex-col divide-y divide-(--border-1)">{recentWork.map((task) => <li key={task.id} className="py-2"><p className="wrap-break-word text-[13px] font-medium text-(--fg)">{task.title}</p><p className={`mt-0.5 text-xs ${MUTED}`}>{task.status} · updated {formatTimeAgo(task.updatedAt)}</p></li>)}</ul>
    </div> : null}
    {employeeRuns.length ? <div>
      <h3 className="text-xs font-medium">Runs</h3>
      <ul aria-label="Employee runs" className="mt-1 flex flex-col divide-y divide-(--border-1)">{employeeRuns.map((run) => <li key={run.runId} className="py-2"><p className="wrap-break-word text-[13px] font-medium text-(--fg)">{run.task}</p><p className={`mt-0.5 text-xs ${MUTED}`}>{statusLabel(run.status)} · updated {formatTimeAgo(run.updatedAt)}</p>{onInspectRun ? <button type="button" className={`mt-2 ${ACTION}`} onClick={() => onInspectRun(run.runId)}>Open evidence bundle</button> : null}</li>)}</ul>
    </div> : null}
    {!workspaceId ? <EmployeeRoutines key={employee.id} employeeId={employee.id} /> : null}
    {onOpenOutputs || onOpenMemory ? <div className="flex flex-wrap gap-2">
      {onOpenOutputs ? <button type="button" className={ACTION} onClick={() => onOpenOutputs(employee.id)}>Open outputs</button> : null}
      {onOpenMemory ? <button type="button" className={ACTION} onClick={() => onOpenMemory(employee.id)}>Open employee memory</button> : null}
    </div> : null}
  </div>;
}
