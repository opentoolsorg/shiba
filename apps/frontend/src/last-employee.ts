/** The employee that this person opened last in a workspace, so Employees opens there again. */
const storageKey = (actorId: string, workspaceId: string) => `shiba:last-employee:${encodeURIComponent(actorId)}:${workspaceId}`;

export function readLastEmployee(actorId: string, workspaceId: string): string | null {
  try {
    return localStorage.getItem(storageKey(actorId, workspaceId));
  } catch {
    return null;
  }
}

export function rememberLastEmployee(actorId: string, workspaceId: string, employeeId: string): void {
  try {
    localStorage.setItem(storageKey(actorId, workspaceId), employeeId);
  } catch {
    // Storage is optional: Employees then opens the first employee.
  }
}
