import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { isActiveStatus, type DelegatedRun, type UsageBudgetPolicy } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { resolveInstanceType, type InstanceType } from "../../instance-type.js";
import { meterSandboxRun } from "../../sandbox-metering.js";
import { defaultUsageBudgetPolicy } from "../../usage.js";
import { evaluateUsageBudget } from "../../usage-budget.js";
import { readAllRuns, readRun } from "../../v1/runs.js";
import { V1Forward, WorkerEnv } from "./services.js";

const DAY_MS = 86_400_000;
const micros = (usd: number | undefined) => Math.round((usd ?? 0) * 1_000_000);

export function threadUsage(run: DelegatedRun, policy?: UsageBudgetPolicy, now = Date.now(), instanceType?: InstanceType) {
  const harness = run.route?.harness ?? "";
  const subscription = run.authAccount !== undefined;
  const started = run.signals?.find((signal) => signal.kind === "harness.started")?.at ?? run.createdAt;
  const cost = micros(run.usage?.costUsd);
  const meter = meterSandboxRun(run, now, instanceType);
  return { totalCostMicros: cost + micros(meter.costUsd), spendLimitMicros: policy?.perRunLimitUsd == null ? null : micros(policy.perRunLimitUsd), threadVersion: run.generation, llmCostMicros: cost,
    vmCostMicros: micros(meter.costUsd), vmCostSource: meter.provenance?.source ?? null, vmCostStatus: meter.status,
    vmCostProvenance: meter.provenance, vmCostUpdatedAt: meter.provenance?.endedAt ?? null,
    vmCpuSeconds: meter.cpuSeconds, vmRamGbSeconds: meter.ramGbSeconds, vmDiskGbSeconds: meter.diskGbSeconds, runCount: 1,
    usesCodexSubscription: subscription && harness.startsWith("codex"),
    usesGrokSubscription: subscription && harness.startsWith("grok"),
    usesClaudeCodeSubscription: subscription && harness.startsWith("claude"),
    usesByok: !subscription && (run.route?.connectionId ?? null) !== null, usesGateway: false as boolean,
    inputTokens: run.usage?.inputTokens ?? 0, outputTokens: run.usage?.outputTokens ?? 0,
    latestContextTokens: 0, latestContextSource: null, topModel: run.route?.modelId ?? null,
    runtimeMs: isActiveStatus(run.status) ? 0 : Math.max(0, run.updatedAt - started) };
}

export const BillingGroupLive = HttpApiBuilder.group(ShibaApiV1, "billing", (handlers) =>
  Effect.succeed(handlers
    .handle("threadUsage", ({ params }) => Effect.gen(function* () {
      const env = yield* WorkerEnv;
      const forward = yield* V1Forward;
      const ctx = { forward };
      return yield* Effect.promise(async () => {
        const run = await readRun(ctx, params.threadId);
        if (run instanceof Response) return HttpServerResponse.fromWeb(run);
        const response = await forward("GET", "/api/usage/budget");
        if (!response.ok) return HttpServerResponse.fromWeb(response);
        const { policy } = await response.json() as { policy: UsageBudgetPolicy };
        return { ok: true as const, usage: threadUsage(run, policy, Date.now(), resolveInstanceType(env.INSTANCE_TYPE)) };
      });
    }))
    // Single-tenant, no Stripe: one fixed self-hosted plan. Sandbox sleepAfter is 1m; the schema floor is 5.
    .handle("plan", () => Effect.succeed({ ok: true as const, plan: { plan: "scale", billingInterval: "monthly", sandboxIdleMinutes: 5, seatCount: 1 } }))
    .handle("orgUsage", () => Effect.gen(function* () {
      const env = yield* WorkerEnv;
      const forward = yield* V1Forward;
      return yield* Effect.promise(async () => {
        const runs = await readAllRuns({ forward });
        if (runs instanceof Response) return HttpServerResponse.fromWeb(runs);
        const reported = runs.filter((run) => run.usage !== undefined);
        return { ok: true as const, usage: { orgId: "self-hosted",
          totalCostMicros: runs.reduce((n, run) => n + micros(run.usage?.costUsd) + micros(meterSandboxRun(run, Date.now(), resolveInstanceType(env.INSTANCE_TYPE)).costUsd), 0),
          inputTokens: reported.reduce((n, run) => n + (run.usage?.inputTokens ?? 0), 0),
          outputTokens: reported.reduce((n, run) => n + (run.usage?.outputTokens ?? 0), 0),
          events: reported.length } };
      });
    }))
    .handle("summary", () => Effect.gen(function* () {
      const env = yield* WorkerEnv;
      const forward = yield* V1Forward;
      return yield* Effect.promise(async () => {
        const runs = await readAllRuns({ forward });
        if (runs instanceof Response) return HttpServerResponse.fromWeb(runs);
        // Credits are USD; policy periods are UTC and include live compute estimates.
        const now = Date.now();
        const response = await forward("GET", "/api/usage/budget");
        if (!response.ok) return HttpServerResponse.fromWeb(response);
        const { policy = defaultUsageBudgetPolicy(env) } = await response.json() as { policy?: UsageBudgetPolicy };
        const meter = (run: DelegatedRun) => meterSandboxRun(run, now, resolveInstanceType(env.INSTANCE_TYPE));
        const state = evaluateUsageBudget(policy, runs, now, meter);
        const budget = policy.dailyLimitUsd;
        const usedUsd = state.today.totalUsd;
        const todayUsd = state.today.totalUsd;
        const heldUsd = runs.filter((run) => isActiveStatus(run.status)).reduce((sum, run) => sum + (run.usage?.costUsd ?? 0) + meter(run).costUsd, 0);
        const todayStart = now - (now % DAY_MS);
        const remainingToday = budget === null ? null : Math.max(0, budget - todayUsd);
        return { ok: true as const, billing: { customerId: "self-hosted", featureId: "self-hosted",
          grantedCredits: budget ?? 0, remainingCredits: remainingToday ?? 0, usedCredits: usedUsd, heldCredits: heldUsd,
          available: !state.blocked,
          nextResetAt: budget === null ? null : new Date(todayStart + DAY_MS).toISOString(),
          includedPeriodStart: budget === null ? null : new Date(todayStart).toISOString(),
          includedCredits: budget ?? 0, remainingIncludedCredits: remainingToday ?? 0, prepaidCredits: 0,
          dailyIncludedCredits: budget, remainingDailyIncludedCredits: remainingToday, creditsNeededToStartRun: 0 } };
      });
    }))));
