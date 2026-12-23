import type { CustomAgentWire } from "./components/CustomAgentsView";
import { employeeRole, starterTasks } from "./employee-roles";
import type { EmployeeTemplate } from "./employee-templates";
import { teamWorkspaceHeaders } from "./team-workspaces-client";

export const ONBOARDING_DISMISSED_KEY = "shiba.employee-onboarding.dismissed";

export function employeeExamples(agent?: CustomAgentWire): readonly string[] {
  return starterTasks(employeeRole(agent?.slug, agent?.config.roleTemplateId));
}

export async function createEmployeeAgent(template: EmployeeTemplate, workspaceId?: string): Promise<CustomAgentWire> {
  const response = await fetch("/api/custom-agents", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", ...teamWorkspaceHeaders(workspaceId) }, body: JSON.stringify({ slug: template.slug, config: { ...template.config, approvalPolicy: "standard" } }) });
  const body = await response.json().catch(() => ({})) as { agent?: CustomAgentWire; error?: string };
  if (!response.ok || !body.agent) throw new Error(body.error ?? `Could not create agent (${response.status}).`);
  return body.agent;
}
