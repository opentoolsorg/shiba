import type { JSX } from "react";
import type { EmployeeAccessLevel } from "@shiba/shared";
import { EmployeeAccessSettings } from "../EmployeeAccessSettings";
import { ACTION, MUTED } from "./employee-styles";
import { toolAuthorityLine, type EmployeeToolPolicyState } from "./useEmployeeToolPolicy";

export interface EmployeeAccessSectionProps {
  employeeId: string;
  actorId?: string;
  workspaceId?: string;
  policy: EmployeeToolPolicyState;
  onOpenToolPolicy?: (employeeId: string) => void;
  onAccessChange: (level: EmployeeAccessLevel) => void;
}

export function EmployeeAccessSection({ employeeId, actorId, workspaceId, policy, onOpenToolPolicy, onAccessChange }: EmployeeAccessSectionProps): JSX.Element {
  return <div className="flex flex-col gap-3 text-sm">
    <dl className="grid gap-3 text-xs sm:grid-cols-2">
      <div><dt className={MUTED}>Acts as</dt><dd className="break-all">{actorId ?? "the invoking member"}</dd></div>
      <div><dt className={MUTED}>Tool authority</dt><dd>{toolAuthorityLine(workspaceId, policy)}</dd></div>
    </dl>
    {onOpenToolPolicy && !workspaceId ? <div><button type="button" className={ACTION} onClick={() => onOpenToolPolicy(employeeId)}>Manage access</button></div> : null}
    {workspaceId ? <EmployeeAccessSettings key={employeeId} workspaceId={workspaceId} employeeId={employeeId} onAccessChange={onAccessChange} /> : null}
  </div>;
}
