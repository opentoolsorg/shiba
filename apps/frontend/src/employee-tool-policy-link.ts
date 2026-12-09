import { pathForView } from "./app-navigation";

const EMPLOYEE_PARAM = "employee";

/** Root-relative link that opens the Tool policy editor with one employee selected. */
export function employeeToolPolicyHref(employeeId: string): string {
  return `${pathForView("employee-tools")}&${EMPLOYEE_PARAM}=${encodeURIComponent(employeeId)}`;
}

/** The employee a Tool policy link asks for, or null. It is only a request: the directory decides whether it opens. */
export function readEmployeeToolPolicyRequest(search: string): string | null {
  const ids = new URLSearchParams(search).getAll(EMPLOYEE_PARAM);
  return ids.length === 1 && ids[0] ? ids[0] : null;
}
