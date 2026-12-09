import type { CustomAgentConfig, CustomAgentRecord } from "@shiba/shared";
import { getCustomAgentById } from "./custom-agents-store.js";
import type { Env } from "./env.js";
import type { ResolvedOrgAuth } from "./org-request-auth.js";
import { resolveUserId } from "./request-auth.js";
import { isTeamWorkspaceMember, TeamWorkspaceError } from "./team-workspaces-store.js";

const MAX_REPORTING_EDGES = 8;

export async function validateCustomAgentReporting(
  request: Request,
  env: Env,
  auth: ResolvedOrgAuth,
  config: CustomAgentConfig,
  current?: CustomAgentRecord,
): Promise<string | null> {
  const next = config.reportsTo;
  if (!next) return null;
  const previous = current?.config.reportsTo;

  if (next.kind === "user") {
    if (previous?.kind === "user" && previous.userId === next.userId) return null;
    if (auth.orgId.startsWith("team:")) {
      const workspaceId = auth.orgId.slice("team:".length);
      try {
        if (await isTeamWorkspaceMember(env, workspaceId, next.userId)) return null;
      } catch (error) {
        if (!(error instanceof TeamWorkspaceError) || error.status !== 400) throw error;
      }
      return "The reporting manager must be an active member of this workspace.";
    }

    const caller = auth.principal
      ? auth.principal.device
        ? auth.principal.principal
        : null
      : await resolveUserId(request, env);
    return caller && caller !== "default" && caller === next.userId
      ? null
      : "In a personal workspace, you can only assign yourself as the reporting manager.";
  }

  if (previous?.kind === "agent" && previous.agentId === next.agentId) return null;
  if (next.agentId === current?.id) return "An employee cannot report to themselves.";

  const seen = new Set<string>();
  let managerId = next.agentId;
  for (let edge = 0; edge < MAX_REPORTING_EDGES; edge++) {
    if (managerId === current?.id || seen.has(managerId)) {
      return "This reporting line would create or join a cycle.";
    }
    seen.add(managerId);
    const manager = await getCustomAgentById(env, auth.orgId, managerId);
    if (!manager)
      return edge === 0
        ? "Choose an active employee in this workspace as the reporting manager."
        : null;
    const upstream = manager.config.reportsTo;
    if (upstream?.kind !== "agent") return null;
    managerId = upstream.agentId;
  }
  return `Reporting lines cannot exceed ${MAX_REPORTING_EDGES} employee links.`;
}
