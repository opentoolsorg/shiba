import type { CustomAgentWire } from "./components/CustomAgentsView";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

/** Archives or restores an employee and returns the saved record. */
export async function changeEmployeeLifecycle(employeeId: string, action: "archive" | "restore", workspaceId?: string): Promise<CustomAgentWire> {
  const response = await fetch(`/api/custom-agents/${encodeURIComponent(employeeId)}/${action}`, {
    method: "POST", headers: { "content-type": "application/json", ...teamWorkspaceHeaders(workspaceId) }, body: JSON.stringify({}),
  });
  const body = await response.json().catch(() => ({})) as { error?: string; agent?: CustomAgentWire };
  if (!response.ok || !body.agent) throw new Error(body.error ?? `Could not ${action} employee (${response.status}).`);
  return body.agent;
}

export async function deleteEmployee(employeeId: string, workspaceId?: string): Promise<void> {
  const response = await fetch(`/api/custom-agents/${encodeURIComponent(employeeId)}`, { method: "DELETE", headers: teamWorkspaceHeaders(workspaceId) });
  if (response.ok) return;
  const body = await response.json().catch(() => ({})) as { error?: string };
  throw new Error(body.error ?? `Delete failed (${response.status}).`);
}

/** The one question before a delete. */
export const deleteEmployeeQuestion = (name: string) => ({
  title: `Delete ${name}?`,
  description: "This permanently removes the employee. Archive it instead if you might need it again.",
  confirmLabel: "Delete employee",
});
