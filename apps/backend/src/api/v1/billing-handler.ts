import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import type { UsageBudgetPolicy } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { resolveInstanceType } from "../../instance-type.js";
import { defaultUsageBudgetPolicy } from "../../usage.js";
import { billingSummary, orgUsage, threadUsage } from "../../v1/billing.js";
import { readAllRuns, readRun } from "../../v1/runs.js";
import { V1Forward, WorkerEnv } from "./services.js";
import { isResponse, relay } from "./vcs-http.js";

const readPolicy = Effect.fn("Billing.readPolicy")(function* () {
  const forward = yield* V1Forward;
  const response = yield* Effect.promise(() => forward("GET", "/api/usage/budget"));
  if (!response.ok) return relay(response);
  return yield* Effect.promise(() => response.json() as Promise<{ policy?: UsageBudgetPolicy }>);
});

export const BillingGroupLive = HttpApiBuilder.group(ShibaApiV1, "billing", (handlers) =>
  Effect.succeed(handlers
    .handle("threadUsage", Effect.fn("Billing.threadUsage")(function* ({ params }) {
      const env = yield* WorkerEnv;
      const forward = yield* V1Forward;
      const run = yield* Effect.promise(() => readRun({ forward }, params.threadId));
      if (run instanceof Response) return relay(run);
      const budget = yield* readPolicy();
      if (isResponse(budget)) return budget;
      return { ok: true as const, usage: threadUsage(run, budget.policy, Date.now(), resolveInstanceType(env.INSTANCE_TYPE)) };
    }))
    // Single-tenant, no Stripe: one fixed self-hosted plan. Sandbox sleepAfter is 1m; the schema floor is 5.
    .handle("plan", () => Effect.succeed({ ok: true as const, plan: { plan: "scale", billingInterval: "monthly", sandboxIdleMinutes: 5, seatCount: 1 } }))
    .handle("orgUsage", Effect.fn("Billing.orgUsage")(function* () {
      const env = yield* WorkerEnv;
      const forward = yield* V1Forward;
      const runs = yield* Effect.promise(() => readAllRuns({ forward }));
      if (runs instanceof Response) return relay(runs);
      return { ok: true as const, usage: orgUsage(runs, Date.now(), resolveInstanceType(env.INSTANCE_TYPE)) };
    }))
    .handle("summary", Effect.fn("Billing.summary")(function* () {
      const env = yield* WorkerEnv;
      const forward = yield* V1Forward;
      const runs = yield* Effect.promise(() => readAllRuns({ forward }));
      if (runs instanceof Response) return relay(runs);
      const budget = yield* readPolicy();
      if (isResponse(budget)) return budget;
      const policy = budget.policy ?? defaultUsageBudgetPolicy(env);
      return { ok: true as const, billing: billingSummary(runs, policy, Date.now(), resolveInstanceType(env.INSTANCE_TYPE)) };
    }))));
