import { useCallback, useMemo } from "react";
import type { WebThread } from "./agent-threads";
import { employeeStatus, type EmployeeStatus, type EmployeeStatusSources } from "./agent-status";
import type { ThreadRunState } from "./components/AgentThreadList";
import type { TeamWorkItem } from "./team-work-items";
import type { RetainedRun } from "./types";

export interface EmployeeStatusInputs {
  /** A team workspace reads shared tasks; the personal workspace reads its own threads and runs. Neither reads the other's. */
  teamScope: boolean;
  threads: readonly WebThread[];
  threadsLoaded: boolean;
  threadsAvailable: boolean;
  threadStates?: Record<string, ThreadRunState>;
  tasks: readonly TeamWorkItem[];
  tasksLoading: boolean;
  tasksFailed: boolean;
  runs: readonly RetainedRun[];
}

/** The one owner of employee status. Cards and the employee page read this reader; neither fetches or recomputes it. */
export function useEmployeeStatusReader(inputs: EmployeeStatusInputs): (employee: { id: string; archivedAt?: number }) => EmployeeStatus {
  const { teamScope, threads, threadsLoaded, threadsAvailable, threadStates, tasks, tasksLoading, tasksFailed, runs } = inputs;
  const sources = useMemo<EmployeeStatusSources>(() => ({
    threads: teamScope ? { state: "hidden" }
      : !threadsLoaded ? { state: "loading" }
      : !threadsAvailable ? { state: "unavailable" }
      : { state: "ready", items: threads },
    threadStates,
    tasks: !teamScope ? { state: "hidden" }
      : tasksFailed ? { state: "unavailable" }
      : tasksLoading ? { state: "loading" }
      : { state: "ready", items: tasks },
    runs: teamScope ? { state: "hidden" } : { state: "ready", items: runs },
  }), [teamScope, threads, threadsLoaded, threadsAvailable, threadStates, tasks, tasksLoading, tasksFailed, runs]);
  return useCallback((employee) => employeeStatus(employee, sources), [sources]);
}
