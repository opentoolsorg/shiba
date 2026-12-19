/**
 * Shiba Cloud plans for organizations (team workspaces). A plan sets a people
 * cap and grants compute credits: once for the trial, then once for each paid
 * Stripe subscription period. Grants add to the same balance as top-ups, so
 * runs, holds and the stop at zero need no plan-specific code.
 *
 * The plan follows the Stripe subscription through signed webhook events
 * only. The dashboard never chooses a price id or a credit amount.
 */
import {
  isPaidWorkspacePlanId,
  type PaidWorkspacePlanId,
  WORKSPACE_PLANS,
  WORKSPACE_TRIAL_DAYS,
  type WorkspacePlan,
  type WorkspacePlanId,
} from "@shiba/shared";
import { TEAM_BILLING_PREFIX } from "./billing-subject.js";
import type { Env } from "./env.js";

const MICRO = 1_000_000;
const DAY_MS = 86_400_000;

export type PlanPriceEnv = Pick<
  Env,
  "STRIPE_PRICE_STARTER" | "STRIPE_PRICE_BUSINESS" | "STRIPE_PRICE_SCALE"
>;
type StoredStatus = "trialing" | "active" | "past_due" | "canceled";

interface PlanRow {
  owner: string;
  plan_id: WorkspacePlanId;
  status: StoredStatus;
  max_people: number;
  stripe_subscription_id: string | null;
  period_end: number | null;
}

export class WorkspacePlanError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "WorkspacePlanError";
  }
}

/** The Stripe price id configured for each paid plan. */
export function planPriceId(env: PlanPriceEnv, plan: PaidWorkspacePlanId): string | null {
  const value = {
    starter: env.STRIPE_PRICE_STARTER,
    business: env.STRIPE_PRICE_BUSINESS,
    scale: env.STRIPE_PRICE_SCALE,
  }[plan]?.trim();
  return value ? value : null;
}

/** The paid plan a Stripe price id belongs to, or null for a price that is not ours. */
export function planForPriceId(env: PlanPriceEnv, priceId: unknown): PaidWorkspacePlanId | null {
  if (typeof priceId !== "string" || priceId === "") return null;
  for (const plan of ["starter", "business", "scale"] as const) {
    if (planPriceId(env, plan) === priceId) return plan;
  }
  return null;
}

/** Stripe subscription statuses, reduced to what the plan needs. */
export function planStatusFromStripe(status: unknown): StoredStatus | null {
  if (status === "active" || status === "trialing") return "active";
  if (status === "past_due" || status === "unpaid") return "past_due";
  if (status === "canceled" || status === "incomplete_expired") return "canceled";
  return null;
}

function toPlan(row: PlanRow, now: number): WorkspacePlan {
  const expired = row.status === "trialing" && row.period_end !== null && row.period_end <= now;
  return {
    plan: row.plan_id,
    status: expired ? "expired" : row.status,
    maxPeople: row.max_people,
    monthlyCreditUsd: WORKSPACE_PLANS[row.plan_id].creditUsd,
    periodEnd: row.period_end,
  };
}

async function readRow(db: D1Database, subject: string): Promise<PlanRow | null> {
  return db
    .prepare(
      "SELECT owner, plan_id, status, max_people, stripe_subscription_id, period_end FROM workspace_plans WHERE owner=?",
    )
    .bind(subject)
    .first<PlanRow>();
}

export async function readWorkspacePlan(
  db: D1Database,
  subject: string,
  now = Date.now(),
): Promise<WorkspacePlan | null> {
  const row = await readRow(db, subject);
  return row === null ? null : toPlan(row, now);
}

/** True when the organization pays through a live Stripe subscription. */
export async function hasLiveSubscription(db: D1Database, subject: string): Promise<boolean> {
  const row = await readRow(db, subject);
  return row !== null && row.stripe_subscription_id !== null && row.status !== "canceled";
}

/**
 * Credits for one trial or paid period. The period key makes a redelivered
 * event a no-op. Returns true only for the insert that granted them.
 */
export async function grantPlanCredits(
  db: D1Database,
  input: {
    subject: string;
    periodKey: string;
    planId: WorkspacePlanId;
    amountMicroUsd: number;
    now?: number;
  },
): Promise<boolean> {
  if (!Number.isSafeInteger(input.amountMicroUsd) || input.amountMicroUsd <= 0) return false;
  const result = await db
    .prepare(
      "INSERT OR IGNORE INTO workspace_billing_grants (entry_id, subject, period_key, plan_id, amount_micro_usd, recorded_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      `grant_${crypto.randomUUID().replaceAll("-", "")}`,
      input.subject,
      input.periodKey,
      input.planId,
      input.amountMicroUsd,
      input.now ?? Date.now(),
    )
    .run();
  return result.meta.changes === 1;
}

/** One trial per organization, ever. It grants the trial credits once. */
export async function startWorkspaceTrial(
  db: D1Database,
  subject: string,
  now = Date.now(),
): Promise<WorkspacePlan> {
  if (!subject.startsWith(TEAM_BILLING_PREFIX))
    throw new WorkspacePlanError("Plans are for team workspaces.", 400);
  const trial = WORKSPACE_PLANS.trial;
  const inserted = await db
    .prepare(
      "INSERT OR IGNORE INTO workspace_plans (owner, plan_id, status, max_people, stripe_subscription_id, period_end, trial_used, updated_at) VALUES (?, 'trial', 'trialing', ?, NULL, ?, 1, ?)",
    )
    .bind(subject, trial.maxPeople, now + WORKSPACE_TRIAL_DAYS * DAY_MS, now)
    .run();
  if (inserted.meta.changes !== 1) {
    throw new WorkspacePlanError("This workspace already had a trial or has a plan.", 409);
  }
  await grantPlanCredits(db, {
    subject,
    periodKey: "trial",
    planId: "trial",
    amountMicroUsd: trial.creditUsd * MICRO,
    now,
  });
  const plan = await readWorkspacePlan(db, subject, now);
  if (plan === null) throw new WorkspacePlanError("The trial could not be read back.", 500);
  return plan;
}

/** Records a paid plan from a signed Stripe event. A trial row becomes the paid plan. */
export async function applyPaidPlan(
  db: D1Database,
  input: {
    subject: string;
    plan: PaidWorkspacePlanId;
    subscriptionId: string;
    status: StoredStatus;
    periodEnd: number | null;
    now?: number;
  },
): Promise<void> {
  const now = input.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO workspace_plans (owner, plan_id, status, max_people, stripe_subscription_id, period_end, trial_used, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(owner) DO UPDATE SET plan_id=excluded.plan_id, status=excluded.status, max_people=excluded.max_people,
        stripe_subscription_id=excluded.stripe_subscription_id, period_end=COALESCE(excluded.period_end, workspace_plans.period_end),
        updated_at=excluded.updated_at`,
    )
    .bind(
      input.subject,
      input.plan,
      input.status,
      WORKSPACE_PLANS[input.plan].maxPeople,
      input.subscriptionId,
      input.periodEnd,
      now,
    )
    .run();
}

/** The organization a subscription id belongs to, if this Worker recorded it. */
export async function subjectForSubscription(
  db: D1Database,
  subscriptionId: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT owner FROM workspace_plans WHERE stripe_subscription_id=?")
    .bind(subscriptionId)
    .first<{ owner: string }>();
  return row?.owner ?? null;
}

/** Plan credits granted to a subject, in micro-USD. */
export async function grantedMicroUsd(db: D1Database, subject: string): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(amount_micro_usd), 0) AS total FROM workspace_billing_grants WHERE subject=?",
    )
    .bind(subject)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

/** Credits granted for one paid month of a plan, in micro-USD. */
export function monthlyGrantMicroUsd(plan: PaidWorkspacePlanId): number {
  return WORKSPACE_PLANS[plan].creditUsd * MICRO;
}

export { isPaidWorkspacePlanId };
