import type { JSX } from "react";
import type { EmployeeAccessLevel } from "@shiba/shared";
import { EmployeeAccessSettings } from "../EmployeeAccessSettings";
import { ACTION, MUTED } from "./employee-styles";
import { toolAuthorityLine, type EmployeeToolPolicyState } from "./useEmployeeToolPolicy";

export interface EmployeeAccessSectionProps {
  employeeId: string;
  workspaceId?: string;
  policy: EmployeeToolPolicyState;
  onOpenToolPolicy?: (employeeId: string) => void;
  onAccessChange: (level: EmployeeAccessLevel) => void;
}

export function EmployeeAccessSection({ employeeId, workspaceId, policy, onOpenToolPolicy, onAccessChange }: EmployeeAccessSectionProps): JSX.Element {
  return <div className="flex flex-col gap-3 text-sm">
    <dl className="grid gap-3 text-xs sm:grid-cols-2">
      <div><dt className={MUTED}>Acts as</dt><dd>The invoking member</dd></div>
      {/* A team has no tool list of its own here, and most people have no personal workspace. */}
      {workspaceId ? null : <div><dt className={MUTED}>Tool authority</dt><dd>{toolAuthorityLine(policy)}</dd></div>}
    </dl>
    {onOpenToolPolicy && !workspaceId ? <div><button type="button" className={ACTION} onClick={() => onOpenToolPolicy(employeeId)}>Manage access</button></div> : null}
    {workspaceId ? <EmployeeAccessSettings key={employeeId} workspaceId={workspaceId} employeeId={employeeId} onAccessChange={onAccessChange} /> : null}
  </div>;
}
