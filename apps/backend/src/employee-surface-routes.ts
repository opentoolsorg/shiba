/**
 * Where AI employees work outside the dashboard, for the dashboard.
 *
 *   GET /api/custom-agents/surfaces                              every employee that the reader may see
 *   GET /api/custom-agents/:id/surfaces/slack/conversations      recent conversations, for people who manage it
 *   GET /api/custom-agents/:id/surfaces/slack/conversations/:id  one of them
 */
import { isTeamWorkspaceId, type EmployeeAccessLevel, type EmployeeSurfacesOverview, type EmployeeSurfaceSummary } from "@shiba/shared";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { getCustomAgentById, listCustomAgents } from "./custom-agents-store.js";
import { readTogether } from "./d1-read-together.js";
import type { Env } from "./env.js";
import { employeeAccessDenial, resolveEmployeeAccess } from "./governance/employee-access.js";
import { log } from "./obs/log.js";
import type { ResolvedOrgAuth } from "./org-request-auth.js";
import { resolveUserId } from "./request-auth.js";
import { redactSecrets } from "./security.js";
import { channelCheckIsDue, listSlackConversations, publicChannelNames, readSlackConversation, type SlackChannelPlace } from "./slack-employee-conversations.js";
import { countSlackThreads, listPublicSlackChannels, listSlackPlaces, type SlackEmployeeConnectionRow } from "./slack-employee-store.js";

export const EMPLOYEE_SURFACES_ROUTE = /^\/api\/custom-agents\/surfaces\/?$/;
export const EMPLOYEE_SURFACE_ROUTE = /^\/api\/custom-agents\/([^/]+)\/surfaces\/slack\/conversations(?:\/([^/]+))?\/?$/;

const DAYS = 7;
/** Bounds for one request: employees, and the wait for each access check. */
const MAX_EMPLOYEES = 100;
const CHECK_TIMEOUT_MS = 3_000;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const problemOf = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));

/** The reader's access to an employee. The personal workspace has one owner, who manages every employee. */
async function accessReader(request: Request, env: Env, auth: ResolvedOrgAuth): Promise<(employeeId: string) => Promise<EmployeeAccessLevel>> {
  const workspaceId = teamWorkspaceFromOrgId(auth.orgId);
  if (workspaceId === null) return async () => "manage";
  const userId = auth.workspace?.userId ?? await resolveUserId(request, env);
  const reads = { ...env, AGENT_AUDIT: readTogether(env.AGENT_AUDIT) };
  return async (employeeId) => userId ? resolveEmployeeAccess(reads, workspaceId, employeeId, userId) : "none";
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

const channelKey = (place: SlackEmployeeConnectionRow) => `${place.team_id}:${place.channel_id}`;
const countedSince = () => Date.now() - DAYS * 24 * 60 * 60 * 1000;

/** The employees and their places, read in one D1 call before the reader's access is known. It never rejects: each result says how its own read ended. */
async function readSurfaces(env: Env, orgId: string) {
  const reads = { ...env, AGENT_AUDIT: readTogether(env.AGENT_AUDIT) };
  return { orgId, results: await Promise.allSettled([listCustomAgents(reads, orgId), listSlackPlaces(reads, orgId)]) };
}

type SurfaceReads = Awaited<ReturnType<typeof readSurfaces>>;

/** Starts the reads of a team's overview beside the membership check. The handler uses them only for the company that this check returns. */
export async function readTeamSurfacesEarly(request: Request, env: Env): Promise<SurfaceReads | null> {
  const workspaceId = request.headers.get("X-Shiba-Workspace");
  if (!env.AGENT_AUDIT || request.headers.has("authorization") || !isTeamWorkspaceId(workspaceId)) return null;
  try {
    return await resolveUserId(request, env) ? await readSurfaces(env, `team:${workspaceId}`) : null;
  } catch {
    return null;
  }
}

function resultOf<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

/** The names of the shared app's channels that are public now. Without an answer, the overview has no names. */
async function channelNames(
  env: Env, orgId: string, places: readonly SlackEmployeeConnectionRow[], known: PromiseSettledResult<Awaited<ReturnType<typeof listPublicSlackChannels>>>,
): Promise<{ names: ReadonlyMap<string, string | null>; asked: boolean }> {
  const channels = new Map(places.flatMap((row): Array<[string, SlackChannelPlace]> =>
    row.kind === "channel" && row.channel_id ? [[channelKey(row), { row, channelId: row.channel_id }]] : []));
  if (channels.size === 0) return { names: new Map(), asked: false };
  try {
    const last = resultOf(known);
    const asked = [...channels.keys()].some((key) => {
      const channel = last.get(key);
      return channel !== undefined && channelCheckIsDue(channel);
    });
    return { names: await publicChannelNames(env, orgId, channels, last), asked };
  } catch (error) {
    log.warn("Slack channels not named in the surfaces overview", { error: problemOf(error) });
    return { names: new Map(), asked: true };
  }
}

/** The public channel names and the recent threads of the places that the reader may see. */
async function namesAndThreads(env: Env, orgId: string, places: readonly SlackEmployeeConnectionRow[]) {
  if (places.length === 0) return { names: new Map<string, string | null>(), threads: new Map<string, { all: number; public: number }>() };
  const reads = { ...env, AGENT_AUDIT: readTogether(env.AGENT_AUDIT) };
  const [known, counted] = await Promise.allSettled([listPublicSlackChannels(reads, orgId), countSlackThreads(reads, orgId, countedSince())]);
  const { names, asked } = await channelNames(env, orgId, places, known);
  // Counted again after Slack was asked, so a channel that Slack now calls private does not count.
  return { names, threads: asked ? await countSlackThreads(env, orgId, countedSince()) : resultOf(counted) };
}

export async function handleEmployeeSurfacesOverview(request: Request, env: Env, auth: ResolvedOrgAuth, early?: Promise<SurfaceReads | null>): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  if (auth.principal) return json({ error: "API keys cannot read where employees work. Sign in to do it." }, 403);
  const started = await early;
  const [{ results: [agentsRead, placesRead] }, accessTo] = await Promise.all([
    started?.orgId === auth.orgId ? started : readSurfaces(env, auth.orgId), accessReader(request, env, auth),
  ]);
  const agents = resultOf(agentsRead), places = resultOf(placesRead);
  const checked = agents.slice(0, MAX_EMPLOYEES);
  const visible = new Map<string, EmployeeAccessLevel>();
  let incomplete = agents.length > checked.length;
  const levels = await Promise.all(checked.map(({ id }) => checkInTime(accessTo(id))));
  for (const [index, { id }] of checked.entries()) {
    const access = levels[index] ?? null;
    if (access === null) incomplete = true;
    else if (access !== "none") visible.set(id, access);
  }
  // Read after the access checks, so a channel that became private during them has no name and does not count.
  const { names, threads } = await namesAndThreads(env, auth.orgId, places.filter((place) => visible.has(place.employee_id)));
  const employees = [...visible].map(([employeeId, access]): EmployeeSurfaceSummary => {
    const own = places.filter((place) => place.employee_id === employeeId);
    return {
      employeeId,
      access,
      places: own.map((place) => ({
        surface: "slack", kind: place.kind, workspaceName: place.team_name,
        channelName: names.get(channelKey(place)) ?? null,
        problem: access === "manage" ? place.last_problem : null,
      })),
      lastAnswerAt: own.reduce<number | null>((last, { last_answer_at: at }) => at === null ? last : Math.max(last ?? 0, at), null),
      recentThreads: own.reduce((sum, { id }) => sum + (threads.get(id)?.[access === "manage" ? "all" : "public"] ?? 0), 0),
    };
  });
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
