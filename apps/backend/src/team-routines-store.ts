/** D1 rows of team routines and their runs. */
import {
  TEAM_ROUTINES_PER_EMPLOYEE,
  TEAM_ROUTINES_PER_TEAM,
  type TeamRoutine,
  type TeamRoutineInput,
  type TeamRoutineRun,
  type TeamRoutineRunStatus,
} from "@shiba/shared";
import type { AuditEnv } from "./audit.js";
import { randomHex } from "./mailbox-store.js";

const KEEP_RUNS = 30;
const SHOW_RUNS = 5;
/** One stored result. A longer answer is cut, and its last line says so. */
export const ROUTINE_RESULT_MAX_CHARS = 20_000;
/** A run that waits or works longer than this has no live work any more. */
const QUEUED_LIMIT_MS = 2 * 60 * 60 * 1000;
const RUNNING_LIMIT_MS = 60 * 60 * 1000;
const STOPPED = "This run stopped before it finished. Press Run now to start it again.";
const NOT_STARTED = "This run could not start. Press Run now to start it again.";
/** Work that has no end yet. */
const OPEN = "status IN ('queued','running')";

export class TeamRoutineError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "TeamRoutineError";
  }
}

export interface TeamRoutineRow {
  id: string;
  org_id: string;
  employee_id: string;
  name: string;
  prompt: string;
  mode: TeamRoutineInput["mode"];
  hour: number;
  minute: number;
  weekday: number | null;
  timezone: string;
  enabled: number;
  paused_reason: string | null;
  next_run_at: number | null;
  owner_id: string;
  version: number;
}

export interface TeamRoutineRunRow {
  id: string;
  routine_id: string;
  org_id: string;
  employee_id: string;
  scheduled_for: number;
  status: TeamRoutineRunStatus;
  result: string | null;
  error: string | null;
  updated_at: number;
}

type Schedule = Pick<TeamRoutineInput, "mode" | "hour" | "minute" | "weekday" | "timezone">;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The next start after `from`, in the routine's own time zone. When the clocks go
 * back, a time that comes twice counts once. When they go forward, a time that
 * does not exist that day moves by the same hour.
 */
export function nextRoutineRun({ mode, hour, minute, weekday, timezone }: Schedule, from: number): number {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  /** What a clock in this zone shows, as if it were UTC. */
  const clock = (at: number) => {
    const part = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute);
  };
  /** The offset of the zone, on a full minute. */
  const offset = (at: number) => clock(at) - Math.floor(at / 60_000) * 60_000;
  const today = Math.floor(clock(from) / DAY_MS) * DAY_MS;
  for (let day = today; day <= today + 8 * DAY_MS; day += DAY_MS) {
    const name = new Date(day).getUTCDay();
    if (mode === "weekly" ? name !== weekday : mode === "weekdays" && (name === 0 || name === 6)) continue;
    const wanted = day + hour * HOUR_MS + minute * 60_000;
    const before = wanted - offset(wanted - DAY_MS), after = wanted - offset(wanted + DAY_MS);
    const start = clock(before) !== wanted && clock(after) === wanted ? after : before;
    if (start > from) return start;
  }
  throw new Error("A routine has no next start.");
}

export const publicRun = (row: TeamRoutineRunRow): TeamRoutineRun => ({
  id: row.id,
  status: row.status,
  scheduledFor: row.scheduled_for,
  finishedAt: row.status === "ready" || row.status === "failed" ? row.updated_at : null,
  result: row.result,
  error: row.error,
});

const publicRoutine = (row: TeamRoutineRow, runs: TeamRoutineRunRow[]): TeamRoutine => ({
  id: row.id,
  employeeId: row.employee_id,
  version: row.version,
  name: row.name,
  prompt: row.prompt,
  mode: row.mode,
  hour: row.hour,
  minute: row.minute,
  weekday: row.weekday,
  timezone: row.timezone,
  enabled: row.enabled === 1,
  nextRunAt: row.next_run_at,
  pausedReason: row.paused_reason,
  runs: runs.map(publicRun),
});

export async function getTeamRoutine(env: AuditEnv, orgId: string, employeeId: string, id: string): Promise<TeamRoutineRow | null> {
  return env.AGENT_AUDIT.prepare("SELECT * FROM team_routines WHERE id=? AND org_id=? AND employee_id=?").bind(id, orgId, employeeId).first<TeamRoutineRow>();
}

export async function listTeamRoutines(env: AuditEnv, orgId: string, employeeId: string): Promise<TeamRoutine[]> {
  const [routines, runs] = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare("SELECT * FROM team_routines WHERE org_id=? AND employee_id=? ORDER BY created_at").bind(orgId, employeeId),
    env.AGENT_AUDIT.prepare(
      `SELECT * FROM (SELECT r.*, ROW_NUMBER() OVER (PARTITION BY routine_id ORDER BY created_at DESC) AS place
         FROM team_routine_runs r WHERE org_id=? AND employee_id=?) WHERE place<=? ORDER BY created_at DESC`,
    ).bind(orgId, employeeId, SHOW_RUNS),
  ]);
  const all = (runs?.results ?? []) as TeamRoutineRunRow[];
  return ((routines?.results ?? []) as TeamRoutineRow[]).map((row) => publicRoutine(row, all.filter((run) => run.routine_id === row.id)));
}

const savedValues = (input: TeamRoutineInput, nextRunAt: number) =>
  [input.name, input.prompt, input.mode, input.hour, input.minute, input.weekday, input.timezone, input.enabled ? 1 : 0, input.enabled ? nextRunAt : null] as const;

/** The limits are part of the insert, so two requests at the same time cannot pass them together. */
export async function createTeamRoutine(env: AuditEnv, orgId: string, employeeId: string, ownerId: string, input: TeamRoutineInput, now = Date.now()): Promise<string> {
  const id = `rtn_${randomHex(12)}`;
  const saved = await env.AGENT_AUDIT.prepare(
    `INSERT INTO team_routines (id,org_id,employee_id,name,prompt,mode,hour,minute,weekday,timezone,enabled,next_run_at,owner_id,created_at,updated_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
     WHERE (SELECT COUNT(*) FROM team_routines WHERE org_id=?)<? AND (SELECT COUNT(*) FROM team_routines WHERE org_id=? AND employee_id=?)<?`,
  ).bind(id, orgId, employeeId, ...savedValues(input, nextRoutineRun(input, now)), ownerId, now, now, orgId, TEAM_ROUTINES_PER_TEAM, orgId, employeeId, TEAM_ROUTINES_PER_EMPLOYEE).run();
  if (saved.meta.changes !== 1)
    throw new TeamRoutineError(`An AI employee can have ${TEAM_ROUTINES_PER_EMPLOYEE} routines, and a workspace ${TEAM_ROUTINES_PER_TEAM}. Delete one first.`, 409);
  return id;
}

/** The person who saves a routine is responsible for it from then on. */
export async function updateTeamRoutine(env: AuditEnv, row: TeamRoutineRow, ownerId: string, input: TeamRoutineInput, expectedVersion: number, now = Date.now()): Promise<void> {
  // A start that is due now stays due when a person changes only the words.
  const sameTime = (["mode", "hour", "minute", "weekday", "timezone"] as const).every((field) => row[field] === input[field]);
  const next = row.enabled === 1 && row.next_run_at !== null && sameTime ? row.next_run_at : nextRoutineRun(input, now);
  const saved = await env.AGENT_AUDIT.prepare(
    `UPDATE team_routines SET name=?,prompt=?,mode=?,hour=?,minute=?,weekday=?,timezone=?,enabled=?,next_run_at=?,paused_reason=NULL,owner_id=?,version=version+1,updated_at=?
     WHERE id=? AND org_id=? AND version=?`,
  ).bind(...savedValues(input, next), ownerId, now, row.id, row.org_id, expectedVersion).run();
  if (saved.meta.changes !== 1) throw new TeamRoutineError("Another person changed this routine. Load it again.", 409);
}

export async function deleteTeamRoutine(env: AuditEnv, row: TeamRoutineRow): Promise<void> {
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare("DELETE FROM team_routine_runs WHERE routine_id=? AND org_id=?").bind(row.id, row.org_id),
    env.AGENT_AUDIT.prepare("DELETE FROM team_routines WHERE id=? AND org_id=?").bind(row.id, row.org_id),
  ]);
}

/** The tables come with a database step that a person applies by hand, so they can be missing for a while. */
export const tablesMissing = (error: unknown) => /no such table: team_routine/.test(String(error));

export async function deleteRoutinesOfEmployee(env: AuditEnv, orgId: string, employeeId: string): Promise<void> {
  try {
    await env.AGENT_AUDIT.batch(["team_routine_runs", "team_routines"].map((table) =>
      env.AGENT_AUDIT.prepare(`DELETE FROM ${table} WHERE org_id=? AND employee_id=?`).bind(orgId, employeeId)));
  } catch (error) {
    if (!tablesMissing(error)) throw error;
  }
}

/** Turns off the version that was checked. A version that a person saved in the meantime stays on. */
export async function pauseTeamRoutine(env: AuditEnv, row: TeamRoutineRow, reason: string, now = Date.now()): Promise<void> {
  await env.AGENT_AUDIT.prepare("UPDATE team_routines SET enabled=0,next_run_at=NULL,paused_reason=?,version=version+1,updated_at=? WHERE id=? AND version=?").bind(reason, now, row.id, row.version).run();
}

export interface RunToStart { id: string; routineId: string; orgId: string; employeeId: string }

/**
 * Takes a due routine: one run for the planned time, and the next planned time. Returns null when another scheduler
 * was first, or when a person pressed Run now a moment ago. That start stays due until the open run has an end.
 */
export async function claimDueRun(env: AuditEnv, row: TeamRoutineRow, now: number): Promise<RunToStart | null> {
  const id = `rrn_${randomHex(12)}`;
  const next = nextRoutineRun(row, now);
  const [inserted] = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `INSERT OR IGNORE INTO team_routine_runs (id,routine_id,org_id,employee_id,scheduled_for,status,created_at,updated_at)
       SELECT ?,id,org_id,employee_id,next_run_at,'queued',?,? FROM team_routines t WHERE id=? AND enabled=1 AND next_run_at=? AND version=?
         AND NOT EXISTS (SELECT 1 FROM team_routine_runs WHERE routine_id=t.id AND ${OPEN})`,
    ).bind(id, now, now, row.id, row.next_run_at, row.version),
    env.AGENT_AUDIT.prepare(
      `UPDATE team_routines SET next_run_at=? WHERE id=? AND enabled=1 AND next_run_at=? AND version=?
         AND EXISTS (SELECT 1 FROM team_routine_runs WHERE routine_id=team_routines.id AND scheduled_for=team_routines.next_run_at)`,
    ).bind(next, row.id, row.next_run_at, row.version),
  ]);
  return inserted?.meta.changes === 1 ? { id, routineId: row.id, orgId: row.org_id, employeeId: row.employee_id } : null;
}

/** "Run now". One run of a routine at a time. */
export async function startRunNow(env: AuditEnv, row: TeamRoutineRow, now = Date.now()): Promise<RunToStart> {
  const id = `rrn_${randomHex(12)}`;
  const saved = await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO team_routine_runs (id,routine_id,org_id,employee_id,scheduled_for,status,created_at,updated_at)
     SELECT ?,id,org_id,employee_id,?,'queued',?,? FROM team_routines t WHERE id=? AND org_id=?
       AND NOT EXISTS (SELECT 1 FROM team_routine_runs WHERE routine_id=t.id AND ${OPEN})`,
  ).bind(id, now, now, now, row.id, row.org_id).run();
  if (saved.meta.changes !== 1) throw new TeamRoutineError("This routine is running now. Wait for its result.", 409);
  return { id, routineId: row.id, orgId: row.org_id, employeeId: row.employee_id };
}

export async function dueRoutines(env: AuditEnv, now: number): Promise<TeamRoutineRow[]> {
  const rows = await env.AGENT_AUDIT.prepare("SELECT * FROM team_routines WHERE enabled=1 AND next_run_at<=? ORDER BY next_run_at LIMIT 100").bind(now).all<TeamRoutineRow>();
  return rows.results ?? [];
}

/**
 * Closes runs that have no live work, and returns the ones that still wait for their employee.
 * An employee has at most five open runs and works at most 14 minutes on each, so a run that
 * waits for its turn starts long before the limit.
 */
export async function settleOpenRuns(env: AuditEnv, now: number, resendAfterMs: number): Promise<RunToStart[]> {
  const [, , waiting] = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      "UPDATE team_routine_runs SET status='failed',error=CASE status WHEN 'queued' THEN ? ELSE ? END,updated_at=? WHERE (status='queued' AND updated_at<?) OR (status='running' AND updated_at<?)",
    ).bind(NOT_STARTED, STOPPED, now, now - QUEUED_LIMIT_MS, now - RUNNING_LIMIT_MS),
    dropOldRuns(env, "routine_id IN (SELECT routine_id FROM team_routine_runs WHERE status='failed' AND updated_at=?)", now),
    env.AGENT_AUDIT.prepare(
      "SELECT id,routine_id AS routineId,org_id AS orgId,employee_id AS employeeId FROM team_routine_runs WHERE status='queued' AND updated_at<=? ORDER BY updated_at LIMIT 100",
    ).bind(now - resendAfterMs),
  ]);
  return (waiting?.results ?? []) as unknown as RunToStart[];
}

/** The run and its routine, while the run still waits to start. */
export async function readQueuedRun(env: AuditEnv, runId: string): Promise<{ run: TeamRoutineRunRow; routine: TeamRoutineRow } | null> {
  const run = await env.AGENT_AUDIT.prepare("SELECT * FROM team_routine_runs WHERE id=? AND status='queued'").bind(runId).first<TeamRoutineRunRow>();
  const routine = run ? await getTeamRoutine(env, run.org_id, run.employee_id, run.routine_id) : null;
  return run && routine ? { run, routine } : null;
}

/** False when the run is gone, because a person deleted the routine a moment ago. */
export async function markRunStarted(env: AuditEnv, runId: string, now = Date.now()): Promise<boolean> {
  const saved = await env.AGENT_AUDIT.prepare("UPDATE team_routine_runs SET status='running',updated_at=? WHERE id=? AND status='queued'").bind(now, runId).run();
  return saved.meta.changes === 1;
}

/** Keeps the newest runs of each routine that `which` names. */
const dropOldRuns = (env: AuditEnv, which: string, value: string | number) => env.AGENT_AUDIT.prepare(
  `DELETE FROM team_routine_runs WHERE status IN ('ready','failed') AND id IN (
     SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY routine_id ORDER BY created_at DESC) AS place FROM team_routine_runs WHERE ${which}) WHERE place>?)`,
).bind(value, KEEP_RUNS);

/** Saves the end of a run once. A run that has an end keeps it. */
export async function finishRun(env: AuditEnv, runId: string, end: { result: string } | { error: string }, now = Date.now()): Promise<void> {
  const text = "result" in end ? end.result : end.error;
  const kept = text.length > ROUTINE_RESULT_MAX_CHARS ? `${text.slice(0, ROUTINE_RESULT_MAX_CHARS)}\n\n(The answer was longer. This is its first part.)` : text;
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(`UPDATE team_routine_runs SET status=?,${"result" in end ? "result" : "error"}=?,updated_at=? WHERE id=? AND ${OPEN}`)
      .bind("result" in end ? "ready" : "failed", kept, now, runId),
    dropOldRuns(env, "routine_id=(SELECT routine_id FROM team_routine_runs WHERE id=?)", runId),
  ]);
}

/** The newest finished run of each routine of a team, before the reader's access is checked. */
export async function recentResults(env: AuditEnv, orgId: string, since: number): Promise<(TeamRoutineRunRow & { routine_name: string })[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT r.*,t.name AS routine_name,MAX(r.created_at) FROM team_routine_runs r JOIN team_routines t ON t.id=r.routine_id
     WHERE r.org_id=? AND r.updated_at>? AND r.status IN ('ready','failed') GROUP BY r.routine_id ORDER BY r.updated_at DESC`,
  ).bind(orgId, since).all<TeamRoutineRunRow & { routine_name: string }>();
  return rows.results ?? [];
}
