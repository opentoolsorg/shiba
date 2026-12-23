import { CUSTOM_AGENT_DEPARTMENTS, departmentForRoleTemplate, type CustomAgentConfig, type CustomAgentDepartment } from "@shiba/shared";
import type { EmployeeStatus } from "./agent-status";
import { hiredJob } from "./employee-hire";
import { employeeRole, employeeRoleLabel } from "./employee-templates";

/** The part of an employee record that the lists read. */
export interface DepartmentMember {
  id: string;
  slug: string;
  archivedAt?: number;
  config: Pick<CustomAgentConfig, "name" | "title" | "department" | "roleTemplateId"> & { instructions?: string };
}

/** Reading order of the employee list. A department that is new in the shared list goes to the end. */
const FIRST_DEPARTMENTS: readonly CustomAgentDepartment[] = ["sales", "marketing", "support", "operations", "finance", "engineering", "tech", "general"];
export const DEPARTMENTS: readonly CustomAgentDepartment[] = [...new Set([...FIRST_DEPARTMENTS, ...CUSTOM_AGENT_DEPARTMENTS])];

export const departmentLabel = (department: CustomAgentDepartment): string => `${department[0]?.toUpperCase()}${department.slice(1)}`;

/** The saved department, else the default of the role. */
export function departmentOf(employee: Pick<DepartmentMember, "config">): CustomAgentDepartment {
  return employee.config.department ?? departmentForRoleTemplate(employee.config.roleTemplateId);
}

/**
 * The job in a few words: the saved title, else the role. The name of a role in another department
 * ("Support" in Operations) reads as a second department, so the answer from the hire form replaces
 * it when there is one. Null for a custom employee without a title.
 */
export function employeeJob(employee: DepartmentMember): string | null {
  const title = employee.config.title?.trim();
  if (title) return title;
  const role = employeeRole(employee.slug, employee.config.roleTemplateId);
  if (role === "custom") return null;
  const moved = departmentOf(employee) !== departmentForRoleTemplate(role);
  return (moved ? hiredJob(employee.config.instructions) : null) ?? employeeRoleLabel(role);
}

/** Name, job, role and department. The slug still finds an employee for people who know it. */
export function employeeMatches(employee: DepartmentMember, query: string): boolean {
  const wanted = query.trim().toLocaleLowerCase();
  if (!wanted) return true;
  return [
    employee.config.name,
    employee.config.title ?? "",
    employeeRoleLabel(employeeRole(employee.slug, employee.config.roleTemplateId)),
    departmentOf(employee),
    employee.slug,
  ].some((value) => value.toLocaleLowerCase().includes(wanted));
}

const RANK: Partial<Record<EmployeeStatus["kind"], number>> = { "needs-you": 0, working: 1 };
const rank = (status: EmployeeStatus | undefined) => (status && RANK[status.kind]) ?? 2;
const lastActive = (status: EmployeeStatus | undefined) => (status?.kind === "quiet" ? status.lastActiveAt : null) ?? 0;

export interface EmployeeDepartment<T> {
  department: CustomAgentDepartment;
  employees: T[];
}

/**
 * The one order of the employee list. Each active employee is in one department, and an empty
 * department is left out. In a department, "Needs you" is first, then "Working", then pinned
 * people, then the latest work.
 */
export function groupByDepartment<T extends DepartmentMember>(
  employees: readonly T[],
  statusFor?: (employee: T) => EmployeeStatus | undefined,
  pinned: readonly string[] = [],
): EmployeeDepartment<T>[] {
  const rows = employees.filter((employee) => employee.archivedAt === undefined).map((employee) => ({ employee, status: statusFor?.(employee) }));
  rows.sort((a, b) => rank(a.status) - rank(b.status)
    || Number(pinned.includes(b.employee.id)) - Number(pinned.includes(a.employee.id))
    || lastActive(b.status) - lastActive(a.status)
    || a.employee.config.name.localeCompare(b.employee.config.name));
  return DEPARTMENTS
    .map((department) => ({ department, employees: rows.filter((row) => departmentOf(row.employee) === department).map((row) => row.employee) }))
    .filter((group) => group.employees.length > 0);
}

const CLOSED_KEY = "shiba.employees.closed-departments";

/** Departments this browser keeps closed. */
export function readClosedDepartments(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function writeClosedDepartments(departments: readonly string[]): void {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify(departments));
  } catch {
    // The choice still holds until the page closes.
  }
}
