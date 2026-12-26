import type { JSX } from "react";
import { ACTION, MUTED } from "./employee-styles";
import { PersonalEmployeeApps, TeamEmployeeAppLevel, TeamEmployeeApps } from "./EmployeeAppAssignments";
import { EmployeeMcpAssignments } from "./EmployeeMcpAssignments";
import type { EmployeeToolPolicyState } from "./useEmployeeToolPolicy";

export interface EmployeeToolsSectionProps {
  employeeId: string;
  workspaceId?: string;
  policy: EmployeeToolPolicyState;
  /** Team scope: if the viewer may change the app action level. Absent when the viewer may not see it. */
  canManage?: boolean;
  /** Absent in team scope: the grant surface is not reachable there. */
  onOpenToolPolicy?: (employeeId: string) => void;
}

export function EmployeeToolsSection({ employeeId, workspaceId, policy, canManage, onOpenToolPolicy }: EmployeeToolsSectionProps): JSX.Element {
  return <div className="flex flex-col gap-3 text-sm">
    <p className={`text-xs ${MUTED}`}>Hiring or connecting an employee never grants tool access.</p>
    {workspaceId ? <>
      {canManage === undefined ? null : <TeamEmployeeAppLevel employeeId={employeeId} workspaceId={workspaceId} canManage={canManage} />}
      <TeamEmployeeApps employeeId={employeeId} workspaceId={workspaceId} />
    </>
      : policy.status === "loading" ? <p className={`text-xs ${MUTED}`}>Loading what it may do…</p>
      : policy.status === "failed" ? <p className={`text-xs ${MUTED}`}>What it may do is unavailable; no tool access is implied.</p>
      : <>
        {policy.tools.length ? <ul aria-label="Active tools" className="flex flex-col gap-1 font-mono text-xs">{policy.tools.map((tool) => <li key={tool} className="break-all">{tool}</li>)}</ul>
          : policy.granted === 0 ? <p className={`text-xs ${MUTED}`}>No active tool grants are configured.</p> : null}
        <PersonalEmployeeApps employeeId={employeeId} policy={policy.mcp} onOpenToolPolicy={onOpenToolPolicy} />
        <EmployeeMcpAssignments employeeId={employeeId} policy={policy.mcp} onOpenToolPolicy={onOpenToolPolicy} />
      </>}
    {onOpenToolPolicy && !workspaceId ? <div><button type="button" className={ACTION} onClick={() => onOpenToolPolicy(employeeId)}>Change what it may do</button></div>
      : !workspaceId ? <p className={`text-xs ${MUTED}`}>You cannot change what it may do from here.</p> : null}
  </div>;
}
