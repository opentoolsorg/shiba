import type { TeamStartStatus } from "@shiba/shared";
import { COLLAB_TENANT_ID } from "./collaboration-store.js";
import type { Env } from "./env.js";
import { getWorkspaceAiSettings } from "./workspace-ai-settings-store.js";

/** The caller checks membership first. Every fact comes from a real record, so nothing here can be ticked by a click. */
export async function readTeamStart(
  env: Pick<Env, "AGENT_AUDIT">,
  workspaceId: string,
  viewer: string,
  now = Date.now(),
): Promise<TeamStartStatus> {
  const orgId = `team:${workspaceId}`;
  const [settings, facts, managers] = await Promise.all([
    getWorkspaceAiSettings(env, orgId),
    env.AGENT_AUDIT.prepare(
      `SELECT
        EXISTS(SELECT 1 FROM agent_jobs WHERE org_id = ?1 AND created_by = ?3 AND status = 'ready') AS first_result,
        (EXISTS(SELECT 1 FROM workspace_app_connections WHERE workspace_id = ?2 AND state = 'active')
          OR EXISTS(SELECT 1 FROM slack_installations WHERE workspace_id = ?2 AND state IN ('active', 'refreshing'))
          OR EXISTS(SELECT 1 FROM teams_connections WHERE workspace_id = ?2 AND generation IS NOT NULL)) AS app_connected,
        EXISTS(SELECT 1 FROM org_custom_agents WHERE org_id = ?1 AND deleted_at IS NULL AND archived_at IS NULL) AS has_employee,
        EXISTS(SELECT 1 FROM workspace_ai_daily_usage WHERE org_id = ?1 AND replies > 0) AS employee_answered,
        ((SELECT COUNT(*) FROM team_workspace_memberships
            WHERE tenant_id = ?4 AND workspace_id = ?2 AND status = 'active') > 2
          OR EXISTS(SELECT 1 FROM team_workspace_invitations
            WHERE tenant_id = ?4 AND workspace_id = ?2 AND issuer_user_id = ?3
              AND (status = 'accepted' OR (status = 'pending' AND expires_at > ?5)))) AS invited`,
    )
      .bind(orgId, workspaceId, viewer, COLLAB_TENANT_ID, now)
      .first<Record<"first_result" | "app_connected" | "has_employee" | "employee_answered" | "invited", number>>(),
    env.AGENT_AUDIT.prepare(
      `SELECT user_id FROM team_workspace_memberships
       WHERE tenant_id = ? AND workspace_id = ? AND status = 'active' AND role IN ('owner', 'admin')
       ORDER BY role = 'owner' DESC, joined_at LIMIT 3`,
    )
      .bind(COLLAB_TENANT_ID, workspaceId)
      .all<{ user_id: string }>(),
  ]);
  return {
    aiReady: settings.provider !== null,
    firstResult: Boolean(facts?.first_result),
    appConnected: Boolean(facts?.app_connected),
    hasEmployee: Boolean(facts?.has_employee),
    employeeAnswered: Boolean(facts?.employee_answered),
    invited: Boolean(facts?.invited),
    managers: managers.results.map((row) => row.user_id),
  };
}
