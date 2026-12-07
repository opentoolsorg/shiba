import { Schema } from "effect";

const VmCostStatus = Schema.Literals(["estimated", "not_applicable", "not_started", "unavailable"]);

export const PlanResponse = Schema.Struct({
  ok: Schema.Literal(true),
  plan: Schema.Struct({
    plan: Schema.String,
    billingInterval: Schema.String,
    sandboxIdleMinutes: Schema.Number,
    seatCount: Schema.Number,
  }),
}).annotate({ identifier: "V1BillingPlan" });

export const BillingSummaryResponse = Schema.Struct({
  ok: Schema.Literal(true),
  billing: Schema.Struct({
    customerId: Schema.String,
    featureId: Schema.String,
    grantedCredits: Schema.Number,
    remainingCredits: Schema.Number,
    usedCredits: Schema.Number,
    heldCredits: Schema.Number,
    available: Schema.Boolean,
    nextResetAt: Schema.NullOr(Schema.String),
    includedPeriodStart: Schema.NullOr(Schema.String),
    includedCredits: Schema.Number,
    remainingIncludedCredits: Schema.Number,
    prepaidCredits: Schema.Number,
    dailyIncludedCredits: Schema.NullOr(Schema.Number),
    remainingDailyIncludedCredits: Schema.NullOr(Schema.Number),
    creditsNeededToStartRun: Schema.Number,
  }),
}).annotate({ identifier: "V1BillingSummary" });

export const OrgUsageResponse = Schema.Struct({
  ok: Schema.Literal(true),
  usage: Schema.Struct({
    orgId: Schema.String,
    totalCostMicros: Schema.Number,
    inputTokens: Schema.Number,
    outputTokens: Schema.Number,
    events: Schema.Number,
  }),
}).annotate({ identifier: "V1OrgUsage" });

export const ThreadUsageResponse = Schema.Struct({
  ok: Schema.Literal(true),
  usage: Schema.Struct({
    totalCostMicros: Schema.Number,
    spendLimitMicros: Schema.NullOr(Schema.Number),
    threadVersion: Schema.Number,
    llmCostMicros: Schema.Number,
    vmCostMicros: Schema.Number,
    vmCostSource: Schema.NullOr(Schema.Literal("instance-type-rates")),
    vmCostStatus: VmCostStatus,
    vmCostProvenance: Schema.NullOr(Schema.Struct({
      source: Schema.Literal("instance-type-rates"),
      instanceType: Schema.String,
      pricingVersion: Schema.String,
      startedAt: Schema.NullOr(Schema.Number),
      endedAt: Schema.NullOr(Schema.Number),
    })),
    vmCostUpdatedAt: Schema.NullOr(Schema.Number),
    vmCpuSeconds: Schema.Number,
    vmRamGbSeconds: Schema.Number,
    vmDiskGbSeconds: Schema.Number,
    runCount: Schema.Number,
    usesCodexSubscription: Schema.Boolean,
    usesGrokSubscription: Schema.Boolean,
    usesClaudeCodeSubscription: Schema.Boolean,
    usesByok: Schema.Boolean,
    usesGateway: Schema.Boolean,
    inputTokens: Schema.Number,
    outputTokens: Schema.Number,
    latestContextTokens: Schema.Number,
    latestContextSource: Schema.Null,
    topModel: Schema.NullOr(Schema.String),
    runtimeMs: Schema.Number,
  }),
}).annotate({ identifier: "V1ThreadUsage" });
