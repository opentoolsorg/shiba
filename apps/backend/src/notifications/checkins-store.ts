import {
  type CheckinPreferences,
  type CheckinPreferencesInput,
  type CheckinWeekday,
  type CheckinWorkspaceSettings,
  DEFAULT_CHECKIN_PREFERENCES,
  DEFAULT_MINUTES_SAVED_PER_RUN,
  isCheckinTimeZone,
  isTeamWorkspaceId,
} from "@shiba/shared";
import type { Env } from "../env.js";

/** D1 rows behind proactive check-ins: member preferences, the workspace assumption, and per-slot delivery claims. */

type StoreEnv = Pick<Env, "AGENT_AUDIT">;

export interface CheckinScope {
  tenantId: string;
  workspaceId: string;
  userId: string;
}

export type CheckinKind = "daily" | "weekly";

interface PreferenceRow {
  tenant_id: string;
  workspace_id: string;
  user_id: string;
  enabled: number;
  times_json: string;
  weekdays_json: string;
  time_zone: string;
  weekly_digest: number;
  weekly_day: number;
  weekly_time: string;
}

/** A claim older than this belongs to a tick that died; the next tick may retake it. */
const STALE_CLAIM_MS = 10 * 60_000;
export const CHECKIN_DELIVERY_RETENTION_MS = 35 * 24 * 60 * 60_000;

function parseList<T>(raw: string, keep: (value: unknown) => value is T): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(keep) : [];
  } catch {
    return [];
  }
}

const isClock = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isWeekday = (value: unknown): value is CheckinWeekday => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 6;

function rowPreferences(row: PreferenceRow): CheckinPreferences {
  return {
    enabled: row.enabled === 1,
    times: parseList(row.times_json, isClock).sort(),
    weekdays: parseList(row.weekdays_json, isWeekday).sort(),
    timeZone: isCheckinTimeZone(row.time_zone) ? row.time_zone : DEFAULT_CHECKIN_PREFERENCES.timeZone,
    weeklyDigest: row.weekly_digest === 1,
    weeklyDay: isWeekday(row.weekly_day) ? row.weekly_day : DEFAULT_CHECKIN_PREFERENCES.weeklyDay,
    weeklyTime: isClock(row.weekly_time) ? row.weekly_time : DEFAULT_CHECKIN_PREFERENCES.weeklyTime,
  };
}

function normalizedUser(userId: string): string {
  return userId.trim().toLowerCase();
}

/** Billing-style owner of the workspace assumption. */
export function checkinSubject(workspaceId: string, userId: string): string {
  return isTeamWorkspaceId(workspaceId) ? `team:${workspaceId}` : `user:${normalizedUser(userId)}`;
}

export async function getCheckinPreferences(env: StoreEnv, scope: CheckinScope): Promise<CheckinPreferences> {
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM checkin_preferences WHERE tenant_id=? AND workspace_id=? AND user_id=?",
  )
    .bind(scope.tenantId, scope.workspaceId, normalizedUser(scope.userId))
    .first<PreferenceRow>();
  return row ? rowPreferences(row) : { ...DEFAULT_CHECKIN_PREFERENCES, times: [...DEFAULT_CHECKIN_PREFERENCES.times], weekdays: [...DEFAULT_CHECKIN_PREFERENCES.weekdays] };
}

export async function setCheckinPreferences(
  env: StoreEnv,
  scope: CheckinScope,
  input: CheckinPreferencesInput,
  now: number,
): Promise<CheckinPreferences> {
  const current = await getCheckinPreferences(env, scope);
  const next: CheckinPreferences = {
    ...current,
    ...input,
    times: [...(input.times ?? current.times)].sort(),
    weekdays: [...(input.weekdays ?? current.weekdays)].sort(),
  };
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO checkin_preferences (tenant_id,workspace_id,user_id,enabled,times_json,weekdays_json,time_zone,weekly_digest,weekly_day,weekly_time,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,user_id) DO UPDATE SET enabled=excluded.enabled, times_json=excluded.times_json,
       weekdays_json=excluded.weekdays_json, time_zone=excluded.time_zone, weekly_digest=excluded.weekly_digest,
       weekly_day=excluded.weekly_day, weekly_time=excluded.weekly_time, updated_at=excluded.updated_at`,
  )
    .bind(
      scope.tenantId,
      scope.workspaceId,
      normalizedUser(scope.userId),
      next.enabled ? 1 : 0,
      JSON.stringify(next.times),
      JSON.stringify(next.weekdays),
      next.timeZone,
      next.weeklyDigest ? 1 : 0,
      next.weeklyDay,
      next.weeklyTime,
      now,
      now,
    )
    .run();
  return next;
}

/** Members with a daily check-in or weekly digest switched on, oldest change first. */
export async function listActiveCheckinMembers(
  env: StoreEnv,
  limit: number,
): Promise<Array<CheckinScope & { prefs: CheckinPreferences }>> {
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM checkin_preferences WHERE enabled=1 OR weekly_digest=1 ORDER BY updated_at, user_id LIMIT ?",
  )
    .bind(limit)
    .all<PreferenceRow>();
  return (rows.results ?? []).map((row) => ({
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    userId: row.user_id,
    prefs: rowPreferences(row),
  }));
}

export async function getCheckinWorkspaceSettings(env: StoreEnv, subject: string): Promise<CheckinWorkspaceSettings> {
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT minutes_saved_per_run FROM checkin_workspace_settings WHERE subject=?",
  )
    .bind(subject)
    .first<{ minutes_saved_per_run: number }>();
  return row
    ? { minutesSavedPerRun: Number(row.minutes_saved_per_run), isDefault: false }
    : { minutesSavedPerRun: DEFAULT_MINUTES_SAVED_PER_RUN, isDefault: true };
}

export async function setCheckinWorkspaceSettings(
  env: StoreEnv,
  subject: string,
  minutesSavedPerRun: number,
  updatedBy: string,
  now: number,
): Promise<CheckinWorkspaceSettings> {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO checkin_workspace_settings (subject,minutes_saved_per_run,updated_by,updated_at) VALUES (?,?,?,?)
     ON CONFLICT(subject) DO UPDATE SET minutes_saved_per_run=excluded.minutes_saved_per_run, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
  )
    .bind(subject, minutesSavedPerRun, normalizedUser(updatedBy), now)
    .run();
  return { minutesSavedPerRun, isDefault: false };
}

/** Claim one slot for one member. False means another tick already owns or finished it. */
export async function claimCheckinSlot(
  env: StoreEnv,
  scope: CheckinScope,
  kind: CheckinKind,
  slotKey: string,
  now: number,
): Promise<boolean> {
  const user = normalizedUser(scope.userId);
  const inserted = await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO checkin_deliveries (tenant_id,workspace_id,user_id,kind,slot_key,status,created_at,updated_at)
     VALUES (?,?,?,?,?,'claimed',?,?)`,
  )
    .bind(scope.tenantId, scope.workspaceId, user, kind, slotKey, now, now)
    .run();
  if (Number(inserted.meta?.changes ?? 0) === 1) return true;
  const retaken = await env.AGENT_AUDIT.prepare(
    `UPDATE checkin_deliveries SET updated_at=? WHERE tenant_id=? AND workspace_id=? AND user_id=? AND kind=? AND slot_key=?
       AND status='claimed' AND updated_at<?`,
  )
    .bind(now, scope.tenantId, scope.workspaceId, user, kind, slotKey, now - STALE_CLAIM_MS)
    .run();
  return Number(retaken.meta?.changes ?? 0) === 1;
}

export async function finishCheckinSlot(
  env: StoreEnv,
  scope: CheckinScope,
  kind: CheckinKind,
  slotKey: string,
  outcome: { status: "sent"; notificationId: string } | { status: "empty" },
  now: number,
): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `UPDATE checkin_deliveries SET status=?, notification_id=?, updated_at=?
     WHERE tenant_id=? AND workspace_id=? AND user_id=? AND kind=? AND slot_key=?`,
  )
    .bind(
      outcome.status,
      outcome.status === "sent" ? outcome.notificationId : null,
      now,
      scope.tenantId,
      scope.workspaceId,
      normalizedUser(scope.userId),
      kind,
      slotKey,
    )
    .run();
}

/** Give a failed slot back so the next tick inside its window can retry it. */
export async function releaseCheckinSlot(env: StoreEnv, scope: CheckinScope, kind: CheckinKind, slotKey: string): Promise<void> {
  await env.AGENT_AUDIT.prepare(
    `DELETE FROM checkin_deliveries WHERE tenant_id=? AND workspace_id=? AND user_id=? AND kind=? AND slot_key=? AND status='claimed'`,
  )
    .bind(scope.tenantId, scope.workspaceId, normalizedUser(scope.userId), kind, slotKey)
    .run();
}

/** When the previous finished slot of this kind ran, if any. */
export async function lastCheckinAt(env: StoreEnv, scope: CheckinScope, kind: CheckinKind): Promise<number | null> {
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT MAX(created_at) AS at FROM checkin_deliveries
     WHERE tenant_id=? AND workspace_id=? AND user_id=? AND kind=? AND status IN ('sent','empty')`,
  )
    .bind(scope.tenantId, scope.workspaceId, normalizedUser(scope.userId), kind)
    .first<{ at: number | null }>();
  return row?.at === null || row?.at === undefined ? null : Number(row.at);
}

export async function pruneCheckinDeliveries(env: StoreEnv, cutoff: number): Promise<void> {
  await env.AGENT_AUDIT.prepare("DELETE FROM checkin_deliveries WHERE created_at<? AND status<>'claimed'")
    .bind(cutoff)
    .run();
}
