/**
 * Automation trigger engine (PLAN T18).
 *
 * Trigger model: 1–20 triggers OR'd together, at most one run per event.
 * An automation holds `{id, prompt, triggers[], repoUrl, enabled, runAs,
 * lastTriggeredAt, runCount}`. The `Automations` Durable Object owns these
 * records; Worker `scheduled()` fans out due schedules via {@link collectDueSchedules}.
 *
 * Trigger kinds:
 * - schedule — five-field cron, floor of one run per 5 minutes.
 *   Missed occurrences coalesce into one run, never a backlog.
 * - github — matched against the existing `/api/github/webhook` event
 *   (PR opened/pushed/merged, comments, reviews, labels, check runs).
 * - slack — matched against the P3 events endpoint; reuses burst grouping
 *   upstream, so this layer only applies channel/author/text conditions.
 * - webhook — `POST /api/automations/{id}/trigger` with a per-automation
 *   secret. The secret is returned once on create and never again.
 * - manual — on demand from the dashboard button or Slack command.
 *
 * Pure and dependency-free (WebCrypto + Date only) so it runs in the
 * Worker, in Vitest, and anywhere else without modification.
 */
import { InputError, parseGitHubRepoUrl } from "./security.js";
import { parseRoutineWatch, type RoutineWatch, type RoutineWatchState } from "./routine-watch.js";
import { executionTargetSchema, type DryRunBlockedAction, type ExecutionTarget, type RoutineDeliveryReceipt, type RoutineDeliveryTarget } from "@shiba/shared";
import { postSystemOne, readNoulAnswer, type TypeSafeFetch } from "./typesafe.js";

/** Minimum gap between two schedule firings, in minutes. */
export const SCHEDULE_FLOOR_MINUTES = 5;

/** Worker-level cron tick that drives the scheduled() fan-out. */
export const AUTOMATION_CRON_TICK = "*/5 * * * *";

/**
 * T19: an optional plain-language condition checked by a cheap model before
 * the run starts. Exact filters cannot express "only when it's actually a bug
 * report"; this can.
 */
export interface TriggerBase {
  runWhen?: string;
}

export interface ScheduleTrigger extends TriggerBase {
  kind: "schedule";
  /** Five-field cron (`minute hour dom month dow`). 5-minute floor enforced. */
  cron: string;
  /** IANA timezone for cron evaluation. Defaults to UTC. */
  timezone?: string;
  /** Optional friendly schedule (daily/weekly/monthly/interval). */
  structured?: import("./automation-schedules.js").StructuredSchedule;
  /** Optional read-only watch checked before a scheduled model wake. */
  watch?: RoutineWatch;
}

export interface GitHubTrigger extends TriggerBase {
  kind: "github";
  /** e.g. `"pull_request:opened"`, `"push"`. Bare names match any action. */
  events: string[];
  /** Optional conditions — absent/empty means unconstrained. */
  repos?: string[];
  branches?: string[];
  authors?: string[];
  labels?: string[];
}

export interface SlackTrigger extends TriggerBase {
  kind: "slack";
  channels?: string[];
  authors?: string[];
  /** Case-insensitive substrings; any one matching fires. */
  textContains?: string[];
  /**
   * One run per burst: matched Slack events within this window of the
   * previous firing are suppressed. Seconds, clamped 1–300 (default 10).
   */
  burstWindowSeconds?: number;
}

export interface WebhookTrigger extends TriggerBase {
  kind: "webhook";
  /**
   * Coalesce rapid webhook deliveries into one run (seconds, 1–300).
   * The Automations DO flushes the batch on the next cron tick after the window.
   */
  batchWindowSeconds?: number;
  /** When true, emit WS09 outbound `automation.finished` after a terminal run. */
  terminalWebhook?: boolean;
}

export interface LinearTrigger extends TriggerBase {
  kind: "linear";
  /** Linear team keys (e.g. ENG). Empty = any team. */
  teams?: string[];
  /** Agent session actions that may fire. */
  actions?: ("created" | "prompted")[];
}

export interface ManualTrigger extends TriggerBase {
  kind: "manual";
}

export type AutomationTrigger =
  | ScheduleTrigger
  | GitHubTrigger
  | SlackTrigger
  | WebhookTrigger
  | LinearTrigger
  | ManualTrigger;

export interface Automation {
  id: string;
  prompt: string;
  name?: string;
  skipWhilePending?: boolean;
  repoUrl: string;
  /** Absent on legacy repo automations; frozen target for new scheduling paths. */
  executionTarget?: ExecutionTarget;
  triggers: AutomationTrigger[];
  enabled: boolean;
  runAs?: string;
  /** Set only when a webhook trigger exists. Never re-issued — see createAutomation. */
  webhookSecret?: string;
  hookSecret?: { keyId: string; cipher: string };
  chargedHookCommands?: string[];
  lastTriggeredAt?: number;
  /** Per schedule-trigger last fire (key `t{index}`), so multiple crons do not block each other. */
  scheduleFiredAt?: Record<string, number>;
  runCount: number;
  /** Legacy stored preference. Every execution still requires human approval. */
  unattended?: boolean;
  unattendedRepos?: string[];
  /** T20 run budget. Defaults to {@link DEFAULT_DAILY_RUN_LIMIT}. */
  dailyRunLimit?: number;
  /** Runs charged against the current UTC day, with that day's start. */
  runsToday?: number;
  runDayStartedAt?: number;
  /** T19: the most recent gate refusal, kept so a skip is never silent. */
  lastSkip?: { at: number; reason: string };
  /**
   * Mission flag: a standing goal evaluated on a cadence rather than a
   * one-off trigger. The `run_when` gate carries the goal's exit criteria —
   * each firing re-queues work only while the goal is still unsatisfied.
   */
  mission?: boolean;
  /** Org custom agent id — resolved at queue time like dashboard intake. */
  customAgentId?: string;
  /** Profile snapshot reviewed when the recurring task was configured. */
  customAgentPin?: { id: string; orgId: string; version: number; configSha256: string };
  /** Immutable reviewed skill text snapshots. Never fetched or updated at dispatch. */
  skillPins?: ReviewedSkillPin[];
  /** Bounded occurrence history for reload/recovery. */
  occurrences?: ScheduleOccurrence[];
  /** Refused writes from recent test runs, newest last. Never executed. */
  testRunBlocked?: DryRunBlockedAction[];
  /** Per schedule-trigger watch state (`t{triggerIndex}`), including baselines and failures. */
  watchStates?: Record<string, RoutineWatchState>;
  /** Emit outbound WS09 `automation.finished` when the run reaches a terminal state. */
  terminalWebhook?: boolean;
  /**
   * Where a completed scheduled run's report is posted after its approved run.
   * Set only through the verified delivery route; never part of create input.
   */
  delivery?: RoutineDeliveryTarget[];
  /** Member whose own access verified the external delivery targets. */
  deliveryOwner?: string;
  /** Recent delivery outcomes, newest last. */
  deliveryReceipts?: RoutineDeliveryReceipt[];
}

export interface ReviewedSkillPin {
  id: string;
  version: string;
  source: string;
  instructions: string;
  sha256: string;
  enabled: boolean;
}

/** Hash the entire reviewed identity and snapshot so source/version edits cannot keep a stale digest. */
export async function reviewedSkillPinSha256(pin: Pick<ReviewedSkillPin, "id" | "version" | "source" | "instructions">): Promise<string> {
  const canonical = JSON.stringify([pin.id, pin.version, pin.source, pin.instructions]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface ScheduleOccurrence {
  id: string;
  scheduledAt: number;
  commandId: string;
  status: "queued" | "queue-unknown" | "rejected" | "approved" | "running" | "completed" | "error" | "aborted" | "cancelled" | "expired" | "unknown";
  outcome: "approval-pending" | "queue-outcome-unknown" | "not-queued" | "approved" | "rejected" | "running" | "completed" | "error" | "aborted" | "cancelled" | "expired" | "unknown";
  approvalId?: string;
  runId?: string;
  updatedAt: number;
}

export const AUTOMATION_OCCURRENCE_HISTORY_LIMIT = 64;

/** True unless a queue error proves that no approval was saved. */
export function queueOutcomeUnknown(error: unknown): boolean {
  const mark = (error ?? {}) as { retryable?: unknown; notQueued?: unknown };
  return mark.retryable !== false && mark.notQueued !== true;
}

export interface GitHubAutomationEvent {
  /** Webhook name: `pull_request`, `push`, `issues`, `issue_comment`, … */
  event: string;
  action?: string;
  /** `owner/repo`. */
  repo?: string;
  branch?: string;
  author?: string;
  labels?: string[];
  /** `x-github-delivery` header value — the command-receipt key (T41). */
  deliveryId?: string;
  /** pull_request head SHA — the review lane pins the run to this commit. */
  headSha?: string;
  /** Diff reference the reviewer fetches (`pull_request.diff_url` or the .diff URL). */
  diffRef?: string;
  /** pull_request number for the review lane's thread key. */
  pullNumber?: number;
}

export interface SlackAutomationEvent {
  channel?: string;
  author?: string;
  text?: string;
  /** Slack envelope `event_id` — the command-receipt key (T41). */
  eventId?: string;
}

export interface LinearAutomationEvent {
  action: string;
  teamKey?: string;
  sessionId?: string;
}

export type AutomationMatchEvent =
  | { kind: "hook"; deliveryId: string; body: string }
  | ({ kind: "github" } & GitHubAutomationEvent)
  | ({ kind: "slack" } & SlackAutomationEvent)
  | ({ kind: "linear" } & LinearAutomationEvent)
  | { kind: "webhook"; secret: string; batchedBodies?: string[] }
  | { kind: "schedule"; nowMs: number; watches?: Record<string, { kind: "url"; url: string; output: string; outputHash: string; bytes: number; attempts: number }> }
  | { kind: "manual" };

export interface MatchedTrigger {
  triggerIndex: number;
  trigger: AutomationTrigger;
  /** Concrete UTC minute selected from the timezone-aware scheduler window. */
  scheduleOccurrenceMs?: number;
}

// ---------------------------------------------------------------------------
// Cron
// ---------------------------------------------------------------------------

const CRON_RANGES = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day of month
  { min: 1, max: 12 }, // month
  { min: 0, max: 7 }, // day of week (7 is Sunday, normalized to 0)
] as const;

const MONTH_NAMES: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const DOW_NAMES: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

interface ParsedCron {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domStar: boolean;
  dowStar: boolean;
}

function parseCronValue(
  token: string,
  min: number,
  max: number,
  names: Record<string, number>,
  isDow: boolean,
): number | null {
  const key = token.toLowerCase();
  if (key in names) {
    return names[key] ?? null;
  }
  if (!/^\d+$/.test(token)) {
    return null;
  }
  const value = Number(token);
  if (!Number.isInteger(value) || value < min || value > max) {
    return null;
  }
  // Normalize Sunday 7 → 0 so sets compare cleanly.
  if (isDow && value === 7) {
    return 0;
  }
  return value;
}

function parseCronField(
  field: string,
  min: number,
  max: number,
  names: Record<string, number>,
  isDow: boolean,
): Set<number> | null {
  const values = new Set<number>();
  const parts = field.split(",");
  if (parts.length === 0) {
    return null;
  }
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (part === "") {
      return null;
    }
    const slash = part.split("/");
    if (slash.length > 2) {
      return null;
    }
    const base = slash[0] ?? "";
    let step = 1;
    if (slash.length === 2) {
      const stepText = slash[1] ?? "";
      if (!/^\d+$/.test(stepText)) {
        return null;
      }
      step = Number(stepText);
      if (!Number.isInteger(step) || step < 1 || step > max) {
        return null;
      }
    }
    let start: number;
    let end: number;
    if (base === "*") {
      start = min;
      end = max === 7 && isDow ? 6 : max;
    } else if (base.includes("-")) {
      const bounds = base.split("-");
      if (bounds.length !== 2) {
        return null;
      }
      const low = parseCronValue((bounds[0] ?? "").trim(), min, max, names, isDow);
      const high = parseCronValue((bounds[1] ?? "").trim(), min, max, names, isDow);
      if (low === null || high === null || low > high) {
        return null;
      }
      start = low;
      end = high;
    } else {
      const single = parseCronValue(base, min, max, names, isDow);
      if (single === null) {
        return null;
      }
      start = single;
      end = single;
    }
    for (let value = start; value <= end; value += step) {
      values.add(value);
    }
  }
  return values.size === 0 ? null : values;
}

function parseCron(expr: string): ParsedCron | null {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    return null;
  }
  const [minuteText, hourText, domText, monthText, dowText] = fields as [
    string, string, string, string, string,
  ];
  const minute = parseCronField(minuteText, CRON_RANGES[0].min, CRON_RANGES[0].max, {}, false);
  const hour = parseCronField(hourText, CRON_RANGES[1].min, CRON_RANGES[1].max, {}, false);
  const dom = parseCronField(domText, CRON_RANGES[2].min, CRON_RANGES[2].max, {}, false);
  const month = parseCronField(monthText, CRON_RANGES[3].min, CRON_RANGES[3].max, MONTH_NAMES, false);
  const dow = parseCronField(dowText, CRON_RANGES[4].min, CRON_RANGES[4].max, DOW_NAMES, true);
  if (!minute || !hour || !dom || !month || !dow) {
    return null;
  }
  return { minute, hour, dom, month, dow, domStar: domText === "*", dowStar: dowText === "*" };
}

/** Smallest gap in minutes between consecutive minute-field firings (wraps the hour). */
function minuteFieldGap(minutes: Set<number>): number {
  const sorted = [...minutes].sort((a, b) => a - b);
  if (sorted.length <= 1) {
    return 60;
  }
  let gap = 60;
  for (let i = 1; i < sorted.length; i++) {
    gap = Math.min(gap, (sorted[i] ?? 0) - (sorted[i - 1] ?? 0));
  }
  gap = Math.min(gap, (sorted[0] ?? 0) + 60 - (sorted[sorted.length - 1] ?? 0));
  return gap;
}

/**
 * Five-field cron, with the 5-minute floor enforced on the minute field:
 * `* * * * *` and `*\/2 * * * *` are rejected because they would fire more
 * often than the platform tick that drives them.
 */
export function validateCron(expr: string): boolean {
  const parsed = parseCron(expr);
  if (!parsed) {
    return false;
  }
  return minuteFieldGap(parsed.minute) >= SCHEDULE_FLOOR_MINUTES;
}

export function isValidAutomationTimeZone(timeZone: string): boolean {
  if (!timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

function matchesCron(parsed: ParsedCron, date: Date): boolean {
  if (!parsed.minute.has(date.getUTCMinutes())) {
    return false;
  }
  if (!parsed.hour.has(date.getUTCHours())) {
    return false;
  }
  if (!parsed.month.has(date.getUTCMonth() + 1)) {
    return false;
  }
  // Standard cron day semantics: when both dom and dow are restricted,
  // either matching fires; when one is `*`, the other decides.
  let dayOk: boolean;
  if (parsed.domStar && parsed.dowStar) {
    dayOk = true;
  } else {
    const domOk = !parsed.domStar && parsed.dom.has(date.getUTCDate());
    const dowOk = !parsed.dowStar && parsed.dow.has(date.getUTCDay());
    dayOk = domOk || dowOk;
  }
  return dayOk;
}

const DOW_INTL: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function cronPartsInTimeZone(nowMs: number, timeZone: string, formatter?: Intl.DateTimeFormat): { minute: number; hour: number; dom: number; month: number; dow: number } | null {
  try {
    const fmt = formatter ?? new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
      hourCycle: "h23",
    });
    const parts = fmt.formatToParts(new Date(nowMs));
    const read = (type: string) => parts.find((p) => p.type === type)?.value;
    const minute = Number(read("minute"));
    const hour = Number(read("hour"));
    const dom = Number(read("day"));
    const month = Number(read("month"));
    const dowName = read("weekday");
    const dow = dowName ? DOW_INTL[dowName] ?? 0 : 0;
    if (![minute, hour, dom, month].every((n) => Number.isFinite(n))) return null;
    return { minute, hour, dom, month, dow };
  } catch {
    return null;
  }
}

function matchesCronZoned(parsed: ParsedCron, nowMs: number, timeZone: string, formatter?: Intl.DateTimeFormat): boolean {
  const parts = cronPartsInTimeZone(nowMs, timeZone, formatter);
  if (!parts) return false;
  if (!parsed.minute.has(parts.minute)) return false;
  if (!parsed.hour.has(parts.hour)) return false;
  if (!parsed.month.has(parts.month)) return false;
  let dayOk: boolean;
  if (parsed.domStar && parsed.dowStar) {
    dayOk = true;
  } else {
    const domOk = !parsed.domStar && parsed.dom.has(parts.dom);
    const dowOk = !parsed.dowStar && parsed.dow.has(parts.dow);
    dayOk = domOk || dowOk;
  }
  return dayOk;
}

/**
 * True when `cron` had an occurrence inside the tick window ending at `nowMs`
 * and nothing has fired since it. Scanning the window rather than testing the
 * exact minute is what lets an offset cron (`3-58/5`) fire at all — it never
 * matches the tick minute itself. Missed occurrences coalesce into one run,
 * never a queue.
 */
export function isScheduleDue(
  cron: string,
  nowMs: number,
  lastTriggeredAtMs?: number,
  timeZone = "UTC",
): boolean {
  const occurrence = scheduleOccurrenceMs(cron, nowMs, timeZone);
  return occurrence !== null && (lastTriggeredAtMs === undefined || lastTriggeredAtMs < occurrence);
}

/** Latest matching UTC minute in the scheduler's coalescing window. */
export function scheduleOccurrenceMs(cron: string, nowMs: number, timeZone = "UTC"): number | null {
  const parsed = parseCron(cron);
  if (!parsed) return null;
  const tz = timeZone.trim() || "UTC";
  if (tz !== "UTC" && tz !== "Etc/UTC" && !isValidAutomationTimeZone(tz)) return null;
  for (let back = 0; back < SCHEDULE_FLOOR_MINUTES; back++) {
    const fireMs = (Math.floor(nowMs / 60000) - back) * 60000;
    const matches = tz === "UTC" || tz === "Etc/UTC"
      ? matchesCron(parsed, new Date(fireMs))
      : matchesCronZoned(parsed, fireMs, tz);
    if (matches) return fireMs;
  }
  return null;
}

/** First matching instant strictly after the supplied time, bounded to the next leap-year span. */
export function nextScheduleOccurrenceMs(cron: string, fromMs: number, timeZone = "UTC"): number | null {
  const parsed = parseCron(cron);
  if (!parsed || !Number.isFinite(fromMs) || !isValidAutomationTimeZone(timeZone)) return null;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
    weekday: "short", hourCycle: "h23",
  });
  const firstHour = Math.floor(fromMs / 3_600_000) * 3_600_000;
  for (let hour = firstHour; hour <= fromMs + 366 * 86_400_000; hour += 3_600_000) {
    const parts = cronPartsInTimeZone(hour, timeZone, formatter);
    if (!parts) return null;
    // Fractional-hour zones shift the minute field too. Offset changes are
    // evaluated afresh each hour, preserving local cadence through DST.
    // Some zones change by thirty minutes within a UTC hour. Consider both
    // offsets, then verify each candidate in the named zone.
    const endParts = cronPartsInTimeZone(hour + 3_599_999, timeZone, formatter);
    const offsetMinutes = [parts.minute, endParts ? (endParts.minute + 1) % 60 : parts.minute];
    const minutes = [...new Set(offsetMinutes.flatMap((offset) =>
      [...parsed.minute].map((minute) => (minute - offset + 60) % 60),
    ))].sort((a, b) => a - b);
    for (const minute of minutes) {
      const candidate = hour + minute * 60_000;
      if (candidate > fromMs && matchesCronZoned(parsed, candidate, timeZone, formatter)) return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Trigger matching
// ---------------------------------------------------------------------------

function matchesCondition(value: string | undefined, allowed: string[] | undefined): boolean {
  if (!allowed || allowed.length === 0) {
    return true;
  }
  if (value === undefined) {
    return false;
  }
  return allowed.some((entry) => entry.toLowerCase() === value.toLowerCase());
}

/**
 * GitHub event match: the `event[:action]` pair must be listed, and every
 * repo/branch/author/label condition must hold. Label conditions are AND —
 * the event must carry each required label.
 */
export function matchGitHubTrigger(trigger: GitHubTrigger, event: GitHubAutomationEvent): boolean {
  const wanted = event.event.toLowerCase();
  const action = event.action?.toLowerCase();
  const pairHit = trigger.events.some((entry) => {
    const [name, entryAction] = entry.toLowerCase().split(":");
    if (name !== wanted) {
      return false;
    }
    if (entryAction !== undefined && entryAction !== action) {
      return false;
    }
    return true;
  });
  if (!pairHit) {
    return false;
  }
  if (!matchesCondition(event.repo, trigger.repos)) {
    return false;
  }
  if (!matchesCondition(event.branch, trigger.branches)) {
    return false;
  }
  if (!matchesCondition(event.author, trigger.authors)) {
    return false;
  }
  if (trigger.labels && trigger.labels.length > 0) {
    const carried = new Set((event.labels ?? []).map((label) => label.toLowerCase()));
    if (!trigger.labels.every((label) => carried.has(label.toLowerCase()))) {
      return false;
    }
  }
  return true;
}

export function matchLinearTrigger(trigger: LinearTrigger, event: LinearAutomationEvent): boolean {
  const actions = trigger.actions ?? ["created", "prompted"];
  if (!actions.includes(event.action as "created" | "prompted")) {
    return false;
  }
  if (trigger.teams && trigger.teams.length > 0) {
    const key = event.teamKey?.toUpperCase();
    if (!key || !trigger.teams.some((t) => t.toUpperCase() === key)) {
      return false;
    }
  }
  return true;
}

/** Slack match: every configured channel/author/text condition must hold. */
export function matchSlackTrigger(trigger: SlackTrigger, event: SlackAutomationEvent): boolean {
  if (trigger.channels && trigger.channels.length > 0) {
    if (event.channel === undefined || !trigger.channels.includes(event.channel)) {
      return false;
    }
  }
  if (trigger.authors && trigger.authors.length > 0) {
    if (event.author === undefined || !trigger.authors.includes(event.author)) {
      return false;
    }
  }
  if (trigger.textContains && trigger.textContains.length > 0) {
    const text = (event.text ?? "").toLowerCase();
    if (!trigger.textContains.some((needle) => text.includes(needle.toLowerCase()))) {
      return false;
    }
  }
  return true;
}

/** Constant-time secret comparison. Length mismatch returns false. */
function timingSafeEqualString(actual: string, expected: string): boolean {
  if (actual.length !== expected.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  }
  return diff === 0;
}

/** True only when the automation carries a webhook trigger holding this secret. */
export function verifyWebhookSecret(automation: Pick<Automation, "webhookSecret">, provided: string): boolean {
  if (!automation.webhookSecret) {
    return false;
  }
  return timingSafeEqualString(provided, automation.webhookSecret);
}

function randomHex(bytes: number): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(raw)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export interface CreateAutomationInput {
  id?: string;
  name?: string;
  skipWhilePending?: boolean;
  prompt: string;
  repoUrl?: string;
  executionTarget?: ExecutionTarget;
  triggers: AutomationTrigger[];
  enabled?: boolean;
  runAs?: string;
  /** Standing-goal automation — see {@link Automation.mission}. */
  mission?: boolean;
  customAgentId?: string;
  customAgentPin?: Automation["customAgentPin"];
  skillPins?: ReviewedSkillPin[];
}

export interface CreatedAutomation {
  automation: Automation;
  /**
   * The per-automation webhook secret. Returned ONCE on create and never
   * again — the API response and the docs must say so. Null when the
   * automation has no webhook trigger.
   */
  webhookSecret: string | null;
}

/**
 * Validate and build an automation record. Throws {@link InputError} on a
 * bad prompt, repo URL, id, empty trigger list, invalid cron, or a GitHub
 * trigger with no events.
 */
export function createAutomation(input: CreateAutomationInput): CreatedAutomation {
  if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 120)) {
    throw new InputError("Routine name must be 1–120 characters.");
  }
  if (input.skipWhilePending !== undefined && typeof input.skipWhilePending !== "boolean") {
    throw new InputError("skipWhilePending must be a boolean.");
  }
  const prompt = input.prompt.trim();
  if (!prompt) {
    throw new InputError("Automation prompt must be a non-empty string.");
  }
  let repoUrl = typeof input.repoUrl === "string" ? input.repoUrl.trim() : "";
  let executionTarget: ExecutionTarget | undefined;
  if (input.executionTarget !== undefined) {
    const parsedTarget = executionTargetSchema.safeParse(input.executionTarget);
    if (!parsedTarget.success) throw new InputError("Invalid automation execution target.");
    executionTarget = parsedTarget.data;
    if (executionTarget.kind === "connected-app") {
      throw new InputError("Connected-app automation runs are unavailable until a permissioned adapter exists.");
    }
    if (executionTarget.kind === "repository") {
      if (repoUrl && repoUrl !== executionTarget.repoUrl) {
        throw new InputError("Repository execution target must match repoUrl.");
      }
      repoUrl = executionTarget.repoUrl;
      parseGitHubRepoUrl(repoUrl);
    } else if (executionTarget.kind === "artifact-workspace") {
      if (repoUrl) throw new InputError("Artifact-workspace automations must not name a repository.");
      if (!Array.isArray(input.triggers) || input.triggers.some((trigger) => trigger.kind !== "schedule")) {
        throw new InputError("Artifact-workspace automations support schedule triggers only.");
      }
      executionTarget = {
        ...executionTarget,
        workspaceName: executionTarget.workspaceName ?? "My workspace",
        expectedDeliverables: [...executionTarget.expectedDeliverables],
      };
    }
  } else {
    if (!repoUrl) throw new InputError("Automation needs a GitHub repo URL or a supported execution target.");
    parseGitHubRepoUrl(repoUrl);
  }
  const id = input.id ?? `auto-${randomHex(8)}`;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw new InputError("Automation id must be 1–64 chars of letters, digits, - or _.");
  }
  if (!Array.isArray(input.triggers) || input.triggers.length === 0) {
    throw new InputError("Automation needs at least one trigger.");
  }
  if (input.customAgentId && !input.customAgentPin) {
    throw new InputError("Custom-agent schedules require a reviewed profile version pin.");
  }
  if (input.customAgentPin && (
    !input.customAgentId || input.customAgentPin.id !== input.customAgentId.trim() ||
    !input.customAgentPin.orgId || !Number.isSafeInteger(input.customAgentPin.version) || input.customAgentPin.version < 1 ||
    !/^[a-f0-9]{64}$/.test(input.customAgentPin.configSha256)
  )) {
    throw new InputError("Invalid custom-agent profile pin.");
  }
  if (input.skillPins !== undefined && (!Array.isArray(input.skillPins) || input.skillPins.length > 16 || input.skillPins.some((pin) =>
    !pin || typeof pin.id !== "string" || !pin.id.trim() || pin.id.length > 128 ||
    typeof pin.version !== "string" || !pin.version.trim() || pin.version.length > 128 ||
    typeof pin.source !== "string" || pin.source.length > 2048 ||
    typeof pin.instructions !== "string" || !pin.instructions.trim() || pin.instructions.length > 32_000 ||
    typeof pin.enabled !== "boolean" || !/^[a-f0-9]{64}$/.test(pin.sha256)
  ))) {
    throw new InputError("Invalid reviewed skill pins.");
  }
  if ((input.skillPins ?? []).reduce((sum, pin) => sum + pin.instructions.length, prompt.length) > 3_500) {
    throw new InputError("Prompt and reviewed skill snapshots must fit within the approval task limit.");
  }
  const triggers = input.triggers.map((trigger) => ({
    ...trigger,
    ...(trigger.kind === "schedule" && trigger.timezone ? { timezone: trigger.timezone.trim() } : {}),
    ...(trigger.kind === "schedule" && trigger.watch ? { watch: parseRoutineWatch(trigger.watch) } : {}),
    ...(trigger.kind === "github" ? {
      events: [...trigger.events],
      ...(trigger.repos ? { repos: [...trigger.repos] } : {}),
      ...(trigger.branches ? { branches: [...trigger.branches] } : {}),
      ...(trigger.authors ? { authors: [...trigger.authors] } : {}),
      ...(trigger.labels ? { labels: [...trigger.labels] } : {}),
    } : {}),
  })) as AutomationTrigger[];
  for (const trigger of triggers) {
    if (trigger.kind === "schedule" && !validateCron(trigger.cron)) {
      throw new InputError(
        `Invalid schedule cron "${trigger.cron}": want five fields, at most one run per 5 minutes.`,
      );
    }
    if (trigger.kind === "schedule" && trigger.timezone !== undefined && !isValidAutomationTimeZone(trigger.timezone)) {
      throw new InputError(`Invalid schedule timezone "${trigger.timezone}"; expected an IANA timezone.`);
    }
    if (trigger.kind === "github" && trigger.events.length === 0) {
      throw new InputError("GitHub triggers need at least one event.");
    }
    if (trigger.kind === "schedule" && trigger.watch !== undefined) {
      parseRoutineWatch(trigger.watch);
    }
  }
  if (triggers.filter((trigger) => trigger.kind === "schedule" && trigger.watch).length > 1) {
    throw new InputError("An automation supports at most one watched schedule trigger.");
  }
  if (triggers.some((trigger) => trigger.kind === "schedule" && trigger.watch) && triggers.filter((trigger) => trigger.kind === "schedule").length > 1) {
    throw new InputError("A watched schedule cannot share an automation with another schedule trigger; create a separate routine.");
  }
  const needsSecret = triggers.some((trigger) => trigger.kind === "webhook");
  const webhookSecret = needsSecret ? randomHex(32) : null;
  return {
    automation: {
      id,
      prompt,
      name: input.name?.trim() ?? (prompt.split("\n")[0] ?? "").slice(0, 120),
      skipWhilePending: input.skipWhilePending ?? true,
      repoUrl,
      ...(executionTarget !== undefined ? { executionTarget } : {}),
      triggers,
      enabled: input.enabled ?? true,
      ...(input.runAs !== undefined ? { runAs: input.runAs } : {}),
      ...(input.mission === true ? { mission: true } : {}),
      ...(input.customAgentId?.trim() ? { customAgentId: input.customAgentId.trim() } : {}),
      ...(input.customAgentPin ? { customAgentPin: { ...input.customAgentPin } } : {}),
      ...(input.skillPins ? { skillPins: input.skillPins.map((pin) => ({ ...pin })) } : {}),
      ...(webhookSecret !== null ? { webhookSecret } : {}),
      runCount: 0,
    },
    webhookSecret,
  };
}

/**
 * First matching trigger wins (triggers are OR'd, at most one run per
 * event). Disabled automations never match. Webhook events must carry the
 * per-automation secret; schedule events fire only when due (coalesced).
 */
export function matchAutomationEvent(
  automation: Automation,
  event: AutomationMatchEvent,
): MatchedTrigger | null {
  if (!automation.enabled) {
    return null;
  }
  for (let index = 0; index < automation.triggers.length; index++) {
    const trigger = automation.triggers[index] as AutomationTrigger;
    if (event.kind === "github" && trigger.kind === "github") {
      if (matchGitHubTrigger(trigger, event)) {
        return { triggerIndex: index, trigger };
      }
    } else if (event.kind === "slack" && trigger.kind === "slack") {
      if (matchSlackTrigger(trigger, event)) {
        return { triggerIndex: index, trigger };
      }
    } else if (event.kind === "linear" && trigger.kind === "linear") {
      if (matchLinearTrigger(trigger, event)) {
        return { triggerIndex: index, trigger };
      }
    } else if (event.kind === "hook" && trigger.kind === "webhook") {
      return { triggerIndex: index, trigger };
    } else if (event.kind === "webhook" && trigger.kind === "webhook") {
      if (verifyWebhookSecret(automation, event.secret)) {
        return { triggerIndex: index, trigger };
      }
      return null;
    } else if (event.kind === "schedule" && trigger.kind === "schedule") {
      const scheduleKey = `t${index}`;
      const lastForTrigger = automation.scheduleFiredAt?.[scheduleKey] ?? automation.lastTriggeredAt;
      const occurrence = scheduleOccurrenceMs(trigger.cron, event.nowMs, trigger.timezone ?? "UTC");
      if (occurrence !== null && (lastForTrigger === undefined || lastForTrigger < occurrence)) {
        return { triggerIndex: index, trigger, scheduleOccurrenceMs: occurrence };
      }
    } else if (event.kind === "manual" && trigger.kind === "manual") {
      return { triggerIndex: index, trigger };
    }
  }
  return null;
}

/** Stamp a firing: set lastTriggeredAt, bump runCount, charge the daily budget. */
export function recordTrigger(
  automation: Automation,
  nowMs: number = Date.now(),
  scheduleTriggerKey?: string,
): Automation {
  const day = utcDayStart(nowMs);
  const sameDay = automation.runDayStartedAt === day;
  const scheduleFiredAt =
    scheduleTriggerKey !== undefined
      ? { ...(automation.scheduleFiredAt ?? {}), [scheduleTriggerKey]: nowMs }
      : automation.scheduleFiredAt;
  return {
    ...automation,
    lastTriggeredAt: nowMs,
    ...(scheduleFiredAt !== undefined ? { scheduleFiredAt } : {}),
    runCount: automation.runCount + 1,
    runsToday: (sameDay ? automation.runsToday ?? 0 : 0) + 1,
    runDayStartedAt: day,
  };
}

/** Record a gate refusal so the reason is surfaceable rather than lost. */
export function recordSkip(automation: Automation, reason: string, nowMs: number = Date.now()): Automation {
  return { ...automation, lastSkip: { at: nowMs, reason } };
}

// ---------------------------------------------------------------------------
// T19 run_when gate · T20 safety
// ---------------------------------------------------------------------------

/** Runs per automation per UTC day before the budget refuses. */
export const DEFAULT_DAILY_RUN_LIMIT = 20;

function utcDayStart(nowMs: number): number {
  return Math.floor(nowMs / 86_400_000) * 86_400_000;
}

/** Workers AI binding surface used by the gate — just enough to stub in tests. */
export interface RunWhenAi {
  run(model: string, input: { messages: { role: string; content: string }[] }): Promise<unknown>;
}

export interface RunWhenVerdict {
  run: boolean;
  reason: string;
}

/**
 * Probability the `run_when` condition is true, per TypeSafe's Noul
 * primitive ("noul" = the probability of yes). 0.5 is a coin flip, so a
 * clear yes is required: below the threshold the event is skipped.
 */
export const TYPESAFE_NOUL_YES_THRESHOLD = 0.8;

/** Kept for callers/tests that stub the TypeSafe fetch through the gate. */
export type TypeSafeNoulFetch = TypeSafeFetch;

function readModelAnswer(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (typeof raw === "object" && raw !== null) {
    const response = (raw as { response?: unknown }).response;
    if (typeof response === "string") return response;
  }
  return null;
}

/**
 * Optional TypeSafe Noul path. Fail closed on HTTP/parse errors and on noul < 0.8.
 */
export async function evaluateRunWhenTypeSafe(
  apiKey: string,
  runWhen: string,
  eventSummary: string,
  fetchImpl: TypeSafeNoulFetch = fetch,
): Promise<RunWhenVerdict> {
  const answers = await postSystemOne(
    apiKey,
    { condition: runWhen, event: eventSummary },
    {
      match: {
        type: "noul",
        instructions: "Does `condition` clearly hold for `event`?",
      },
    },
    fetchImpl,
  );
  if (answers === null) {
    return { run: false, reason: "run_when gate failed closed: TypeSafe request failed." };
  }
  const noul = readNoulAnswer(answers, "match");
  if (noul === null) {
    return { run: false, reason: "run_when gate failed closed: TypeSafe returned no noul." };
  }
  if (noul >= TYPESAFE_NOUL_YES_THRESHOLD) {
    return { run: true, reason: `run_when matched: ${runWhen}` };
  }
  return { run: false, reason: `run_when did not match: ${runWhen}` };
}

/**
 * T19. TypeSafe Noul when `typeSafeApiKey` is set; otherwise Workers AI YES/NO.
 * Fails closed: error, empty answer, or anything not clearly yes means no run.
 */
export async function evaluateRunWhen(
  ai: RunWhenAi,
  model: string,
  runWhen: string,
  eventSummary: string,
  typeSafeApiKey?: string,
  fetchImpl: TypeSafeNoulFetch = fetch,
): Promise<RunWhenVerdict> {
  const key = typeSafeApiKey?.trim() ?? "";
  if (key) {
    return evaluateRunWhenTypeSafe(key, runWhen, eventSummary, fetchImpl);
  }
  let answer: string | null;
  try {
    const raw = await ai.run(model, {
      messages: [
        {
          role: "system",
          content:
            "Answer with exactly YES or NO. YES only if the condition clearly holds for the event.",
        },
        { role: "user", content: `Condition: ${runWhen}\n\nEvent:\n${eventSummary}` },
      ],
    });
    answer = readModelAnswer(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { run: false, reason: `run_when gate failed closed: ${detail}` };
  }
  if (answer === null || answer.trim() === "") {
    return { run: false, reason: "run_when gate failed closed: the model returned no answer." };
  }
  const verdict = answer.trim().toUpperCase();
  if (verdict.startsWith("YES")) {
    return { run: true, reason: `run_when matched: ${runWhen}` };
  }
  if (verdict.startsWith("NO")) {
    return { run: false, reason: `run_when did not match: ${runWhen}` };
  }
  return { run: false, reason: `run_when gate failed closed: unparseable answer ${JSON.stringify(answer.trim().slice(0, 80))}` };
}

/** Scheduled work always queues a frozen human approval before execution. */
export interface AutomationRunRequest {
  publishPullRequest: boolean;
  executionTarget?: ExecutionTarget;
  /** Any mutation beyond opening a PR — pushing to a branch, closing issues, … */
  otherMutations?: string[];
}

export interface AutomationAuthorization {
  allowed: boolean;
  /** An automation schedules work. Only a human can authorize execution. */
  requiresApproval: boolean;
  reason: string;
}

/**
 * T20. The three required controls plus the kill switches, in one gate so a
 * caller cannot apply two of three. `globalEnabled` is the
 * `AUTOMATIONS_ENABLED` var.
 */
export function authorizeAutomationRun(
  automation: Automation,
  request: AutomationRunRequest,
  nowMs: number = Date.now(),
  globalEnabled = true,
): AutomationAuthorization {
  if (!globalEnabled) {
    return { allowed: false, requiresApproval: true, reason: "Automations are disabled globally." };
  }
  if (!automation.enabled) {
    return { allowed: false, requiresApproval: true, reason: `Automation ${automation.id} is disabled.` };
  }
  const limit = automation.dailyRunLimit ?? DEFAULT_DAILY_RUN_LIMIT;
  const used = automation.runDayStartedAt === utcDayStart(nowMs) ? automation.runsToday ?? 0 : 0;
  if (used >= limit) {
    return {
      allowed: false,
      requiresApproval: true,
      reason: `Daily run budget reached: ${used}/${limit} runs today.`,
    };
  }
  if (automation.executionTarget?.kind === "artifact-workspace") {
    if (request.publishPullRequest || (request.otherMutations ?? []).length > 0) {
      return {
        allowed: false,
        requiresApproval: true,
        reason: "Artifact-workspace runs cannot publish or perform connected-app mutations.",
      };
    }
    return { allowed: true, requiresApproval: true, reason: "Artifact-workspace runs require human approval." };
  }
  return { allowed: true, requiresApproval: true, reason: "Automated runs require explicit human approval." };
}

/** `AUTOMATIONS_ENABLED` kill switch. Unset means enabled; "false"/"0"/"off" disable. */
export function automationsEnabled(value: string | undefined): boolean {
  if (value === undefined || value.trim() === "") return true;
  return !["false", "0", "off", "no"].includes(value.trim().toLowerCase());
}

/** Extract the automation id from `/api/automations/{id}/trigger`, else null. */
export function parseAutomationWebhookPath(pathname: string): string | null {
  const match = /^\/api\/automations\/([^/]+)\/trigger\/?$/.exec(pathname);
  const id = match?.[1];
  return id && id.length > 0 ? id : null;
}

// ---------------------------------------------------------------------------
// Storage + scheduled() fan-out
// ---------------------------------------------------------------------------

/**
 * In-memory store used by the `Automations` Durable Object, which holds
 * `{id, prompt, triggers[], repoUrl, enabled, runAs, lastTriggeredAt,
 * runCount}` per automation in DO state.
 */
export class AutomationStore {
  private readonly items = new Map<string, Automation>();

  upsert(automation: Automation): void {
    this.items.set(automation.id, automation);
  }

  get(id: string): Automation | undefined {
    return this.items.get(id);
  }

  remove(id: string): boolean {
    return this.items.delete(id);
  }

  list(): Automation[] {
    return [...this.items.values()];
  }
}

/**
 * The `scheduled()` fan-out: every enabled automation with at least one due
 * schedule trigger fires exactly once per tick. Callers {@link recordTrigger}
 * each returned automation so the next tick coalesces.
 */
export function collectDueSchedules(automations: Automation[], nowMs: number): Automation[] {
  return automations.filter(
    (automation) => matchAutomationEvent(automation, { kind: "schedule", nowMs }) !== null,
  );
}
