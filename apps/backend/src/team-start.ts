import { STARTER_PACKS, type TeamStartStatus, withoutBusinessRules } from "@shiba/shared";
import { COLLAB_TENANT_ID } from "./collaboration-store.js";
import { readTogether } from "./d1-read-together.js";
import type { Env } from "./env.js";
import { readWorkspaceBusiness } from "./workspace-business.js";
import { getWorkspaceAiSettings } from "./workspace-ai-settings-store.js";
import { getWorkspaceBehaviour } from "./workspace-behaviour-store.js";

/** A `day` that is no date, kept beside the daily counts. Those also hold replies that failed, so they cannot say this. */
const ANSWERED = "answered";
/** Until this day only the count was kept, so an older count still says that an employee answered. */
const LAST_DAY_WITHOUT_MARK = "2026-12-25";

/** Called for each saved answer of an AI employee. Only the first one writes a row. */
export async function markEmployeeAnswered(env: Pick<Env, "AGENT_AUDIT">, orgId: string): Promise<void> {
  await env.AGENT_AUDIT.prepare("INSERT INTO workspace_ai_daily_usage (org_id, day, replies) VALUES (?, ?, 1) ON CONFLICT DO NOTHING")
    .bind(orgId, ANSWERED)
    .run();
}

/**
 * The owner or admin who invited this person, because that is somebody they know. The first owner can be the one who
 * set the workspace up for the company. Without such an inviter: at most three, owners first, then by the date of joining.
 */
export async function managersToAsk(env: Pick<Env, "AGENT_AUDIT">, workspaceId: string, viewer: string): Promise<string[]> {
  const { results } = await env.AGENT_AUDIT.prepare(
    `SELECT m.user_id, (SELECT MAX(i.accepted_at) FROM team_workspace_invitations i
        WHERE i.tenant_id = m.tenant_id AND i.workspace_id = m.workspace_id AND i.issuer_user_id = m.user_id
          AND i.status = 'accepted' AND i.accepted_by_user_id = ?3) AS invited_viewer_at
     FROM team_workspace_memberships m
     WHERE m.tenant_id = ?1 AND m.workspace_id = ?2 AND m.status = 'active' AND m.role IN ('owner', 'admin')
     ORDER BY invited_viewer_at DESC, m.role = 'owner' DESC, m.joined_at, m.user_id LIMIT 3`,
  )
    .bind(COLLAB_TENANT_ID, workspaceId, viewer)
    .all<{ user_id: string; invited_viewer_at: number | null }>();
  return results.slice(0, results[0]?.invited_viewer_at ? 1 : 3).map((row) => row.user_id);
}

const STARTER_IDS = [...new Set(Object.values(STARTER_PACKS).flatMap((pack) => pack.employees))];

/** The caller checks membership first. Every fact comes from a real record, so nothing here can be ticked by a click. */
export async function readTeamStart(
  env: Pick<Env, "AGENT_AUDIT">,
  workspaceId: string,
  viewer: string,
  now = Date.now(),
): Promise<TeamStartStatus> {
  const orgId = `team:${workspaceId}`;
  const database = readTogether(env.AGENT_AUDIT);
  const reads = { AGENT_AUDIT: database };
  const [settings, business, behaviour, facts, managers, starters] = await Promise.all([
    getWorkspaceAiSettings(reads, orgId),
    // Its table can be missing. In the shared call that would fail the other reads and send them again.
    readWorkspaceBusiness(env, workspaceId),
    getWorkspaceBehaviour(reads, orgId),
    database.prepare(
      `SELECT
        EXISTS(SELECT 1 FROM agent_jobs WHERE org_id = ?1 AND created_by = ?3 AND status = 'ready') AS first_result,
        (EXISTS(SELECT 1 FROM workspace_app_connections WHERE workspace_id = ?2 AND state = 'active')
          OR EXISTS(SELECT 1 FROM slack_installations WHERE workspace_id = ?2 AND state IN ('active', 'refreshing'))
          OR EXISTS(SELECT 1 FROM teams_connections WHERE workspace_id = ?2 AND generation IS NOT NULL)) AS app_connected,
        EXISTS(SELECT 1 FROM org_custom_agents WHERE org_id = ?1 AND deleted_at IS NULL AND archived_at IS NULL) AS has_employee,
        EXISTS(SELECT 1 FROM workspace_ai_daily_usage WHERE org_id = ?1 AND (day = ?6 OR (day <= ?7 AND replies > 0))) AS employee_answered,
        ((SELECT COUNT(*) FROM team_workspace_memberships
            WHERE tenant_id = ?4 AND workspace_id = ?2 AND status = 'active') > 2
          OR EXISTS(SELECT 1 FROM team_workspace_invitations
            WHERE tenant_id = ?4 AND workspace_id = ?2 AND issuer_user_id = ?3
              AND (status = 'accepted' OR (status = 'pending' AND expires_at > ?5)))) AS invited`,
    )
      .bind(orgId, workspaceId, viewer, COLLAB_TENANT_ID, now, ANSWERED, LAST_DAY_WITHOUT_MARK)
      .first<Record<"first_result" | "app_connected" | "has_employee" | "employee_answered" | "invited", number>>(),
    managersToAsk(reads, workspaceId, viewer),
    database.prepare(
      `SELECT slug, deleted_at IS NULL AND archived_at IS NULL AS active FROM org_custom_agents
       WHERE org_id = ? AND slug IN (${STARTER_IDS.map(() => "?").join(",")})`,
    )
      .bind(orgId, ...STARTER_IDS)
      .all<{ slug: string; active: number }>(),
  ]);
  return {
    aiReady: settings.provider !== null,
    firstResult: Boolean(facts?.first_result),
    appConnected: Boolean(facts?.app_connected),
    hasEmployee: Boolean(facts?.has_employee),
    employeeAnswered: Boolean(facts?.employee_answered),
    invited: Boolean(facts?.invited),
    managers,
    ...(business === undefined ? {} : { business }),
    guidance: { instructions: Boolean(withoutBusinessRules(behaviour.instructions)), voice: Boolean(behaviour.brand.voice?.trim()) },
    starterEmployees: Object.fromEntries(starters.results.map((row) => [row.slug, row.active ? "active" : "removed"])),
  };
}
