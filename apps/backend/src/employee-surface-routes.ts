/**
 * Where AI employees work outside the dashboard, for the dashboard.
 *
 *   GET /api/custom-agents/surfaces                              every employee that the reader may see
 *   GET /api/custom-agents/:id/surfaces/slack/conversations      recent conversations, for people who manage it
 *   GET /api/custom-agents/:id/surfaces/slack/conversations/:id  one of them
 */
import type { EmployeeAccessLevel, EmployeeSurfacesOverview, EmployeeSurfaceSummary } from "@shiba/shared";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { getCustomAgentById, listCustomAgents } from "./custom-agents-store.js";
import type { Env } from "./env.js";
import { employeeAccessDenial, resolveEmployeeAccess } from "./governance/employee-access.js";
import { log } from "./obs/log.js";
import type { ResolvedOrgAuth } from "./org-request-auth.js";
import { resolveUserId } from "./request-auth.js";
import { redactSecrets } from "./security.js";
import { listSlackConversations, readSlackConversation } from "./slack-employee-conversations.js";
import { listSlackPlaces, type SlackPlaceRow } from "./slack-employee-store.js";

export const EMPLOYEE_SURFACES_ROUTE = /^\/api\/custom-agents\/surfaces\/?$/;
export const EMPLOYEE_SURFACE_ROUTE = /^\/api\/custom-agents\/([^/]+)\/surfaces\/slack\/conversations(?:\/([^/]+))?\/?$/;

const DAYS = 7;
/** Bounds for one request: employees, access checks at the same time, and the wait for each of them. */
const MAX_EMPLOYEES = 100;
const CHECKS_AT_ONCE = 8;
const CHECK_TIMEOUT_MS = 3_000;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const problemOf = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));

/** The reader's access to an employee. The personal workspace has one owner, who manages every employee. */
async function accessReader(request: Request, env: Env, auth: ResolvedOrgAuth): Promise<(employeeId: string) => Promise<EmployeeAccessLevel>> {
  const workspaceId = teamWorkspaceFromOrgId(auth.orgId);
  if (workspaceId === null) return async () => "manage";
  const userId = auth.workspace?.userId ?? await resolveUserId(request, env);
  return async (employeeId) => userId ? resolveEmployeeAccess(env, workspaceId, employeeId, userId) : "none";
}

/** `null` when the check failed or took too long. */
async function checkInTime(check: Promise<EmployeeAccessLevel>): Promise<EmployeeAccessLevel | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), CHECK_TIMEOUT_MS); });
  try {
    return await Promise.race([check, late]);
  } catch (error) {
    log.warn("Employee access not checked for the surfaces overview", { error: problemOf(error) });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function summary(employeeId: string, access: EmployeeAccessLevel, places: SlackPlaceRow[]): EmployeeSurfaceSummary {
  return {
    employeeId,
    access,
    places: places.map((place) => ({
      surface: "slack", kind: place.kind, workspaceName: place.team_name,
      channelName: place.public_channel_name === null ? null : `#${place.public_channel_name}`,
      problem: access === "manage" ? place.last_problem : null,
    })),
    lastAnswerAt: places.reduce<number | null>((last, { last_answer_at: at }) => at === null ? last : Math.max(last ?? 0, at), null),
    recentThreads: places.reduce((sum, place) => sum + Number(place.recent_threads), 0),
  };
}

export async function handleEmployeeSurfacesOverview(request: Request, env: Env, auth: ResolvedOrgAuth): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  if (auth.principal) return json({ error: "API keys cannot read where employees work. Sign in to do it." }, 403);
  const [agents, places, accessTo] = await Promise.all([
    listCustomAgents(env, auth.orgId), listSlackPlaces(env, auth.orgId, Date.now() - DAYS * 24 * 60 * 60 * 1000), accessReader(request, env, auth),
  ]);
  const checked = agents.slice(0, MAX_EMPLOYEES);
  const employees: EmployeeSurfaceSummary[] = [];
  let incomplete = agents.length > checked.length;
  for (let start = 0; start < checked.length; start += CHECKS_AT_ONCE) {
    const group = checked.slice(start, start + CHECKS_AT_ONCE);
    const levels = await Promise.all(group.map(({ id }) => checkInTime(accessTo(id))));
    for (const [index, { id }] of group.entries()) {
      const access = levels[index] ?? null;
      if (access === null) incomplete = true;
      else if (access !== "none") employees.push(summary(id, access, places.filter((place) => place.employee_id === id)));
    }
  }
  return json({ days: DAYS, employees, incomplete } satisfies EmployeeSurfacesOverview);
}

export async function handleEmployeeSurfaceConversations(
  request: Request,
  env: Env,
  auth: ResolvedOrgAuth,
  employeeId: string,
  conversation: string | undefined,
): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  if (auth.principal) return json({ error: "API keys cannot read these conversations. Sign in to do it." }, 403);
  const agent = await getCustomAgentById(env, auth.orgId, employeeId, { includeArchived: true });
  if (!agent) return json({ error: "Not found." }, 404);
  const denied = employeeAccessDenial(await (await accessReader(request, env, auth))(agent.id), "manage");
  if (denied) return denied;
  try {
    if (conversation === undefined) return json(await listSlackConversations(env, auth.orgId, agent.id));
    let id: string;
    try {
      id = decodeURIComponent(conversation);
    } catch {
      return json({ error: "Not found." }, 404);
    }
    const transcript = await readSlackConversation(env, auth.orgId, agent.id, id);
    return transcript ? json(transcript) : json({ error: "Not found." }, 404);
  } catch (error) {
    log.error("Employee surface conversations unavailable", problemOf(error));
    return json({ error: "The conversations are not available now. Try again in a minute." }, 503);
  }
}
