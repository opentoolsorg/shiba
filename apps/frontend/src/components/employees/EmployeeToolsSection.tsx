import type { JSX } from "react";
import { ACTION, MUTED } from "./employee-styles";
import { PersonalEmployeeApps, TeamEmployeeApps } from "./EmployeeAppAssignments";
import { EmployeeMcpAssignments } from "./EmployeeMcpAssignments";
import type { EmployeeToolPolicyState } from "./useEmployeeToolPolicy";

export interface EmployeeToolsSectionProps {
  employeeId: string;
  workspaceId?: string;
  policy: EmployeeToolPolicyState;
  /** Absent in team scope: the grant surface is not reachable there. */
  onOpenToolPolicy?: (employeeId: string) => void;
}

export function EmployeeToolsSection({ employeeId, workspaceId, policy, onOpenToolPolicy }: EmployeeToolsSectionProps): JSX.Element {
  return <div className="flex flex-col gap-3 text-sm">
    <p className={`text-xs ${MUTED}`}>Hiring or connecting an employee never grants tool access.</p>
    {workspaceId ? <>
      <p className={`text-xs ${MUTED}`}>Tool grants are managed in a personal workspace.</p>
      <TeamEmployeeApps employeeId={employeeId} workspaceId={workspaceId} />
    </>
      : policy.status === "loading" ? <p className={`text-xs ${MUTED}`}>Loading tool policy…</p>
      : policy.status === "failed" ? <p className={`text-xs ${MUTED}`}>Tool policy is unavailable; no tool access is implied.</p>
      : <>
        {policy.tools.length ? <ul aria-label="Active tools" className="flex flex-col gap-1 font-mono text-xs">{policy.tools.map((tool) => <li key={tool} className="break-all">{tool}</li>)}</ul>
          : policy.granted === 0 ? <p className={`text-xs ${MUTED}`}>No active tool grants are configured.</p> : null}
        <PersonalEmployeeApps employeeId={employeeId} policy={policy.mcp} onOpenToolPolicy={onOpenToolPolicy} />
        <EmployeeMcpAssignments employeeId={employeeId} policy={policy.mcp} onOpenToolPolicy={onOpenToolPolicy} />
      </>}
    {onOpenToolPolicy && !workspaceId ? <div><button type="button" className={ACTION} onClick={() => onOpenToolPolicy(employeeId)}>Manage in Tool policy</button></div>
      : !workspaceId ? <p className={`text-xs ${MUTED}`}>Tool grants are managed in a personal workspace.</p> : null}
  </div>;
}
