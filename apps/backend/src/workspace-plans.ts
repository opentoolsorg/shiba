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
  // One batch, so the trial and its credits commit together. A retry after a
  // lost answer still adds credits that a started trial is missing, once.
  const [inserted] = await db.batch([
    db
      .prepare(
        "INSERT OR IGNORE INTO workspace_plans (owner, plan_id, status, max_people, stripe_subscription_id, period_end, trial_used, updated_at) VALUES (?, 'trial', 'trialing', ?, NULL, ?, 1, ?)",
      )
      .bind(subject, trial.maxPeople, now + WORKSPACE_TRIAL_DAYS * DAY_MS, now),
    db
      .prepare(
        "INSERT OR IGNORE INTO workspace_billing_grants (entry_id, subject, period_key, plan_id, amount_micro_usd, recorded_at) SELECT ?, ?, 'trial', 'trial', ?, ? WHERE EXISTS (SELECT 1 FROM workspace_plans WHERE owner=? AND trial_used=1)",
      )
      .bind(
        `grant_${crypto.randomUUID().replaceAll("-", "")}`,
        subject,
        trial.creditUsd * MICRO,
        now,
        subject,
      ),
  ]);
  if (inserted?.meta.changes !== 1) {
    throw new WorkspacePlanError("This workspace already had a trial or has a plan.", 409);
  }
  const plan = await readWorkspacePlan(db, subject, now);
  if (plan === null) throw new WorkspacePlanError("The trial could not be read back.", 500);
  return plan;
}

/**
 * Records a paid plan from a signed Stripe event. A trial row becomes the paid plan.
 *
 * Stripe can deliver events late, twice or out of order, so an event never
 * moves the plan back. It is skipped when its subscription is already
 * canceled here, when an event that Stripe created later is already stored,
 * or when it names another subscription while the stored one is still live.
 * An event for another subscription that is older than the stored canceled
 * one is skipped too, so a replaced subscription never comes back.
 * A cancellation always applies to a live subscription, because it is final.
 * The billing period is not used as a version: a cancellation can shorten it.
 * Returns false when the event was skipped.
 */
export async function applyPaidPlan(
  db: D1Database,
  input: {
    subject: string;
    plan: PaidWorkspacePlanId;
    subscriptionId: string;
    status: StoredStatus;
    periodEnd: number | null;
    /** When Stripe created the event, in milliseconds. */
    eventAt?: number | null;
    now?: number;
  },
): Promise<boolean> {
  const now = input.now ?? Date.now();
  const result = await db
    .prepare(
      `INSERT INTO workspace_plans (owner, plan_id, status, max_people, stripe_subscription_id, period_end, stripe_event_at, trial_used, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(owner) DO UPDATE SET plan_id=excluded.plan_id, status=excluded.status, max_people=excluded.max_people,
        stripe_subscription_id=excluded.stripe_subscription_id,
        period_end=CASE WHEN workspace_plans.stripe_subscription_id IS excluded.stripe_subscription_id
          THEN COALESCE(excluded.period_end, workspace_plans.period_end) ELSE excluded.period_end END,
        stripe_event_at=COALESCE(excluded.stripe_event_at, workspace_plans.stripe_event_at), updated_at=excluded.updated_at
      WHERE workspace_plans.stripe_subscription_id IS NULL
        OR (workspace_plans.stripe_subscription_id = excluded.stripe_subscription_id
          AND workspace_plans.status <> 'canceled'
          AND (excluded.status = 'canceled' OR workspace_plans.stripe_event_at IS NULL OR excluded.stripe_event_at IS NULL
            OR excluded.stripe_event_at >= workspace_plans.stripe_event_at))
        OR (workspace_plans.stripe_subscription_id <> excluded.stripe_subscription_id AND workspace_plans.status = 'canceled'
          AND (workspace_plans.stripe_event_at IS NULL OR excluded.stripe_event_at IS NULL
            OR excluded.stripe_event_at >= workspace_plans.stripe_event_at))`,
    )
    .bind(
      input.subject,
      input.plan,
      input.status,
      WORKSPACE_PLANS[input.plan].maxPeople,
      input.subscriptionId,
      input.periodEnd,
      input.eventAt ?? null,
      now,
    )
    .run();
  return result.meta.changes === 1;
}

/**
 * Sets the first paid period of a subscription that has none yet. The first
 * invoice can lose the event-time order to its own Checkout event; this fills
 * only an empty period, so it never moves a stored period.
 */
export async function fillFirstPaidPeriod(
  db: D1Database,
  input: { subject: string; subscriptionId: string; periodEnd: number },
): Promise<void> {
  await db
    .prepare(
      "UPDATE workspace_plans SET period_end=? WHERE owner=? AND stripe_subscription_id=? AND status<>'canceled' AND period_end IS NULL",
    )
    .bind(input.periodEnd, input.subject, input.subscriptionId)
    .run();
}

/** How long one request may hold the claim while it asks Stripe for a session. */
const PLAN_CHECKOUT_CLAIM_MS = 60_000;
/** A plan Checkout lives 31 minutes: Stripe refuses less than 30. */
export const PLAN_CHECKOUT_TTL_MS = 31 * 60_000;

export type PlanCheckoutClaim =
  | { kind: "open"; plan: PaidWorkspacePlanId; url: string; sessionId: string }
  | { kind: "busy" }
  | { kind: "claimed"; claimId: string; expiresAt: number };

/**
 * Claims the organization's one plan Checkout. An open session comes back for
 * reuse; a claim that another request holds comes back busy. Only one request
 * at a time wins the atomic claim, so two clicks cannot open two subscriptions.
 */
export async function claimPlanCheckout(
  db: D1Database,
  subject: string,
  plan: PaidWorkspacePlanId,
  now = Date.now(),
): Promise<PlanCheckoutClaim> {
  const row = await db
    .prepare(
      "SELECT plan_id, session_id, url, expires_at FROM workspace_plan_checkouts WHERE owner=?",
    )
    .bind(subject)
    .first<{
      plan_id: PaidWorkspacePlanId;
      session_id: string | null;
      url: string | null;
      expires_at: number;
    }>();
  if (row !== null && row.expires_at > now) {
    return row.url !== null && row.session_id !== null
      ? { kind: "open", plan: row.plan_id, url: row.url, sessionId: row.session_id }
      : { kind: "busy" };
  }
  const claimId = crypto.randomUUID();
  const result = await db
    .prepare(
      `INSERT INTO workspace_plan_checkouts (owner, plan_id, session_id, url, claim_id, expires_at, created_at)
      VALUES (?, ?, NULL, NULL, ?, ?, ?)
      ON CONFLICT(owner) DO UPDATE SET plan_id=excluded.plan_id, session_id=NULL, url=NULL, claim_id=excluded.claim_id,
        expires_at=excluded.expires_at, created_at=excluded.created_at
      WHERE workspace_plan_checkouts.expires_at <= ?`,
    )
    .bind(subject, plan, claimId, now + PLAN_CHECKOUT_CLAIM_MS, now, now)
    .run();
  return result.meta.changes === 1
    ? { kind: "claimed", claimId, expiresAt: now + PLAN_CHECKOUT_TTL_MS }
    : { kind: "busy" };
}

/**
 * Stores the session that a claim created, so the next click reuses it.
 * Returns false when the claim no longer belongs to this request.
 */
export async function savePlanCheckout(
  db: D1Database,
  subject: string,
  claimId: string,
  session: { id: string; url: string; expiresAt: number },
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE workspace_plan_checkouts SET session_id=?, url=?, expires_at=? WHERE owner=? AND claim_id=?",
    )
    .bind(session.id, session.url, session.expiresAt, subject, claimId)
    .run();
  return result.meta.changes === 1;
}

/** Frees a claim whose Stripe call failed. */
export async function releasePlanCheckout(
  db: D1Database,
  subject: string,
  claimId: string,
): Promise<void> {
  await db
    .prepare("DELETE FROM workspace_plan_checkouts WHERE owner=? AND claim_id=?")
    .bind(subject, claimId)
    .run();
}

/** Forgets a session once Stripe completed or expired it. */
export async function closePlanCheckout(
  db: D1Database,
  subject: string,
  sessionId: string,
): Promise<void> {
  await db
    .prepare("DELETE FROM workspace_plan_checkouts WHERE owner=? AND session_id=?")
    .bind(subject, sessionId)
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

/** Credits granted for one paid month of a plan, in micro-USD. */
export function monthlyGrantMicroUsd(plan: PaidWorkspacePlanId): number {
  return WORKSPACE_PLANS[plan].creditUsd * MICRO;
}
