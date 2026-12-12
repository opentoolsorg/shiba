import {
  type CheckinPreferences,
  type CheckinWeekday,
  isActiveStatus,
  RUN_DEADLINE_MS,
  type RunStatus,
  type TeamWorkspaceRole,
} from "@shiba/shared";
import { flag } from "../config/flags.js";

/**
 * Pure check-in logic: slot math in the member's own time zone, selection of
 * the records that concern one member, and the digest text. No model call and
 * no I/O; the tick in checkins-tick.ts reads state and delivers.
 */

/** SHIBA_CHECKINS: nothing is sent unless the deployment sets "1". */
export function checkinsEnabled(env: unknown): boolean {
  return flag(env, "SHIBA_CHECKINS")?.trim() === "1";
}

/** A slot stays due this long after its time, so a late or retried tick still reaches it. */
export const CHECKIN_SLOT_WINDOW_MINUTES = 30;
/** "Since your last check-in" never reaches further back than this. */
export const CHECKIN_MAX_LOOKBACK_MS = 7 * 24 * 60 * 60_000;
/** First check-in (no earlier slot) looks back one day. */
export const CHECKIN_DEFAULT_LOOKBACK_MS = 24 * 60 * 60_000;
/** A balance at or below this is worth a check-in on its own. */
export const CHECKIN_LOW_CREDIT_USD = 5;
const LIST_LIMIT = 3;
/** Matches the outbox payload body bound. */
const BODY_LIMIT = 1_000;

export interface LocalClock {
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  weekday: CheckinWeekday;
  /** Minutes since local midnight. */
  minutes: number;
}

const WEEKDAYS: Record<string, CheckinWeekday> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localClock(now: number, timeZone: string): LocalClock | null {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return null;
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  const weekday = WEEKDAYS[part("weekday")];
  const hour = Number(part("hour")) % 24;
  const minute = Number(part("minute"));
  if (weekday === undefined || !Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  return { date: `${part("year")}-${part("month")}-${part("day")}`, weekday, minutes: hour * 60 + minute };
}

function clockMinutes(value: string): number {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

function withinWindow(clock: LocalClock, time: string): boolean {
  const diff = clock.minutes - clockMinutes(time);
  return diff >= 0 && diff < CHECKIN_SLOT_WINDOW_MINUTES;
}

/** The daily slot key (`YYYY-MM-DDTHH:MM`, local) due at `now`, if any. */
export function dueDailySlot(prefs: CheckinPreferences, now: number): string | null {
  if (!prefs.enabled) return null;
  const clock = localClock(now, prefs.timeZone);
  if (!clock || !prefs.weekdays.includes(clock.weekday)) return null;
  const time = [...prefs.times].sort().find((candidate) => withinWindow(clock, candidate));
  return time ? `${clock.date}T${time}` : null;
}

/** The weekly digest slot key (local date) due at `now`, if any. */
export function dueWeeklySlot(prefs: CheckinPreferences, now: number): string | null {
  if (!prefs.weeklyDigest) return null;
  const clock = localClock(now, prefs.timeZone);
  if (!clock || clock.weekday !== prefs.weeklyDay || !withinWindow(clock, prefs.weeklyTime)) return null;
  return clock.date;
}

/** Milliseconds left in the member's local day (used for "later today"). */
export function endOfLocalDay(now: number, timeZone: string): number {
  const clock = localClock(now, timeZone);
  if (!clock) return now;
  return now + (24 * 60 - clock.minutes) * 60_000 - (now % 60_000);
}

export function canSeeWorkspaceTotals(role: TeamWorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

// ---------------------------------------------------------------------------
// Source records (already read from the stores that own them)

export interface CheckinApprovalRecord {
  approvalId: string;
  threadKey?: string;
  task?: string;
  kind?: string;
  status: "pending" | "approved" | "rejected";
  createdAt: number;
  decidedAt?: number;
  decidedBy?: string;
}

export interface CheckinRunRecord {
  runId: string;
  task?: string;
  status: RunStatus;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
  queuedBy?: string;
}

/** One approval/run queue (an orchestrator store) as the reader saw it. */
export interface CheckinQueue {
  name: string;
  /** The store belongs to this member (their own dashboard or session store). */
  owned: boolean;
  approvals: CheckinApprovalRecord[];
  decided: CheckinApprovalRecord[];
  runs: CheckinRunRecord[];
}

export interface CheckinTaskRecord {
  taskId: string;
  title: string;
  status: string;
  reviewerId: string | null;
  waitingOn: string[];
}

export interface CheckinRoutineRecord {
  id: string;
  name: string;
  nextRunAt: number | null;
}

export interface CheckinCredit {
  balanceUsd: number;
  exhausted: boolean;
}

export interface CheckinSources {
  queues: CheckinQueue[];
  tasks: CheckinTaskRecord[];
  routines: CheckinRoutineRecord[];
  credit: CheckinCredit | null;
  /** Names of sources that could not be read. */
  incompleteSources: string[];
}

export interface CheckinAudience {
  userId: string;
  role: TeamWorkspaceRole;
  /** Team workspace scope (shared queue) rather than a personal one. */
  teamScope: boolean;
  /** DASHBOARD_APPROVERS membership: may decide shared approvals. */
  sharedApprover: boolean;
}

/**
 * Mirrors the dashboard decider gate in approvals-routes.ts: a member is only
 * told about approvals they can actually decide.
 */
export function approvalWaitsOn(approval: CheckinApprovalRecord, queue: CheckinQueue, audience: CheckinAudience): boolean {
  if (approval.status !== "pending") return false;
  const key = approval.threadKey ?? "";
  if (!audience.teamScope && key === audience.userId) return true;
  if (queue.owned && (key.startsWith("web:") || key.startsWith("acp:"))) return true;
  return audience.sharedApprover;
}

/** Runs from the member's own stores, or shared-store runs they queued; owners/admins see every team run. */
export function runConcerns(run: CheckinRunRecord, queue: CheckinQueue, audience: CheckinAudience): boolean {
  if (run.archivedAt !== undefined) return false;
  if (queue.owned) return true;
  if (run.queuedBy !== undefined && run.queuedBy.trim().toLowerCase() === audience.userId) return true;
  return audience.teamScope && canSeeWorkspaceTotals(audience.role);
}

export function taskWaitsOn(task: CheckinTaskRecord, userId: string): boolean {
  if (task.status === "done" || task.status === "cancelled") return false;
  if (task.status === "in-review" && task.reviewerId?.trim().toLowerCase() === userId) return true;
  return task.waitingOn.some((entry) => entry.trim().toLowerCase() === userId);
}

// ---------------------------------------------------------------------------
// Daily check-in

export interface DailyDigestInput {
  now: number;
  since: number;
  timeZone: string;
  audience: CheckinAudience;
  sources: CheckinSources;
}

export interface DigestCounts {
  approvals: number;
  finished: number;
  completed: number;
  failed: number;
  cancelled: number;
  attention: number;
  tasks: number;
  upcoming: number;
}

export interface CheckinDigest {
  title: string;
  body: string;
  counts: DigestCounts;
}

function clip(text: string | undefined, length = 80): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function localTime(at: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  } catch {
    return new Date(at).toISOString().slice(11, 16);
  }
}

function usd(value: number): string {
  return `$${Math.max(0, value).toFixed(2)}`;
}

function failed(status: RunStatus): boolean {
  return status === "error" || status === "unknown";
}

function cancelled(status: RunStatus): boolean {
  return status === "cancelled" || status === "aborted";
}

function bounded(lines: string[]): string {
  const body = lines.join("\n");
  return body.length > BODY_LIMIT ? `${body.slice(0, BODY_LIMIT - 1)}…` : body;
}

/** Build the member's check-in, or null when there is nothing worth sending. */
export function buildDailyDigest(input: DailyDigestInput): CheckinDigest | null {
  const { audience, sources, now, since } = input;
  const approvals = new Map<string, CheckinApprovalRecord>();
  const runs = new Map<string, CheckinRunRecord>();
  for (const queue of sources.queues) {
    for (const approval of queue.approvals) {
      if (approvalWaitsOn(approval, queue, audience)) approvals.set(approval.approvalId, approval);
    }
    for (const run of queue.runs) {
      if (runConcerns(run, queue, audience)) runs.set(run.runId, run);
    }
  }
  const pending = [...approvals.values()].sort((a, b) => a.createdAt - b.createdAt);
  const finished = [...runs.values()]
    .filter((run) => !isActiveStatus(run.status) && run.updatedAt > since && run.updatedAt <= now)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const stuck = [...runs.values()].filter((run) => isActiveStatus(run.status) && now - run.updatedAt >= RUN_DEADLINE_MS);
  const attention = [...finished.filter((run) => failed(run.status)), ...stuck];
  const tasks = sources.tasks.filter((task) => taskWaitsOn(task, audience.userId));
  const dayEnd = endOfLocalDay(now, input.timeZone);
  const upcoming = sources.routines
    .filter((routine): routine is CheckinRoutineRecord & { nextRunAt: number } =>
      routine.nextRunAt !== null && routine.nextRunAt > now && routine.nextRunAt <= dayEnd)
    .sort((a, b) => a.nextRunAt - b.nextRunAt);
  const counts: DigestCounts = {
    approvals: pending.length,
    finished: finished.length,
    completed: finished.filter((run) => run.status === "completed").length,
    failed: finished.filter((run) => failed(run.status)).length,
    cancelled: finished.filter((run) => cancelled(run.status)).length,
    attention: attention.length,
    tasks: tasks.length,
    upcoming: upcoming.length,
  };
  const credit = canSeeWorkspaceTotals(audience.role) ? sources.credit : null;
  const creditNotable = credit !== null && (credit.exhausted || credit.balanceUsd <= CHECKIN_LOW_CREDIT_USD);
  const hasNews = pending.length + finished.length + attention.length + tasks.length + upcoming.length > 0;
  if (!hasNews && !creditNotable) return null;

  const lines: string[] = [];
  if (pending.length > 0) {
    lines.push(`Waiting on your approval: ${plural(pending.length, "request")}.`);
    for (const approval of pending.slice(0, LIST_LIMIT)) lines.push(`- ${clip(approval.task) || `${approval.kind ?? "run"} approval`}`);
  }
  if (finished.length > 0) {
    const outcome = [
      counts.completed ? `${counts.completed} completed` : "",
      counts.failed ? `${counts.failed} failed` : "",
      counts.cancelled ? `${counts.cancelled} cancelled` : "",
    ].filter(Boolean).join(", ");
    lines.push(`Finished since your last check-in: ${plural(finished.length, "run")} (${outcome}).`);
    for (const run of finished.slice(0, LIST_LIMIT)) lines.push(`- ${run.status}: ${clip(run.task) || run.runId}`);
  }
  if (attention.length > 0) {
    lines.push(`Needs a look: ${plural(attention.length, "run")} failed or stopped making progress.`);
    for (const run of stuck.slice(0, LIST_LIMIT)) lines.push(`- no progress: ${clip(run.task) || run.runId}`);
  }
  if (tasks.length > 0) {
    lines.push(`Tasks waiting on you: ${tasks.length}.`);
    for (const task of tasks.slice(0, LIST_LIMIT)) lines.push(`- ${clip(task.title)}`);
  }
  if (upcoming.length > 0) {
    lines.push(`Scheduled later today: ${plural(upcoming.length, "automation")}.`);
    for (const routine of upcoming.slice(0, LIST_LIMIT)) lines.push(`- ${localTime(routine.nextRunAt, input.timeZone)} ${clip(routine.name, 60)}`);
  }
  if (credit !== null) {
    lines.push(credit.exhausted
      ? "Workspace credits are used up; new runs stop until credits are added."
      : `Workspace credits: ${usd(credit.balanceUsd)} left${creditNotable ? " (running low)" : ""}.`);
  }
  if (sources.incompleteSources.length > 0) {
    lines.push(`Some sources could not be read (${sources.incompleteSources.join(", ")}); this check-in may be incomplete.`);
  }
  const summary = [
    pending.length ? plural(pending.length, "approval") : "",
    finished.length ? `${plural(finished.length, "run")} finished` : "",
    attention.length ? `${attention.length} need a look` : "",
    tasks.length ? plural(tasks.length, "task") : "",
  ].filter(Boolean);
  const title = summary.length > 0
    ? `Shiba check-in: ${summary.join(", ")}`
    : upcoming.length > 0 ? `Shiba check-in: ${plural(upcoming.length, "automation")} later today` : "Shiba check-in: credits need attention";
  return { title: clip(title, 160), body: bounded(lines), counts };
}

// ---------------------------------------------------------------------------
// Weekly owner/admin digest

export interface WeeklyDigestInput {
  now: number;
  audience: CheckinAudience;
  sources: CheckinSources;
  minutesSavedPerRun: number;
  assumptionIsDefault: boolean;
  /** Most decided approvals a queue retains; a full queue may hide older decisions. */
  decidedRetentionLimit: number;
}

export interface WeeklyDigest {
  title: string;
  body: string;
  runsCompleted: number;
  approvalsDecided: number;
  medianApproveMs: number | null;
  estimatedHoursSaved: number;
}

export const WEEK_MS = 7 * 24 * 60 * 60_000;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  return `${Math.round(hours / 24)} days`;
}

/** Build the weekly digest, or null when the week had no completed runs and no decisions. */
export function buildWeeklyDigest(input: WeeklyDigestInput): WeeklyDigest | null {
  const { audience, sources, now } = input;
  const start = now - WEEK_MS;
  const runs = new Map<string, CheckinRunRecord>();
  const decided = new Map<string, CheckinApprovalRecord>();
  let retentionFull = false;
  for (const queue of sources.queues) {
    for (const run of queue.runs) {
      // Archiving hides a run from lists; it still counts toward the week's totals.
      if (queue.owned || audience.teamScope || run.queuedBy?.trim().toLowerCase() === audience.userId) runs.set(run.runId, run);
    }
    if (queue.decided.length >= input.decidedRetentionLimit) retentionFull = true;
    for (const approval of queue.decided) {
      const mine = queue.owned || audience.teamScope || approval.decidedBy?.trim().toLowerCase() === audience.userId;
      if (mine && approval.decidedAt !== undefined && approval.decidedAt > start && approval.decidedAt <= now) {
        decided.set(approval.approvalId, approval);
      }
    }
  }
  const completed = [...runs.values()].filter((run) => run.status === "completed" && run.updatedAt > start && run.updatedAt <= now);
  const decisions = [...decided.values()];
  if (completed.length === 0 && decisions.length === 0) return null;
  const approved = decisions.filter((approval) => approval.status === "approved");
  const rejected = decisions.length - approved.length;
  const medianApproveMs = median(approved.map((approval) => Math.max(0, (approval.decidedAt ?? approval.createdAt) - approval.createdAt)));
  const minutesSavedPerRun = Math.max(0, Math.round(input.minutesSavedPerRun));
  const estimatedHoursSaved = Math.round((completed.length * minutesSavedPerRun) / 6) / 10;
  const lines = [
    `Runs completed: ${completed.length}.`,
    `Approvals decided: ${decisions.length} (${approved.length} approved, ${rejected} rejected).`,
    medianApproveMs === null ? "Median time to approve: no approvals this week." : `Median time to approve: ${formatDuration(medianApproveMs)}.`,
    `Estimated time saved: about ${estimatedHoursSaved} h. This is an estimate: ${plural(completed.length, "completed run")} × ${minutesSavedPerRun} min per run, ${input.assumptionIsDefault ? "the default assumption" : "your workspace's assumption"}. Owners and admins can change it in Settings → Notifications.`,
  ];
  if (retentionFull) lines.push("Approval figures cover only the most recent decisions Shiba keeps per approval queue.");
  if (sources.incompleteSources.length > 0) lines.push(`Some sources could not be read (${sources.incompleteSources.join(", ")}); figures may be low.`);
  return {
    title: `Shiba weekly digest: ${plural(completed.length, "run")} completed, ${plural(decisions.length, "approval")} decided`,
    body: bounded(lines),
    runsCompleted: completed.length,
    approvalsDecided: decisions.length,
    medianApproveMs,
    estimatedHoursSaved,
  };
}
