import type { TeamWorkItem } from "./team-work-items";

const ACTIVE_QUEUE_STATUSES = new Set<TeamWorkItem["status"]>(["proposed", "backlog", "todo", "queued", "in-progress", "running", "in-review", "needs-approval", "unknown"]);

export function taskBelongsToEmployee(task: TeamWorkItem, employeeId: string): boolean {
  const actorId = task.assigneeActorId ?? task.ownerId;
  const normalized = actorId?.startsWith("agent:") ? actorId.slice("agent:".length) : actorId;
  return task.assigneeKind === "agent" && normalized === employeeId;
}

export function employeeQueueTasks(tasks: readonly TeamWorkItem[], employeeId: string): TeamWorkItem[] {
  return tasks
    .filter((task) => taskBelongsToEmployee(task, employeeId) && ACTIVE_QUEUE_STATUSES.has(task.status))
    .sort((a, b) => (a.createdAt ?? a.updatedAt) - (b.createdAt ?? b.updatedAt) || a.id.localeCompare(b.id));
}

export const canCancelBoardTask = (task: TeamWorkItem): boolean => task.id.startsWith("task_") && ACTIVE_QUEUE_STATUSES.has(task.status);
