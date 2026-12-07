import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { MAX_COMMAND_RECEIPTS, stableHash } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { tryRunPromise } from "../../../effect/runtime.js";
import { agentCliCatalog } from "../../../harness/catalog.js";
import { videoCapabilityForUser } from "../../../tools/video-gen.js";
import { CurrentPrincipal, WorkerEnv } from "../services.js";

const OPERATIONS = [
  ["listThreadMessages", "GET", "/threads/{id}/messages"],
  ["exportThreadTranscript", "GET", "/threads/{id}/export"],
  ["listThreadRuns", "GET", "/threads/{id}/runs"],
  ["getThreadRunState", "GET", "/threads/{id}/run-state"],
  ["getActiveRun", "GET", "/threads/{id}/active-run"],
  ["stopRun", "POST", "/threads/{id}/stop"],
  ["retryThread", "POST", "/threads/{id}/retry"],
  ["getRunFailure", "GET", "/threads/{id}/runs/{runId}/failure"],
  ["listRunActivity", "GET", "/threads/{id}/runs/{runId}/activity"],
  ["getRunActivityBounds", "GET", "/threads/{id}/runs/{runId}/activity/bounds"],
  ["listThreadQuestions", "GET", "/threads/{id}/questions"],
  ["getModelProviders", "GET", "/model-providers"],
  ["getCapabilities", "GET", "/capabilities"],
] as const;

export const SystemGroupLive = HttpApiBuilder.group(ShibaApiV1, "system", (handlers) =>
  Effect.succeed(handlers
    .handle("capabilities", () => Effect.gen(function* () {
      const env = yield* WorkerEnv;
      const principal = yield* CurrentPrincipal;
      const catalog = agentCliCatalog(env);
      const video = yield* tryRunPromise(() => videoCapabilityForUser(env, principal.apiKey ? null : principal.principal)).pipe(Effect.orDie);
      return {
        ok: true as const, principalId: principal.principal, video,
        orgId: principal.orgId, projectIds: null, permissions: null,
        operations: OPERATIONS.map(([operationId, method, path]) => ({ operationId, method, path: `/api/v1${path}`, permissions: [] })),
        availability: { runs: principal.apiKey === undefined, models: catalog.length > 0, questions: false, compaction: false,
          fullTranscripts: false, operationReceipts: false, threadMetadata: false },
        // Zero means no time-based retention guarantee; receipts are count-bounded, not seven-day records.
        limits: { eventRetentionDays: 0, idempotencyRetentionDays: 0, credentialLifetimeDays: 0,
          credentialOverlapHours: 0, attachmentMaxBytes: 0, commandReceiptMaxCount: MAX_COMMAND_RECEIPTS },
      };
    }))
    .handle("modelProviders", () => Effect.gen(function* () {
      const env = yield* WorkerEnv;
      const catalog = agentCliCatalog(env);
      const models = [...new Set(catalog.map((entry) => entry.defaultModel))].map((id) => ({
        id, name: id, provider: id.split("/")[0] ?? "unknown",
      }));
      const providers = ["openai", "anthropic", "google", "xai", "deepseek", "openrouter"].flatMap((provider) => {
        const model = models.find((entry) => entry.provider === provider);
        return model ? [{ provider, label: provider, defaultModelId: model.id }] : [];
      });
      return {
        ok: true as const, modelConfigurationRevision: stableHash(models), providers, models,
        runConfig: { defaultModelId: env.CODING_MODEL || catalog[0]?.defaultModel || "unconfigured",
          defaultReasoning: "off", defaultSpeed: "standard", defaultsVersion: 1, providerMappingsVersion: 1,
          modelFallbackIds: [], reasoningOptions: [], speedOptions: ["standard"] },
      };
    }))
    .handle("operation", () =>
      Effect.fail({ ok: false as const, error: "not_implemented" as const, detail: "Command receipts are not exposed by the orchestrator read API." }))));
