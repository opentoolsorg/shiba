/**
 * Usage alerts: tell a workspace's owners and admins when its prepaid
 * credits, or a person's monthly budget, pass 70% and 90% used.
 *
 * Each threshold fires once per period. For credits a period is one funded
 * amount: a top-up or a refund starts a new one. For a monthly budget it is
 * the UTC month. A claim row in `workspace_usage_alerts` is inserted before
 * anything is sent, so a repeated sweep never sends twice. Alerts reach the
 * dashboard inbox and the endpoints a person registered (Web Push, Slack,
 * email) through the existing notification outbox. Nothing here changes a
 * balance, a limit or a run.
 */
import { USAGE_ALERT_THRESHOLDS } from "@shiba/shared";
import { flag } from "./config/flags.js";
import type { Env } from "./env.js";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "./collaboration-store.js";
import { TEAM_BILLING_PREFIX, USER_BILLING_PREFIX } from "./billing-subject.js";
import { queueWorkspaceNotification } from "./notifications/channel-fanout.js";
import { createWorkspaceNotification } from "./notifications/notifications-store.js";
import { isWorkspaceBillingEnabled, PENDING_TTL_MS } from "./workspace-billing.js";

const DAY_MS = 86_400_000;
const MICRO = 1_000_000;
/** The trailing window whose burn rate predicts a run-out date. */
export const BURN_WINDOW_MS = 7 * DAY_MS;
/** Billing accounts read per sweep page. */
const ACCOUNT_PAGE = 200;
export const USAGE_ALERT_KIND = "usage.alert";

export type UsageAlertSource = "credits" | "monthly_budget";

type AlertEnv = Pick<Env, "AGENT_AUDIT" | "STRIPE_SECRET_KEY" | "STRIPE_WEBHOOK_SECRET" | "SHIBA_USAGE_ALERTS"
  | "MODEL_CREDENTIAL_KEY" | "VAULT_KEYRING" | "VAULT_WRITE_V2" | "SLACK_BOT_TOKEN" | "SEND_EMAIL"
  | "WEBPUSH_VAPID_PUBLIC_KEY" | "WEBPUSH_VAPID_PRIVATE_KEY" | "WEBPUSH_VAPID_SUBJECT">;

export function usageAlertsEnabled(env: Pick<Env, "SHIBA_USAGE_ALERTS">): boolean {
  return flag(env, "SHIBA_USAGE_ALERTS")?.trim() === "1";
}

/** Thresholds reached, as whole percentages, lowest first. */
export function crossedThresholds(usedFraction: number): number[] {
  return USAGE_ALERT_THRESHOLDS.filter((threshold) => usedFraction >= threshold).map((threshold) => Math.round(threshold * 100));
}

/**
 * When the remaining money runs out at the trailing seven-day burn rate.
 * Null when nothing was spent in that window, so no date can be honest.
 */
export function estimateRunOutAt(input: { remainingUsd: number; trailingUsd: number; now: number; windowMs?: number }): number | null {
  if (input.remainingUsd <= 0) return input.now;
  if (!(input.trailingUsd > 0)) return null;
  const perMs = input.trailingUsd / (input.windowMs ?? BURN_WINDOW_MS);
  return Math.round(input.now + input.remainingUsd / perMs);
}

export interface UsageReading {
  source: UsageAlertSource;
  period: string;
  limitUsd: number;
  usedUsd: number;
  remainingUsd: number;
  usedFraction: number;
  runOutAt: number | null;
}

/** Prepaid credits: the funded amount less run debits and in-flight holds. */
export function creditReading(input: { creditedMicroUsd: number; spentMicroUsd: number; pendingMicroUsd: number; recentMicroUsd: number; now: number }): UsageReading | null {
  if (input.creditedMicroUsd <= 0) return null;
  const usedUsd = (input.spentMicroUsd + input.pendingMicroUsd) / MICRO;
  const limitUsd = input.creditedMicroUsd / MICRO;
  const remainingUsd = limitUsd - usedUsd;
  return {
    source: "credits", period: `funded:${input.creditedMicroUsd}`, limitUsd, usedUsd, remainingUsd,
    usedFraction: usedUsd / limitUsd,
    runOutAt: estimateRunOutAt({ remainingUsd, trailingUsd: input.recentMicroUsd / MICRO, now: input.now }),
  };
}

/** A monthly spending limit, read from the same evaluation the budget gate uses. */
export function monthlyBudgetReading(input: { month: { totalUsd: number; limitUsd: number | null; startsAt: number; resetsAt: number }; trailingUsd: number; now: number }): UsageReading | null {
  const { month } = input;
  if (month.limitUsd === null || month.limitUsd <= 0) return null;
  const remainingUsd = Math.max(0, month.limitUsd - month.totalUsd);
  const runOutAt = estimateRunOutAt({ remainingUsd, trailingUsd: input.trailingUsd, now: input.now });
  return {
    source: "monthly_budget", period: new Date(month.startsAt).toISOString().slice(0, 7), limitUsd: month.limitUsd,
    usedUsd: month.totalUsd, remainingUsd, usedFraction: month.totalUsd / month.limitUsd,
    // Past the reset the limit is fresh again, so a later date is not a run-out.
    runOutAt: runOutAt !== null && runOutAt >= month.resetsAt ? null : runOutAt,
  };
}

/** Inserts the claim for one threshold. True only for the sweep that inserted it. */
export async function claimUsageAlert(db: D1Database, input: { subject: string; source: UsageAlertSource; period: string; threshold: number; now: number }): Promise<boolean> {
  const result = await db.prepare("INSERT OR IGNORE INTO workspace_usage_alerts (subject, source, period, threshold, fired_at) VALUES (?, ?, ?, ?, ?)")
    .bind(input.subject, input.source, input.period, input.threshold, input.now).run();
  return Number(result.meta?.changes ?? 0) === 1;
}

/**
 * Who hears about a subject's spend: a team's active owners and admins, or
 * the person whose own credits they are. `workspaceId` is the dashboard
 * inbox; `orgId` is the outbox key the notification preferences use.
 */
export async function usageAlertAudience(db: D1Database, subject: string): Promise<{ userIds: string[]; workspaceId: string; orgId: string } | null> {
  if (subject.startsWith(TEAM_BILLING_PREFIX)) {
    const workspaceId = subject.slice(TEAM_BILLING_PREFIX.length);
    const { results } = await db.prepare(`SELECT user_id FROM team_workspace_memberships
      WHERE tenant_id=? AND workspace_id=? AND status='active' AND role IN ('owner', 'admin') ORDER BY user_id LIMIT 50`)
      .bind(COLLAB_TENANT_ID, workspaceId).all<{ user_id: string }>();
    return { userIds: results.map((row) => row.user_id), workspaceId, orgId: subject };
  }
  if (subject.startsWith(USER_BILLING_PREFIX)) {
    const userId = subject.slice(USER_BILLING_PREFIX.length).trim().toLowerCase();
    return userId ? { userIds: [userId], workspaceId: COLLAB_WORKSPACE_ID, orgId: COLLAB_TENANT_ID } : null;
  }
  return null;
}

const usd = (value: number): string => `$${value.toFixed(2)}`;
const day = (ms: number): string => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function usageAlertMessage(reading: UsageReading, threshold: number): { title: string; body: string } {
  const what = reading.source === "credits" ? "Workspace credits" : "Monthly budget";
  const runOut = reading.runOutAt === null
    ? reading.source === "credits"
      ? "Nothing was spent in the last 7 days, so there is no run-out date yet."
      : "At the last 7 days' pace it lasts until the budget resets."
    : reading.remainingUsd <= 0
      ? "Nothing is left."
      : `At the last 7 days' pace it runs out around ${day(reading.runOutAt)} (UTC).`;
  const action = reading.source === "credits" ? " Add credits in Analytics → Workspace credits." : " Review limits in Analytics → Usage.";
  return {
    title: `${what} ${threshold}% used`,
    body: `${usd(reading.usedUsd)} of ${usd(reading.limitUsd)} used. ${runOut}${action}`,
  };
}

async function hashHex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Claims every threshold the reading reached and, when any claim is new,
 * sends one alert naming the highest. Returns the threshold sent, if any.
 */
export async function raiseUsageAlert(
  env: AlertEnv,
  input: { subject: string; reading: UsageReading; audience: { userIds: string[]; workspaceId: string; orgId: string }; now: number },
): Promise<number | null> {
  const { reading, audience } = input;
  const thresholds = crossedThresholds(reading.usedFraction);
  if (thresholds.length === 0 || audience.userIds.length === 0) return null;
  let fresh: number | null = null;
  for (const threshold of thresholds) {
    if (await claimUsageAlert(env.AGENT_AUDIT, { subject: input.subject, source: reading.source, period: reading.period, threshold, now: input.now })) fresh = threshold;
  }
  const highest = thresholds.at(-1);
  if (fresh === null || highest === undefined) return null;
  const { title, body } = usageAlertMessage(reading, highest);
  const entityId = `usage_${(await hashHex(`${input.subject}:${reading.source}:${reading.period}:${highest}`)).slice(0, 24)}`;
  const metadata = { source: reading.source, threshold: highest, period: reading.period, runOutAt: reading.runOutAt };
  for (const userId of audience.userIds) {
    await createWorkspaceNotification(env, {
      tenantId: COLLAB_TENANT_ID, workspaceId: audience.workspaceId, userId, kind: "usage_alert", title, body, metadata, createdAt: input.now,
    });
  }
  await queueWorkspaceNotification(env, {
    notificationId: `ntfjob_${entityId}`, workspaceId: audience.orgId, kind: USAGE_ALERT_KIND, entityId,
    payload: { title, body }, userIds: audience.userIds,
  });
  return highest;
}

interface CreditSweepRow {
  subject: string;
  paid: number;
  refunded: number;
  spent: number;
  pending: number;
  recent: number;
}

/**
 * The cron sweep for prepaid credits. Off unless SHIBA_USAGE_ALERTS=1 and
 * Stripe billing is configured. One account's failure never stops the rest.
 */
export async function checkCreditAlerts(env: AlertEnv, now = Date.now()): Promise<number> {
  if (!usageAlertsEnabled(env) || !isWorkspaceBillingEnabled(env) || !env.AGENT_AUDIT) return 0;
  let sent = 0;
  for (let after = ""; ;) {
    const { results } = await env.AGENT_AUDIT.prepare(`SELECT a.owner AS subject,
        (SELECT COALESCE(SUM(amount_micro_usd), 0) FROM workspace_billing_topups t WHERE t.owner = a.owner AND t.status = 'succeeded') AS paid,
        (SELECT COALESCE(SUM(amount_micro_usd), 0) FROM workspace_billing_debits d WHERE d.subject = a.owner AND d.kind = 'refund') AS refunded,
        (SELECT COALESCE(SUM(amount_micro_usd), 0) FROM workspace_billing_debits d WHERE d.subject = a.owner AND d.kind = 'run') AS spent,
        (SELECT COALESCE(SUM(amount_micro_usd), 0) FROM workspace_billing_pending p WHERE p.subject = a.owner AND p.updated_at >= ?) AS pending,
        (SELECT COALESCE(SUM(amount_micro_usd), 0) FROM workspace_billing_debits d WHERE d.subject = a.owner AND d.kind = 'run' AND d.recorded_at >= ?) AS recent
      FROM workspace_billing_accounts a WHERE a.owner > ? ORDER BY a.owner LIMIT ?`)
      .bind(now - PENDING_TTL_MS, now - BURN_WINDOW_MS, after, ACCOUNT_PAGE).all<CreditSweepRow>();
    for (const row of results) {
      try {
        const reading = creditReading({ creditedMicroUsd: row.paid - row.refunded, spentMicroUsd: row.spent, pendingMicroUsd: row.pending, recentMicroUsd: row.recent, now });
        if (reading === null || crossedThresholds(reading.usedFraction).length === 0) continue;
        const audience = await usageAlertAudience(env.AGENT_AUDIT, row.subject);
        if (audience === null) continue;
        if (await raiseUsageAlert(env, { subject: row.subject, reading, audience, now }) !== null) sent += 1;
      } catch (error) {
        console.error("Usage alert failed", error instanceof Error ? error.message.slice(0, 160) : "unknown");
      }
    }
    const last = results.at(-1);
    if (results.length < ACCOUNT_PAGE || !last) return sent;
    after = last.subject;
  }
}

/**
 * A run store's monthly budget, checked on the store's own budget sweep. The
 * person who owns the store set the limit, so they hear about it; stores
 * with no human owner (shared triggers) send nothing.
 */
export async function checkMonthlyBudgetAlert(
  env: AlertEnv,
  input: { storeName: string; ownerUserId: string | undefined; orgId: string; month: { totalUsd: number; limitUsd: number | null; startsAt: number; resetsAt: number }; trailingUsd: number; now: number },
): Promise<number | null> {
  if (!usageAlertsEnabled(env) || !env.AGENT_AUDIT || !input.ownerUserId?.trim()) return null;
  const reading = monthlyBudgetReading({ month: input.month, trailingUsd: input.trailingUsd, now: input.now });
  if (reading === null || crossedThresholds(reading.usedFraction).length === 0) return null;
  const workspaceId = input.orgId.startsWith(TEAM_BILLING_PREFIX) ? input.orgId.slice(TEAM_BILLING_PREFIX.length) : COLLAB_WORKSPACE_ID;
  return raiseUsageAlert(env, {
    subject: `store:${input.storeName}`, reading, now: input.now,
    audience: { userIds: [input.ownerUserId.trim().toLowerCase()], workspaceId, orgId: input.orgId },
  });
}
