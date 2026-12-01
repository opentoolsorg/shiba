import {
  employeeGoalCancelInputSchema,
  employeeGoalHandoffLinkInputSchema,
  employeeGoalPlanUpdateInputSchema,
  isTeamWorkspaceId,
  parseEmployeeGoalCreateInput,
  type EmployeeGoal,
  type EmployeeGoalListItem,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { rejectCrossOriginMutation, rejectNonJsonMutation } from "./dashboard-mutation.js";
import { isAuthorizedRequest, resolveUserId } from "./request-auth.js";
import { getTeamWorkspaceMembership, normalizeTeamWorkspaceEmail, TeamWorkspaceError } from "./team-workspaces-store.js";
import { employeeAccessDenial, resolveEmployeeAccess } from "./governance/employee-access.js";
import {
  cancelEmployeeGoal,
  createEmployeeGoal,
  EmployeeGoalError,
  linkEmployeeGoalHandoff,
  listEmployeeGoals,
  readEmployeeGoalDetail,
  updateEmployeeGoalPlan,
  type EmployeeGoalScope,
} from "./employee-goals-store.js";
import { computeEmployeeGoalReadiness } from "./role-journey-contracts.js";

const PREFIX = "/api/employee-goals";
const BODY_LIMIT = 393_216;
const json = (value: unknown, status = 200) => Response.json(value, {
  status,
  headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
});

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > BODY_LIMIT)) {
    throw new EmployeeGoalError("Request body is too large.", 413, "body_too_large");
  }
  if (!request.body) throw new EmployeeGoalError("JSON body is required.", 400, "invalid_json");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(BODY_LIMIT);
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (used + part.value.length > BODY_LIMIT) throw new EmployeeGoalError("Request body is too large.", 413, "body_too_large");
      bytes.set(part.value, used);
      used += part.value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes.subarray(0, used)));
  } catch {
    throw new EmployeeGoalError("Request body must be a JSON object.", 400, "invalid_json");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new EmployeeGoalError("Request body must be a JSON object.", 400, "invalid_json");
  }
  return value as Record<string, unknown>;
}

interface GoalRequestAuth extends EmployeeGoalScope {
  actorUserId: string;
  teamWorkspaceId: string | null;
}

async function authenticateGoalRequest(request: Request, env: Env): Promise<GoalRequestAuth | Response> {
  if (request.headers.has("authorization") || !await isAuthorizedRequest(request, env)) {
    return json({ error: "Authenticated human session required." }, 401);
  }
  const identity = await resolveUserId(request, env);
  if (!identity) return json({ error: "Authenticated human session required." }, 401);
  let actorUserId: string;
  try {
    actorUserId = normalizeTeamWorkspaceEmail(identity);
  } catch {
    return json({ error: "Authenticated email identity required." }, 403);
  }
  const workspaceHeader = request.headers.get("X-Shiba-Workspace");
  if (workspaceHeader === null) {
    return { orgId: "self-hosted", workspaceId: null, teamWorkspaceId: null, actorUserId };
  }
  if (!isTeamWorkspaceId(workspaceHeader)) return json({ error: "Workspace not found." }, 404);
  let membership: Awaited<ReturnType<typeof getTeamWorkspaceMembership>>;
  try {
    membership = await getTeamWorkspaceMembership(env, workspaceHeader, actorUserId);
  } catch {
    return json({ error: "Workspace access is unavailable." }, 404);
  }
  if (!membership) return json({ error: "Workspace access is unavailable." }, 404);
  return { orgId: `team:${workspaceHeader}`, workspaceId: workspaceHeader, teamWorkspaceId: workspaceHeader, actorUserId };
}

async function employeeAccessResponse(
  env: Env,
  auth: GoalRequestAuth,
  employeeId: string,
  required: "view" | "chat" | "manage",
): Promise<Response | null> {
  if (!auth.teamWorkspaceId) return null;
  const level = await resolveEmployeeAccess(env, auth.teamWorkspaceId, employeeId, auth.actorUserId);
  return employeeAccessDenial(level, required);
}

async function detailWithReadiness(
  env: Env,
  auth: GoalRequestAuth,
  detail: NonNullable<Awaited<ReturnType<typeof readEmployeeGoalDetail>>>,
) {
  const readiness = await computeEmployeeGoalReadiness(env, {
    orgId: auth.orgId,
    goal: detail.goal,
    plan: detail.currentPlan.plan,
  });
  return { ...detail, readiness };
}

async function listWithReadiness(env: Env, auth: GoalRequestAuth, goals: EmployeeGoal[]): Promise<EmployeeGoalListItem[]> {
  const visible: EmployeeGoalListItem[] = [];
  for (const goal of goals) {
    if (await employeeAccessResponse(env, auth, goal.leadEmployeeId, "view")) continue;
    const detail = await readEmployeeGoalDetail(env, auth, goal.goalId);
    if (!detail) continue;
    visible.push({
      goal,
      readiness: await computeEmployeeGoalReadiness(env, { orgId: auth.orgId, goal, plan: detail.currentPlan.plan }),
    });
  }
  return visible;
}

function errorResponse(error: unknown): Response {
  if (error instanceof EmployeeGoalError || error instanceof TeamWorkspaceError) {
    const code = error instanceof EmployeeGoalError ? error.code : "workspace_error";
    return json({ error: error.message, code }, error.status);
  }
  return json({ error: "Employee goal operation failed." }, 500);
}

/** Planning-ledger routes only: no queueing, approvals, sandbox starts, or external effects. */
export async function handleEmployeeGoals(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return null;
  if (!env.AGENT_AUDIT) return json({ error: "Goal storage is unavailable.", code: "storage_unavailable" }, 503);
  const auth = await authenticateGoalRequest(request, env);
  if (auth instanceof Response) return auth;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const originError = rejectCrossOriginMutation(request);
    if (originError) return originError;
    const jsonError = rejectNonJsonMutation(request);
    if (jsonError) return jsonError;
  }

  try {
    if (path === PREFIX) {
      if (request.method === "GET") {
        const leadEmployeeId = url.searchParams.get("leadEmployeeId") ?? undefined;
        if (leadEmployeeId !== undefined && (leadEmployeeId.length > 128 || leadEmployeeId.includes("/"))) {
          return json({ error: "Invalid employee filter.", code: "invalid_input" }, 400);
        }
        const goals = await listEmployeeGoals(env, auth, { ...(leadEmployeeId ? { leadEmployeeId } : {}) });
        return json({ ok: true, goals: await listWithReadiness(env, auth, goals) });
      }
      if (request.method === "POST") {
        const input = parseEmployeeGoalCreateInput(await readBody(request));
        if (!input) return json({ error: "Invalid employee goal.", code: "invalid_input" }, 400);
        const accessError = await employeeAccessResponse(env, auth, input.leadEmployeeId, "chat");
        if (accessError) return accessError;
        const detail = await createEmployeeGoal(env, auth, auth.actorUserId, input);
        return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) }, 201);
      }
      return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
    }

    const match = /^\/api\/employee-goals\/([^/]+)(?:\/(plan|update-plan|cancel|links\/handoff))?\/?$/.exec(path);
    if (!match) return json({ error: "Employee goal route not found.", code: "not_found" }, 404);
    const encodedGoalId = match[1];
    if (!encodedGoalId) return json({ error: "Invalid employee goal id.", code: "invalid_input" }, 400);
    let goalId: string;
    try {
      goalId = decodeURIComponent(encodedGoalId);
    } catch {
      return json({ error: "Invalid employee goal id.", code: "invalid_input" }, 400);
    }
    if (/[/\\]/.test(goalId)) return json({ error: "Invalid employee goal id.", code: "invalid_input" }, 400);
    const action = match[2];
    const existing = await readEmployeeGoalDetail(env, auth, goalId);
    if (!existing) return json({ error: "Employee goal not found.", code: "not_found" }, 404);
    const required = request.method === "GET" || request.method === "HEAD" ? "view" : "chat";
    const accessError = await employeeAccessResponse(env, auth, existing.goal.leadEmployeeId, required);
    if (accessError) return accessError;

    if (!action && (request.method === "GET" || request.method === "HEAD")) {
      return json({ ok: true, ...(await detailWithReadiness(env, auth, existing)) });
    }
    if ((action === "plan" || action === "update-plan") && (request.method === "POST" || request.method === "PATCH" || request.method === "PUT")) {
      const parsed = employeeGoalPlanUpdateInputSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "Invalid plan update.", code: "invalid_input" }, 400);
      const detail = await updateEmployeeGoalPlan(env, auth, goalId, auth.actorUserId, parsed.data);
      return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) });
    }
    if (action === "cancel" && request.method === "POST") {
      const parsed = employeeGoalCancelInputSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "Invalid cancellation request.", code: "invalid_input" }, 400);
      const detail = await cancelEmployeeGoal(env, auth, goalId, parsed.data);
      return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) });
    }
    if (action === "links/handoff" && request.method === "POST") {
      const parsed = employeeGoalHandoffLinkInputSchema.safeParse(await readBody(request));
      if (!parsed.success) return json({ error: "Invalid handoff link request.", code: "invalid_input" }, 400);
      const detail = await linkEmployeeGoalHandoff(env, auth, goalId, auth.actorUserId, parsed.data);
      return json({ ok: true, ...(await detailWithReadiness(env, auth, detail)) });
    }
    return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
  } catch (error) {
    return errorResponse(error);
  }
}
