import { z } from "zod";

/** The periods `GET /api/usage/breakdown` answers for, in days. */
export const USAGE_BREAKDOWN_PERIODS = [7, 30, 90] as const;
export type UsageBreakdownPeriod = (typeof USAGE_BREAKDOWN_PERIODS)[number];
export const USAGE_BREAKDOWN_DEFAULT_PERIOD: UsageBreakdownPeriod = 30;

export function isUsageBreakdownPeriod(value: unknown): value is UsageBreakdownPeriod {
  return typeof value === "number" && (USAGE_BREAKDOWN_PERIODS as readonly number[]).includes(value);
}

/** One bucket of spend. A null key means the record did not say. */
export const usageBreakdownRowSchema = z.strictObject({
  key: z.string().nullable(),
  label: z.string(),
  costUsd: z.number(),
  runs: z.number(),
});
export type UsageBreakdownRow = z.infer<typeof usageBreakdownRowSchema>;

/**
 * `GET /api/usage/breakdown`. `source: "ledger"` reads what the prepaid
 * credit ledger debited; `source: "runs"` reads the caller's own retained run
 * records when credits are off. `visibility: "self"` means the caller sees
 * only their own work, which is what a team member who is not an owner or
 * admin gets.
 */
export const usageBreakdownSchema = z.strictObject({
  periodDays: z.number(),
  since: z.number(),
  generatedAt: z.number(),
  scope: z.enum(["personal", "team"]),
  visibility: z.enum(["everyone", "self"]),
  source: z.enum(["ledger", "runs"]),
  totalUsd: z.number(),
  runs: z.number(),
  byPerson: z.array(usageBreakdownRowSchema),
  byEmployee: z.array(usageBreakdownRowSchema),
  byThread: z.array(usageBreakdownRowSchema),
  byAutomation: z.array(usageBreakdownRowSchema),
  byModel: z.array(usageBreakdownRowSchema),
});
export type UsageBreakdown = z.infer<typeof usageBreakdownSchema>;

/** Fractions of prepaid credits or a monthly budget that raise an alert. */
export const USAGE_ALERT_THRESHOLDS = [0.7, 0.9] as const;
