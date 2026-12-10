import { pathForView } from "./app-navigation";

const EMPLOYEE_PARAM = "employee";

/** Root-relative link that opens the Tool policy editor with one employee selected. */
export function employeeToolPolicyHref(employeeId: string): string {
  return `${pathForView("employee-tools")}&${EMPLOYEE_PARAM}=${encodeURIComponent(employeeId)}`;
}

export type EmployeeToolPolicyRequest = { kind: "none" } | { kind: "invalid" } | { kind: "employee"; id: string };

/** What a Tool policy link asks for. It is only a request: the directory decides whether it opens. A repeated or empty `employee` is invalid, never a request for someone else. */
export function readEmployeeToolPolicyRequest(search: string): EmployeeToolPolicyRequest {
  const ids = new URLSearchParams(search).getAll(EMPLOYEE_PARAM);
  if (ids.length === 0) return { kind: "none" };
  return ids.length === 1 && ids[0] ? { kind: "employee", id: ids[0] } : { kind: "invalid" };
}

/** The current address with `employee` set to the selected employee, leaving every other part as it is. */
export function withToolPolicyEmployee(location: { pathname: string; search: string; hash: string }, employeeId: string): string {
  const params = new URLSearchParams(location.search);
  params.set(EMPLOYEE_PARAM, employeeId);
  return `${location.pathname}?${params.toString()}${location.hash}`;
}

/** A primary click with no modifier: the only click an in-app handler may take over from the link's own address. */
export function isPlainClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
