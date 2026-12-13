/**
 * `GET /api/usage/breakdown?days=7|30|90` — spend by person, employee,
 * thread, automation and model.
 *
 * Personal scope reads the caller's own credit ledger, or their own retained
 * runs when credits are off. `?workspace=<team id>` (or X-Shiba-Workspace)
 * reads that team's ledger: owners and admins see everyone's spend, members
 * see only debits labelled as their own. The owner and membership are
 * resolved server-side; nothing here trusts a client-supplied person.
 */
import { getAgentByName } from "agents/routing";
import { isTeamWorkspaceId, type DelegatedRun, type UsageBreakdown } from "@shiba/shared";
import type { Env } from "./env.js";
import { isAuthorizedRequest } from "./request-auth.js";
import { resolveRunStoreTarget } from "./runs-routes.js";
import { readStoreRuns } from "./usage-routes.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";
import { COLLAB_WORKSPACE_ID } from "./collaboration-store.js";
import { personalBillingSubject, teamBillingSubject } from "./billing-subject.js";
import { isWorkspaceBillingEnabled } from "./workspace-billing.js";
import { meterSandboxRun } from "./sandbox-metering.js";
import { resolveInstanceType } from "./instance-type.js";
import {
  aggregateUsageBreakdown, breakdownSince, parseBreakdownDays, readLedgerUsage, runUsageEntries, type BreakdownLabels, type UsageEntry,
} from "./usage-breakdown.js";

export const USAGE_BREAKDOWN_PATH = "/api/usage/breakdown";
const ROLES_WHO_SEE_EVERYONE = new Set(["owner", "admin"]);
export const TEAM_BREAKDOWN_NEEDS_CREDITS = "Team spend is broken down from workspace credits, which are off on this deployment.";

/** Employee display names for the ids that appear in the caller's own rows. */
async function employeeLabels(db: D1Database, entries: UsageEntry[]): Promise<BreakdownLabels["employeeId"]> {
  const ids = [...new Set(entries.map((entry) => entry.employeeId).filter((id): id is string => id !== null))].slice(0, 100);
  if (ids.length === 0) return undefined;
  const { results } = await db.prepare(`SELECT id, config_json FROM org_custom_agents WHERE id IN (${ids.map(() => "?").join(",")}) AND deleted_at IS NULL`)
    .bind(...ids).all<{ id: string; config_json: string }>();
  const names = new Map<string, string>();
  for (const row of results) {
    try {
      const name = (JSON.parse(row.config_json) as { name?: unknown }).name;
      if (typeof name === "string" && name.trim()) names.set(row.id, name.trim().slice(0, 120));
    } catch {
      // An unreadable profile keeps its id as the label.
    }
  }
  return (id) => names.get(id);
}

export async function handleUsageBreakdown(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== USAGE_BREAKDOWN_PATH) return null;
  if (!(await isAuthorizedRequest(request, env))) return Response.json({ error: "Authentication required." }, { status: 401 });
  if (request.method !== "GET") return Response.json({ error: "Method not allowed." }, { status: 405 });
  const resolved = await resolveRunStoreTarget(request, env, url);
  if ("error" in resolved) return resolved.error;

  const now = Date.now();
  const days = parseBreakdownDays(url.searchParams.get("days"));
  const since = breakdownSince(now, days);
  const requested = url.searchParams.get("workspace") ?? request.headers.get("X-Shiba-Workspace");

  if (requested !== null && requested !== COLLAB_WORKSPACE_ID) {
    if (!isTeamWorkspaceId(requested)) return Response.json({ error: "Unknown workspace." }, { status: 404 });
    const membership = await getTeamWorkspaceMembership(env, requested, resolved.userId);
    if (membership === null) return Response.json({ error: "You are not a member of this workspace." }, { status: 403 });
    if (!isWorkspaceBillingEnabled(env)) return Response.json({ breakdown: null, reason: TEAM_BREAKDOWN_NEEDS_CREDITS });
    const visibility = ROLES_WHO_SEE_EVERYONE.has(membership.role) ? "everyone" as const : "self" as const;
    const entries = await readLedgerUsage(env.AGENT_AUDIT, teamBillingSubject(requested).key, since,
      visibility === "self" ? membership.userId : undefined);
    const breakdown: UsageBreakdown = aggregateUsageBreakdown(entries,
      { periodDays: days, since, generatedAt: now, scope: "team", visibility, source: "ledger" },
      { employeeId: await employeeLabels(env.AGENT_AUDIT, entries) });
    return Response.json({ breakdown });
  }

  let entries: UsageEntry[];
  let source: UsageBreakdown["source"];
  if (isWorkspaceBillingEnabled(env)) {
    // A personal ledger holds only this person's own debits.
    entries = await readLedgerUsage(env.AGENT_AUDIT, personalBillingSubject(resolved.userId).key, since);
    source = "ledger";
  } else {
    const stub = await getAgentByName(env.WorkOrchestrator, resolved.agentName);
    const runs: DelegatedRun[] | Response = await readStoreRuns(request, env, stub);
    if (runs instanceof Response) return runs;
    const instanceType = resolveInstanceType(env.INSTANCE_TYPE);
    entries = runUsageEntries(runs, resolved.agentName, since, now, (run, at) => meterSandboxRun(run, at, instanceType));
    source = "runs";
  }
  const breakdown = aggregateUsageBreakdown(entries,
    { periodDays: days, since, generatedAt: now, scope: "personal", visibility: "self", source },
    env.AGENT_AUDIT ? { employeeId: await employeeLabels(env.AGENT_AUDIT, entries) } : {});
  return Response.json({ breakdown });
}
