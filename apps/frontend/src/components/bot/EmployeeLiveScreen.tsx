import type { JSX } from "react";
import { EmployeeBrowserPanel } from "../BrowserPanel";
import { RunComputerPanel } from "../RunComputerPanel";
import type { BotRunRow } from "./BotComputerTab";

/** What this employee has on screen now: its own browser, and the desktop of a running task. */
export function EmployeeLiveScreen({ employee, workspaceId, canControlBrowser, run }: {
  employee: { id: string; name: string };
  workspaceId?: string;
  /** In a team, only a person with manage access may see the browser. */
  canControlBrowser: boolean;
  run?: Pick<BotRunRow, "runId" | "sessionId" | "status" | "computerDisplay">;
}): JSX.Element {
  return (
    <section aria-labelledby="bot-computer-live" className="flex flex-col gap-2">
      <h3 id="bot-computer-live" className="text-xs font-medium text-(--muted-foreground-2)">Live screen</h3>
      <p className="text-[12px] leading-relaxed text-(--muted-foreground-2)">
        {canControlBrowser
          ? `The browser and desktop show here while ${employee.name} uses them. Take control to sign in or to help, then hand back.`
          : `The desktop shows here while ${employee.name} uses it. Only people who manage this employee can see its browser.`}
      </p>
      {canControlBrowser ? <EmployeeBrowserPanel employeeId={employee.id} name={employee.name} workspaceId={workspaceId} /> : null}
      {run ? <RunComputerPanel runId={run.runId} sessionId={run.sessionId} status={run.status} display={run.computerDisplay} /> : null}
    </section>
  );
}
