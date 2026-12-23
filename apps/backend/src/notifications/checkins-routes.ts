import {
  type CheckinSettingsResponse,
  checkinPreferencesInputSchema,
  checkinWorkspaceInputSchema,
  type TeamWorkspaceRole,
} from "@shiba/shared";
import { COLLAB_WORKSPACE_ID, type CollaborationScope } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { getTeamWorkspaceMembership } from "../team-workspaces-store.js";
import { canSeeWorkspaceTotals, checkinsEnabled } from "./checkins.js";
import {
  checkinSubject,
  getCheckinPreferences,
  getCheckinWorkspaceSettings,
  setCheckinPreferences,
  setCheckinWorkspaceSettings,
} from "./checkins-store.js";

/**
 * `/api/workspace-notifications/checkins` (GET, PUT) and `/checkins/workspace`
 * (PUT). The caller's notifications route has already authenticated the member,
 * selected their workspace and refused cross-site writes. A member edits only
 * their own times; the weekly digest and the minutes-saved assumption are for
 * owners and admins. Saving preferences sends nothing and grants nothing.
 */

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function memberRole(env: Env, scope: CollaborationScope): Promise<TeamWorkspaceRole | null> {
  if (scope.workspaceId === COLLAB_WORKSPACE_ID) return "owner";
  return (await getTeamWorkspaceMembership(env, scope.workspaceId, scope.userId))?.role ?? null;
}

async function settings(env: Env, scope: CollaborationScope, role: TeamWorkspaceRole): Promise<CheckinSettingsResponse> {
  const admin = canSeeWorkspaceTotals(role);
  const [prefs, workspace] = await Promise.all([
    getCheckinPreferences(env, scope),
    getCheckinWorkspaceSettings(env, checkinSubject(scope.workspaceId, scope.userId)),
  ]);
  return {
    available: checkinsEnabled(env),
    prefs,
    canReceiveWeeklyDigest: admin,
    canEditWorkspace: admin,
    workspace,
  };
}

function firstIssue(error: { issues: Array<{ message: string; path: PropertyKey[] }> }): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.map(String).join(".") || "body"}: ${issue.message}` : "Invalid check-in settings.";
}

export async function handleCheckinSettings(
  env: Env,
  scope: CollaborationScope,
  rest: string[],
  request: Request,
): Promise<Response | null> {
  const role = await memberRole(env, scope);
  if (!role) return json({ error: "Workspace not found." }, 404);
  if (rest.length === 0 && request.method === "GET") return json(await settings(env, scope, role));
  if (rest.length === 0 && request.method === "PUT") {
    const parsed = checkinPreferencesInputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: firstIssue(parsed.error) }, 400);
    if (parsed.data.weeklyDigest === true && !canSeeWorkspaceTotals(role)) {
      return json({ error: "The weekly digest is for workspace owners and admins." }, 403);
    }
    await setCheckinPreferences(env, scope, parsed.data, Date.now());
    return json(await settings(env, scope, role));
  }
  if (rest.length === 1 && rest[0] === "workspace" && request.method === "PUT") {
    if (!canSeeWorkspaceTotals(role)) return json({ error: "Workspace owner or admin permission is required." }, 403);
    const parsed = checkinWorkspaceInputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: firstIssue(parsed.error) }, 400);
    await setCheckinWorkspaceSettings(
      env,
      checkinSubject(scope.workspaceId, scope.userId),
      parsed.data.minutesSavedPerRun,
      scope.userId,
      Date.now(),
    );
    return json(await settings(env, scope, role));
  }
  return null;
}
