/**
 * Routines of a team's AI employees: the scheduler tick and the dashboard API.
 *
 *   GET|POST     /api/custom-agents/:id/team-routines
 *   PATCH|DELETE /api/custom-agents/:id/team-routines/:routineId
 *   POST         /api/custom-agents/:id/team-routines/:routineId/run
 *   GET          /api/custom-agents/team-routine-results
 *
 * A person who can see an employee can read its routines and results. Only an
 * owner or admin can change one, because each run uses the company's AI key.
 */
import { teamRoutineInputSchema, type TeamRoutineList, type TeamRoutineResult, teamRoutineUpdateSchema } from "@shiba/shared";
import { sha256Hex } from "./agent-tokens.js";
import { audit } from "./audit.js";
import { getCustomAgentById, listCustomAgents } from "./custom-agents-store.js";
import { employeeRuntimeStub } from "./employee-runtime-do.js";
import type { Env } from "./env.js";
import { visibleEmployees } from "./governance/employee-access.js";
import { log } from "./obs/log.js";
import type { ResolvedOrgAuth } from "./org-request-auth.js";
import { redactSecrets } from "./security.js";
import {
  claimDueRun, createTeamRoutine, deleteTeamRoutine, dueRoutines, getTeamRoutine, listTeamRoutines, publicRun,
  recentResults, type RunToStart, settleOpenRuns, startRunNow, TeamRoutineError, updateTeamRoutine,
} from "./team-routines-store.js";

export const TEAM_ROUTINES_ROUTE = /^\/api\/custom-agents\/([^/]+)\/team-routines(?:\/(rtn_[a-f0-9]{24})(?:\/(run))?)?\/?$/;
export const TEAM_ROUTINE_RESULTS_ROUTE = /^\/api\/custom-agents\/team-routine-results\/?$/;

const RESULT_DAYS = 7;
const RESULTS_SHOWN = 5;
/** The part of a result that Home shows. */
const EXCERPT_CHARS = 400;
/** A run that still waits after this long did not reach its employee, so it is sent again. */
const RESEND_AFTER_MS = 4 * 60 * 1000;
const NOT_READY = "Routines are not set up on this installation yet.";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
/** The tables come with a database step that a person applies by hand, so they can be missing for a while. */
const tablesMissing = (error: unknown) => /no such table: team_routine/.test(String(error));

/** The object of the employee drops a copy of the same attempt. */
const ATTEMPT_MS = 30 * 60 * 1000;

/** Hands a run to its employee, which works in the background. */
async function dispatch(env: Env, run: RunToStart): Promise<void> {
  const response = await employeeRuntimeStub(env, run.orgId, run.employeeId).fetch("https://internal/internal/employee-runtime/surfaces/routine", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ routineId: run.routineId, runId: run.id, attempt: Math.floor(Date.now() / ATTEMPT_MS) }),
  });
  if (!response.ok) throw new Error(`routine run was not accepted: ${response.status}`);
}

export async function tickTeamRoutines(env: Env, now = Date.now()): Promise<void> {
  if (!env.AGENT_AUDIT || !env.EmployeeRuntime) return;
  try {
    const waiting = await settleOpenRuns(env, now, RESEND_AFTER_MS);
    const started = await Promise.all((await dueRoutines(env, now)).map((routine) => claimDueRun(env, routine, now)));
    const runs = [...waiting, ...started.filter((run) => run !== null)];
    for (const result of await Promise.allSettled(runs.map((run) => dispatch(env, run))))
      if (result.status === "rejected") log.warn("Routine run not sent. The next tick sends it again", { error: redactSecrets(String(result.reason)) });
  } catch (error) {
    if (!tablesMissing(error)) throw error;
  }
}

async function readBody(request: Request): Promise<unknown> {
  return request.json().catch(() => { throw new TeamRoutineError("invalid_json", 400); });
}

export async function handleTeamRoutines(request: Request, env: Env, auth: ResolvedOrgAuth): Promise<Response> {
  // An API key would let a program spend the company's AI key on a schedule.
  if (auth.principal || !auth.workspace) return json({ ok: false, error: "Open a team workspace to use routines." }, 403);
  const { workspaceId, userId, role } = auth.workspace;
  const { orgId } = auth;
  const { pathname } = new URL(request.url);
  try {
    if (TEAM_ROUTINE_RESULTS_ROUTE.test(pathname)) {
      if (request.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405);
      const [rows, employees] = await Promise.all([recentResults(env, orgId, Date.now() - RESULT_DAYS * 86_400_000), listCustomAgents(env, orgId)]);
      const names = new Map((await visibleEmployees(env, workspaceId, userId, employees)).map((employee) => [employee.id, employee.config.name]));
      const results = rows.flatMap((row): TeamRoutineResult[] => {
        const employeeName = names.get(row.employee_id);
        if (employeeName === undefined) return [];
        const run = publicRun(row);
        return [{ run: { ...run, result: run.result?.slice(0, EXCERPT_CHARS) ?? null }, routineName: row.routine_name, employeeId: row.employee_id, employeeName }];
      }).slice(0, RESULTS_SHOWN);
      return json({ ok: true, results });
    }
    const [, employeeId = "", routineId, action] = TEAM_ROUTINES_ROUTE.exec(pathname) ?? [];
    const employee = await getCustomAgentById(env, orgId, employeeId, { includeArchived: true });
    if (!employee) return json({ ok: false, error: "not_found" }, 404);
    const list = async (status = 200) =>
      json({ ok: true, routines: await listTeamRoutines(env, orgId, employeeId), canChange: role !== "member" && !employee.archivedAt } satisfies TeamRoutineList & { ok: true }, status);
    if (!routineId && request.method === "GET") return await list();

    if (role === "member") return json({ ok: false, error: "Only an owner or admin can change a routine." }, 403);
    const record = async (what: string, detail: string) =>
      audit(env, { principal: userId, tool: `team-routine.${what}`, argsHash: await sha256Hex(detail), outcome: "ok", detail: `${orgId} ${employeeId}` });
    if (!routineId) {
      if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
      if (employee.archivedAt) return json({ ok: false, error: "Restore this AI employee first." }, 409);
      const input = teamRoutineInputSchema.safeParse(await readBody(request));
      if (!input.success) return json({ ok: false, error: input.error.issues[0]?.message ?? "invalid_body" }, 400);
      const id = await createTeamRoutine(env, orgId, employeeId, userId, input.data);
      await record("create", id);
      return await list(201);
    }
    const routine = await getTeamRoutine(env, orgId, employeeId, routineId);
    if (!routine) return json({ ok: false, error: "not_found" }, 404);
    if (action === "run") {
      if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
      if (employee.archivedAt) return json({ ok: false, error: "Restore this AI employee first." }, 409);
      if (!env.EmployeeRuntime) return json({ ok: false, error: NOT_READY }, 503);
      const run = await startRunNow(env, routine);
      await record("run", run.id);
      await dispatch(env, run).catch((error: unknown) => log.warn("Routine run not sent. The next tick sends it again", { error: redactSecrets(String(error)) }));
      return await list(202);
    }
    if (request.method === "DELETE") {
      await deleteTeamRoutine(env, routine);
      await record("delete", routineId);
      return await list();
    }
    if (request.method !== "PATCH") return json({ ok: false, error: "method_not_allowed" }, 405);
    const update = teamRoutineUpdateSchema.safeParse(await readBody(request));
    if (!update.success) return json({ ok: false, error: update.error.issues[0]?.message ?? "invalid_body" }, 400);
    if (update.data.routine.enabled && employee.archivedAt) return json({ ok: false, error: "Restore this AI employee first." }, 409);
    await updateTeamRoutine(env, routine, userId, update.data.routine, update.data.expectedVersion);
    await record("update", `${routineId}:${update.data.expectedVersion}`);
    return await list();
  } catch (error) {
    if (error instanceof TeamRoutineError) return json({ ok: false, error: error.message }, error.status);
    // Before the database step there is nothing to read, and the dashboard shows no routines.
    if (tablesMissing(error)) return request.method === "GET" ? json({ ok: true, routines: [], canChange: false, results: [] }) : json({ ok: false, error: NOT_READY }, 503);
    throw error;
  }
}
