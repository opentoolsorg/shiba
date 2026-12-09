import type { CustomAgentConfig, CustomAgentRecord, CustomAgentReportsTo } from "@shiba/shared";
import { COLLAB_TENANT_ID } from "./collaboration-store.js";
import { type CustomAgentWriteGuard, getCustomAgentById } from "./custom-agents-store.js";
import type { Env } from "./env.js";
import type { ResolvedOrgAuth } from "./org-request-auth.js";
import { resolveUserId } from "./request-auth.js";
import { getTeamWorkspaceMembership, TeamWorkspaceError } from "./team-workspaces-store.js";

const MAX_REPORTING_EDGES = 8;
const ACTIVE_MANAGER = `SELECT 1 FROM org_custom_agents
  WHERE org_id = ? AND id = ? AND deleted_at IS NULL AND archived_at IS NULL`;

type ReportingValidation =
  | { error: string; guard?: never }
  | { error?: never; guard?: CustomAgentWriteGuard };

function unchangedReporting(manager: CustomAgentReportsTo): ReportingValidation {
  const [path, id] =
    manager.kind === "user"
      ? ["$.reportsTo.userId", manager.userId]
      : ["$.reportsTo.agentId", manager.agentId];
  return {
    guard: {
      where:
        "json_extract(config_json, '$.reportsTo.kind') = ? AND json_extract(config_json, ?) = ?",
      values: [manager.kind, path, id],
    },
  };
}

function checkedManagerChain(
  orgId: string,
  snapshots: Map<string, number>,
  unavailableId?: string,
): ReportingValidation {
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  for (const [id, version] of snapshots) {
    conditions.push(`EXISTS (${ACTIVE_MANAGER} AND version = ?)`);
    values.push(orgId, id, version);
  }
  if (unavailableId !== undefined) {
    conditions.push(`NOT EXISTS (${ACTIVE_MANAGER} AND json_valid(config_json))`);
    values.push(orgId, unavailableId);
  }
  return { guard: { where: conditions.join(" AND "), values } };
}

export async function validateCustomAgentReporting(
  request: Request,
  env: Env,
  auth: ResolvedOrgAuth,
  config: CustomAgentConfig,
  current?: CustomAgentRecord,
): Promise<ReportingValidation> {
  const next = config.reportsTo;
  if (!next) return {};
  const previous = current?.config.reportsTo;

  if (next.kind === "user") {
    if (previous?.kind === "user" && previous.userId === next.userId)
      return unchangedReporting(next);
    if (auth.orgId.startsWith("team:")) {
      const workspaceId = auth.orgId.slice("team:".length);
      try {
        const member = await getTeamWorkspaceMembership(env, workspaceId, next.userId);
        if (member)
          return {
            guard: {
              where: `EXISTS (SELECT 1 FROM team_workspace_memberships
              WHERE tenant_id = ? AND workspace_id = ? AND user_id = ? AND status = 'active')`,
              values: [COLLAB_TENANT_ID, workspaceId, member.userId],
            },
          };
      } catch (error) {
        if (!(error instanceof TeamWorkspaceError) || error.status !== 400) throw error;
      }
      return { error: "The reporting manager must be an active member of this workspace." };
    }

    const caller = auth.principal
      ? auth.principal.device
        ? auth.principal.principal
        : null
      : await resolveUserId(request, env);
    return caller && caller !== "default" && caller === next.userId
      ? {}
      : {
          error: "In a personal workspace, you can only assign yourself as the reporting manager.",
        };
  }

  if (previous?.kind === "agent" && previous.agentId === next.agentId)
    return unchangedReporting(next);
  if (next.agentId === current?.id) return { error: "An employee cannot report to themselves." };

  const snapshots = new Map<string, number>();
  let managerId = next.agentId;
  for (let edge = 0; edge < MAX_REPORTING_EDGES; edge++) {
    if (managerId === current?.id || snapshots.has(managerId)) {
      return { error: "This reporting line would create or join a cycle." };
    }
    const manager = await getCustomAgentById(env, auth.orgId, managerId);
    if (!manager)
      return edge === 0
        ? { error: "Choose an active employee in this workspace as the reporting manager." }
        : checkedManagerChain(auth.orgId, snapshots, managerId);
    snapshots.set(managerId, manager.version);
    const upstream = manager.config.reportsTo;
    if (upstream?.kind !== "agent") return checkedManagerChain(auth.orgId, snapshots);
    managerId = upstream.agentId;
  }
  return { error: `Reporting lines cannot exceed ${MAX_REPORTING_EDGES} employee links.` };
}
