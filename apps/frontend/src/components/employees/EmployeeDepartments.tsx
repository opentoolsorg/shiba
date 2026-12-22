import { useState, type JSX, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { EmployeeStatus } from "../../agent-status";
import { departmentLabel, employeeJob, readClosedDepartments, writeClosedDepartments, type DepartmentMember, type EmployeeDepartment } from "../../employee-departments";
import { formatTimeAgo } from "../../ui-helpers";

export interface EmployeeDepartmentsProps<T extends DepartmentMember> {
  groups: readonly EmployeeDepartment<T>[];
  /** A search shows each match, also in a department that is closed. */
  openAll?: boolean;
  children: (employee: T) => ReactNode;
}

/** The departments of an employee list, as `li` children of the caller's list. The browser remembers which ones are closed. */
export function EmployeeDepartments<T extends DepartmentMember>({ groups, openAll = false, children }: EmployeeDepartmentsProps<T>): JSX.Element {
  const [closed, setClosed] = useState(readClosedDepartments);
  const toggle = (department: string) => {
    const next = closed.includes(department) ? closed.filter((item) => item !== department) : [...closed, department];
    setClosed(next);
    writeClosedDepartments(next);
  };
  return <>
    {groups.map(({ department, employees }) => {
      const open = openAll || !closed.includes(department);
      return <li key={department} data-department={department} className="flex min-w-0 flex-col">
        <button type="button" aria-expanded={open} disabled={openAll} onClick={() => toggle(department)}
          className="flex min-h-9 w-full items-center gap-1.5 rounded-(--radius-button) px-2.5 text-left text-[12px] font-medium text-(--muted-foreground-2) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ring) disabled:cursor-default touch:min-h-11">
          <span className="min-w-0 flex-1 truncate">{departmentLabel(department)}</span>
          {open ? null : <span className="tabular-nums">{employees.length}</span>}
          <ChevronDown className={`size-3 shrink-0 motion-safe:transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden="true" />
        </button>
        {open ? <ul aria-label={departmentLabel(department)} className="flex min-w-0 flex-col gap-0.5">{employees.map((employee) => children(employee))}</ul> : null}
      </li>;
    })}
  </>;
}

/** The words of one row: the name, then a status word and the last work, or the job when there is no work. A state that is not known says nothing. */
export function EmployeeRowText({ employee, status, work, showTime = true }: { employee: DepartmentMember; status?: EmployeeStatus; work?: string | null; showTime?: boolean }): JSX.Element {
  const word = status?.kind === "needs-you" ? "Needs you" : status?.kind === "working" ? "Working" : null;
  const lastActiveAt = showTime && status?.kind === "quiet" ? status.lastActiveAt : null;
  const detail = work || (word ? null : employeeJob(employee));
  return <span className="min-w-0 flex-1">
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-(--fg)">{employee.config.name}</span>
      {lastActiveAt ? <span className="shrink-0 text-[12px] text-(--muted-foreground-3)">{formatTimeAgo(lastActiveAt)}</span> : null}
    </span>
    {/* The space keeps the name and the state apart in the name of the row's button or link. */}
    {word || detail ? " " : null}
    {word || detail ? <span className="block truncate text-[12px] text-(--muted-foreground-2)">
      {word ? <span className={word === "Needs you" ? "text-(--warning-fg)" : "text-(--success-fg)"}>{word}</span> : null}
      {word && detail ? " · " : null}
      {detail}
    </span> : null}
  </span>;
}
