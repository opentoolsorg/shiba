import { z } from "zod";

/** Whole-dollar bounds for one prepaid credit top-up through Stripe Checkout. */
export const WORKSPACE_TOP_UP_MIN_USD = 5;
export const WORKSPACE_TOP_UP_MAX_USD = 500;

export function isValidWorkspaceTopUpUsd(amountUsd: unknown): amountUsd is number {
  return (
    typeof amountUsd === "number" &&
    Number.isSafeInteger(amountUsd) &&
    amountUsd >= WORKSPACE_TOP_UP_MIN_USD &&
    amountUsd <= WORKSPACE_TOP_UP_MAX_USD
  );
}

export const workspaceTopUpSchema = z.strictObject({
  id: z.string(),
  amountUsd: z.number().nonnegative(),
  status: z.enum(["pending", "succeeded", "failed", "expired"]),
  createdAt: z.number(),
  settledAt: z.number().nullable(),
});
export type WorkspaceTopUp = z.infer<typeof workspaceTopUpSchema>;

/**
 * Shiba Cloud plans, priced per organization (team workspace), not per seat.
 * The people limit is a plan cap. Clients pay their model provider directly,
 * so the monthly credits cover compute such as task sandboxes. Unused plan
 * credits stay on the ledger while the organization exists.
 */
export const WORKSPACE_PLAN_IDS = ["trial", "starter", "business", "scale"] as const;
export type WorkspacePlanId = (typeof WORKSPACE_PLAN_IDS)[number];
export type PaidWorkspacePlanId = Exclude<WorkspacePlanId, "trial">;

export interface WorkspacePlanDefinition {
  id: WorkspacePlanId;
  name: string;
  /** Monthly price in whole USD; 0 for the trial. */
  priceUsd: number;
  /** Credits granted each paid month, or once for the trial. */
  creditUsd: number;
  maxPeople: number;
}

export const WORKSPACE_TRIAL_DAYS = 14;

export const WORKSPACE_PLANS: Record<WorkspacePlanId, WorkspacePlanDefinition> = {
  trial: { id: "trial", name: "Trial", priceUsd: 0, creditUsd: 5, maxPeople: 3 },
  starter: { id: "starter", name: "Starter", priceUsd: 49, creditUsd: 15, maxPeople: 10 },
  business: { id: "business", name: "Business", priceUsd: 99, creditUsd: 40, maxPeople: 25 },
  scale: { id: "scale", name: "Scale", priceUsd: 299, creditUsd: 120, maxPeople: 60 },
};

export function isPaidWorkspacePlanId(value: unknown): value is PaidWorkspacePlanId {
  return value === "starter" || value === "business" || value === "scale";
}

export const workspacePlanSchema = z.strictObject({
  plan: z.enum(WORKSPACE_PLAN_IDS),
  /** `expired` is a trial past its end date. */
  status: z.enum(["trialing", "active", "past_due", "canceled", "expired"]),
  maxPeople: z.number().int().positive(),
  monthlyCreditUsd: z.number().nonnegative(),
  /** End of the trial or of the current paid month. */
  periodEnd: z.number().nullable(),
});
export type WorkspacePlan = z.infer<typeof workspacePlanSchema>;

/**
 * `GET /api/billing`. Credits are prepaid USD; spend is what this workspace's
 * runs cost the deployment since billing started. Stripe ids stay Worker-side.
 */
export const workspaceBillingSchema = z.strictObject({
  enabled: z.boolean(),
  missing: z.array(z.string()),
  mode: z.enum(["test", "live"]).nullable(),
  creditedUsd: z.number(),
  spentUsd: z.number(),
  /** Live cost of runs still executing; not yet debited. */
  pendingUsd: z.number(),
  balanceUsd: z.number(),
  exhausted: z.boolean(),
  hasCustomer: z.boolean(),
  since: z.number().nullable(),
  topUps: z.array(workspaceTopUpSchema),
  limits: z.strictObject({ minUsd: z.number(), maxUsd: z.number() }),
  /** Team workspaces only: the organization's plan, or null before it has one. */
  plan: workspacePlanSchema.nullable().optional(),
});
export type WorkspaceBilling = z.infer<typeof workspaceBillingSchema>;
