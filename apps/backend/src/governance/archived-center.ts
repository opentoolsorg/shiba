import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import { listCustomAgents } from "../custom-agents-store.js";
import type { Env } from "../env.js";
import { listExtensionSkills } from "../extension-skills-store.js";
import { redactSecrets } from "../security.js";
import { getTeamWorkspaceMembership } from "../team-workspaces-store.js";
import { visibleEmployeesWithAccess } from "./employee-access.js";
import { GovernanceError } from "./governance-store.js";

type StoreEnv = Pick<Env, "AGENT_AUDIT">;

export interface ArchivedItem {
  resourceKind: string;
  resourceId: string;
  title: string;
  archivedAt: number;
  restoreSupported: boolean;
}

export async function listArchivedCenter(
  env: StoreEnv,
  workspaceId: string,
  userId: string,
): Promise<{ items: ArchivedItem[]; incomplete: boolean }> {
  if (!/^ws_[a-f0-9]{24}$/.test(workspaceId))
    throw new GovernanceError("Workspace not found.", 404);
  const membership = await getTeamWorkspaceMembership(env, workspaceId, userId);
  if (!membership) throw new GovernanceError("Workspace not found.", 404);
  const db = { AGENT_AUDIT: env.AGENT_AUDIT! };
  const orgId = `team:${workspaceId}`;

  const skills = async (): Promise<ArchivedItem[]> =>
    (await listExtensionSkills(db, orgId, membership.userId, { workspaceId: orgId, view: "archived" })).map((skill) => ({
      resourceKind: "skill",
      resourceId: skill._id,
      title: skill.name,
      archivedAt: skill.archivedAt!,
      // The skill route lets only an owner or admin change the skills of a team.
      restoreSupported: membership.role !== "member",
    }));
  const tasks = async (): Promise<ArchivedItem[]> => {
    const { results } = await db.AGENT_AUDIT.prepare(
      `SELECT task_id AS resourceId, title, updated_at AS archivedAt
     FROM team_work_tasks WHERE tenant_id=? AND workspace_id=? AND archived=1 AND status<>'proposed' ORDER BY updated_at DESC LIMIT 50`,
    )
      .bind(COLLAB_TENANT_ID, workspaceId)
      .all<{ resourceId: string; title: string; archivedAt: number }>();
    // No route restores a task yet.
    return results.map((row) => ({ resourceKind: "task", ...row, restoreSupported: false }));
  };
  const employees = async (): Promise<ArchivedItem[]> => {
    const archived = await listCustomAgents(db, orgId, { archived: true });
    return (await visibleEmployeesWithAccess(env, workspaceId, membership.userId, archived)).map(({ employee, access }) => ({
      resourceKind: "custom_agent",
      resourceId: employee.id,
      title: employee.config.name,
      archivedAt: employee.archivedAt!,
      restoreSupported: access === "manage",
    }));
  };

  const lists = await Promise.all(
    Object.entries({ skills, tasks, employees }).map(async ([source, read]) => {
      try {
        return await read();
      } catch (error) {
        console.error(`Archived ${source} could not be read`, redactSecrets(String(error)));
        return null;
      }
    }),
  );
  return {
    items: lists.flatMap((list) => list ?? []).sort((a, b) => b.archivedAt - a.archivedAt),
    incomplete: lists.includes(null),
  };
}
