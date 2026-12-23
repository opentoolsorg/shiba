import { taskBelongsToEmployee } from "./employee-tasks";
import type { TeamWorkItem } from "./team-work-items";
import type { RetainedRun } from "./types";

/** The last finished work of an employee that a person can open. */
export type EmployeeResult =
  | { kind: "run"; run: RetainedRun; at: number }
  | { kind: "task"; task: TeamWorkItem; at: number };

/**
 * Only finished work with something in it counts: a run with a summary, a file or a pull request, or
 * a shared task whose result the server says is there. A task that a person only marked as done has none.
 */
export function latestEmployeeResult(employeeId: string, runs: readonly RetainedRun[], tasks: readonly TeamWorkItem[]): EmployeeResult | null {
  const results: EmployeeResult[] = [
    ...runs
      .filter((run) => run.customAgentId === employeeId && run.status === "completed" && Boolean(run.summary?.trim() || run.pullUrl || run.deliverables?.length))
      .map((run) => ({ kind: "run" as const, run, at: run.updatedAt })),
    ...tasks
      .filter((task) => taskBelongsToEmployee(task, employeeId) && task.resultAvailable === true)
      .map((task) => ({ kind: "task" as const, task, at: task.updatedAt })),
  ];
  return results.reduce<EmployeeResult | null>((newest, result) => (newest && newest.at >= result.at ? newest : result), null);
}
