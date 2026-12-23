import { useCallback, useEffect, useState } from "react";
import type { TeamWorkItem } from "./team-work-items";

export interface TaskConversationContext {
  workspaceId: string;
  employeeId: string;
  taskId: string;
  title: string;
  brief: string;
}

const MAX_BRIEF = 4000;

const section = (label: string, lines: readonly string[] | undefined) =>
  lines && lines.length ? [`${label}:`, ...lines.map((line) => `- ${line}`)] : [];

/** The task as plain text a person can discuss with the employee. Reading it starts nothing. */
export function taskBrief(task: TeamWorkItem): string {
  const parts = [
    `Task: ${task.title}`,
    ...(task.objective ? ["", task.objective] : []),
    ...section("\nDone when", task.doneWhen),
    ...section("\nContext", task.context),
    ...section("\nWaiting on", task.waitingOn),
  ];
  return parts.join("\n").trim().slice(0, MAX_BRIEF);
}

/** The task as a message to its AI employee, for the person to read and send. */
export function taskRequest(task: TeamWorkItem): string {
  const parts = [
    `Please do this task: ${task.title}`,
    ...(task.objective ? ["", task.objective] : []),
    ...section("\nDone when", task.doneWhen),
  ];
  return parts.join("\n").trim().slice(0, MAX_BRIEF);
}

export function taskConversationContext(task: TeamWorkItem, employeeId: string): TaskConversationContext {
  return { workspaceId: task.workspaceId, employeeId, taskId: task.id, title: task.title, brief: taskBrief(task) };
}

/** One pending brief per employee page; it is held in memory only and never sent anywhere. */
export function contextForEmployee(
  context: TaskConversationContext | null,
  workspaceId: string,
  employeeId: string,
): TaskConversationContext | null {
  return context && context.workspaceId === workspaceId && context.employeeId === employeeId ? context : null;
}

/** The brief lives only while an employee page opened from a task is on screen: closing it, going back, or leaving the Employees view drops it. */
export function taskConversationStillShown(view: string, employeeTargetKind: string): boolean {
  return view === "custom-agents" && employeeTargetKind !== "none";
}

export function useTaskConversation(view: string, employeeTargetKind: string) {
  const [context, setContext] = useState<TaskConversationContext | null>(null);
  const shown = taskConversationStillShown(view, employeeTargetKind);
  useEffect(() => {
    if (!shown) setContext(null);
  }, [shown]);
  const dismiss = useCallback(() => setContext(null), []);
  return { context, open: setContext, dismiss };
}
