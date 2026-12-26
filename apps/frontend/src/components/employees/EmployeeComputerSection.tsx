import type { JSX } from "react";
import type { EmployeeAccessLevel } from "@shiba/shared";
import type { RetainedRun } from "../../types";
import { EmployeeFiles } from "../bot/EmployeeFiles";
import { EmployeeLiveScreen } from "../bot/EmployeeLiveScreen";
import type { CustomAgentWire } from "../CustomAgentsView";
import { ACTION, MUTED } from "./employee-styles";

/** The Computer tab: the screen of the employee now, the files that it keeps, and the way to every other computer. */
export function EmployeeComputerSection({ employee, workspaceId, level, runs, runsSessionId, onOpenComputers }: {
  employee: CustomAgentWire;
  workspaceId?: string;
  /** The viewer's level; null while it loads. Personal scope has none and may manage. */
  level: EmployeeAccessLevel | null;
  runs: readonly RetainedRun[];
  /** The conversation that owns `runs`; the screen route needs it. */
  runsSessionId?: string;
  onOpenComputers?: () => void;
}): JSX.Element {
  const { id, config: { name } } = employee;
  // A team task runs in a shared room, and its computer shows there.
  const mine = workspaceId ? [] : runs.filter((run) => run.customAgentId === id);
  const live = mine.find((run) => run.computer && run.status === "running");
  return <div className="flex flex-col gap-5 text-sm">
    {workspaceId && level === null ? <p role="status" className={`text-xs ${MUTED}`}>Loading the computer…</p>
      : <EmployeeLiveScreen employee={{ id, name }} workspaceId={workspaceId} canControlBrowser={!workspaceId || level === "manage"}
        run={live ? { ...live, sessionId: runsSessionId } : undefined} />}
    {workspaceId ? <p className={`text-xs leading-relaxed ${MUTED}`}>A task in a shared room can use a cloud computer. Its screen shows in that room.</p>
      : <EmployeeFiles employeeId={id} name={name}
        finishedRuns={mine.filter((run) => run.status !== "pending" && run.status !== "running").map((run) => run.runId).join()} />}
    {onOpenComputers ? <div><button type="button" className={ACTION} onClick={onOpenComputers}>See all computers</button></div> : null}
  </div>;
}
