import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { isActiveStatus, type DelegatedRun } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { publicRunMessage, runTimedOut } from "../../public-error.js";
import { v1RunQueueBody } from "../../v1/run-intake.js";
import { runActivity, runDeliverableFields, runMessages, runStatus } from "../../v1/runs.js";
import { CurrentPrincipal, V1Forward } from "./services.js";

const bad = (error: "invalid_thread" | "invalid_limit" | "invalid_cursor" | "invalid_request" | "invalid_idempotency_key") =>
  Effect.fail({ ok: false as const, error });
const notFound = (error: "run_not_found" | "run_failure_not_found") => Effect.fail({ ok: false as const, error });
const conflict = (error: "run_active" | "environment_discarded") => Effect.fail({ ok: false as const, error });

const passthrough = (response: Response) => HttpServerResponse.fromWeb(response);
const iso = (at: number) => new Date(at).toISOString();
const first = (value: string | readonly string[] | undefined) => typeof value === "string" || value === undefined ? value : value[0];
const validLimit = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 100;

/** Until threads have their own registry, a thread owns exactly its namesake run. */
const readRun = (threadId: string, runId?: string) => Effect.gen(function* () {
  const forward = yield* V1Forward;
  if (runId !== undefined && runId !== threadId) return yield* notFound("run_not_found");
  const response = yield* Effect.promise(() => forward("GET", `/api/runs/${encodeURIComponent(threadId)}`));
  if (response.status === 404) return yield* notFound("run_not_found");
  if (!response.ok) return passthrough(response);
  return (yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>)).run;
});

const withRun = <A, E, R>(threadId: string, runId: string | undefined, use: (run: DelegatedRun) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const run = yield* readRun(threadId, runId);
    if (HttpServerResponse.isHttpServerResponse(run)) return run;
    return yield* use(run);
  });

const finishedAt = (run: DelegatedRun) => isActiveStatus(run.status) ? null : iso(run.updatedAt);

/** The legacy handler read the body with `request.json()` after the run lookup; keep that order and tolerance. */
const readBody = (request: { readonly text: Effect.Effect<string, unknown> }) => Effect.gen(function* () {
  const parsed = yield* request.text.pipe(
    Effect.flatMap((text) => Effect.try(() => JSON.parse(text) as unknown)),
    Effect.catch(() => bad("invalid_request")),
  );
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return yield* bad("invalid_request");
  const body = parsed as Record<string, unknown>;
  const operationId = body.clientOperationId;
  if (operationId !== undefined && (typeof operationId !== "string" || !operationId.trim() || operationId.length > 64)) {
    return yield* bad("invalid_request");
  }
  return body;
});

export const RunsGroupLive = HttpApiBuilder.group(ShibaApiV1, "runs", (handlers) =>
  Effect.succeed(handlers
    .handle("state", ({ params }) => withRun(params.threadId, undefined, (run) => Effect.sync(() => {
      const messages = runMessages(run);
      return {
        ok: true as const,
        run: { runId: params.threadId, status: runStatus(run), finishedAt: finishedAt(run), ...runDeliverableFields(run),
          userMessage: messages[0]!, assistantMessage: messages[1] ?? null },
      };
    })))
    .handle("active", ({ params }) => withRun(params.threadId, undefined, (run) => Effect.succeed({
      ok: true as const,
      activeRun: isActiveStatus(run.status) ? { runId: params.threadId, status: runStatus(run) } : null,
    })))
    .handle("list", ({ params, query }) => withRun(params.threadId, undefined, (run) => Effect.gen(function* () {
      const limit = first(query.limit);
      if (limit !== undefined && !validLimit(limit)) return yield* bad("invalid_limit");
      if (query.cursor !== undefined) return yield* bad("invalid_cursor");
      const startedAt = run.signals?.find((signal) => signal.kind === "harness.started")?.at;
      return {
        ok: true as const, nextCursor: null,
        runs: [{ id: params.threadId, threadId: params.threadId, status: runStatus(run), ...runDeliverableFields(run),
          createdAt: iso(run.createdAt), startedAt: startedAt !== undefined ? iso(startedAt) : null, finishedAt: finishedAt(run) }],
      };
    })))
    .handle("failure", ({ params }) => withRun(params.threadId, params.runId, (run) => Effect.gen(function* () {
      if (runStatus(run) !== "failed") return yield* notFound("run_failure_not_found");
      return {
        ok: true as const,
        detail: { code: run.errorCode ?? "unknown", message: publicRunMessage(run) ?? "Sorry, an error occurred", timedOut: runTimedOut(run) },
      };
    })))
    .handle("activityBounds", ({ params }) => withRun(params.threadId, params.runId, (run) => Effect.sync(() => {
      const items = runActivity(run);
      const firstActivityAt = items[0]?.createdAt ?? null;
      const lastActivityAt = items.at(-1)?.createdAt ?? null;
      const durationMs = firstActivityAt && lastActivityAt ? Math.max(0, Date.parse(lastActivityAt) - Date.parse(firstActivityAt)) : null;
      return { ok: true as const, bounds: { firstActivityAt, lastActivityAt, durationMs } };
    })))
    .handle("activity", ({ params, query }) => withRun(params.threadId, params.runId, (run) => Effect.gen(function* () {
      const items = runActivity(run);
      const firstActivityAt = items[0]?.createdAt ?? null;
      const lastActivityAt = items.at(-1)?.createdAt ?? null;
      const durationMs = firstActivityAt && lastActivityAt ? Math.max(0, Date.parse(lastActivityAt) - Date.parse(firstActivityAt)) : null;
      const limit = first(query.limit) ?? "100";
      const cursor = first(query.cursor) ?? null;
      const pagination = first(query.pagination);
      if (!validLimit(limit) || (pagination !== undefined && pagination !== "cursor")) return yield* bad("invalid_request");
      const offset = cursor === null ? 0 : items.findIndex((item) => item.id === cursor) + 1;
      if (cursor !== null && offset === 0) return yield* bad("invalid_cursor");
      const page = items.slice(offset, offset + Number(limit));
      const hasMore = offset + page.length < items.length;
      return {
        ok: true as const, items: page, hasMore, nextCursor: hasMore ? page.at(-1)!.id : null,
        activitySpanDurationMs: durationMs, activeDurationMs: null, activeDurationProvenance: "unknown" as const,
      };
    })))
    .handleRaw("stop", ({ params, request }) => withRun(params.threadId, undefined, () => Effect.gen(function* () {
      const forward = yield* V1Forward;
      const body = yield* readBody(request);
      if (typeof body.runId !== "string" || !body.runId) return yield* bad("invalid_request");
      if (body.runId !== params.threadId) return yield* notFound("run_not_found");
      const response = yield* Effect.promise(() => forward("DELETE", `/api/runs/${encodeURIComponent(params.threadId)}`));
      if (!response.ok) return passthrough(response);
      const stopped = (yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>)).run;
      return { ok: true as const, result: { threadId: params.threadId, runId: params.threadId, status: runStatus(stopped) } };
    })))
    .handleRaw("retry", ({ params, request }) => withRun(params.threadId, undefined, (run) => Effect.gen(function* () {
      const forward = yield* V1Forward;
      const principal = yield* CurrentPrincipal;
      const body = yield* readBody(request);
      if (isActiveStatus(run.status)) return yield* conflict("run_active");
      // T68: a finished run's sealed env is discarded, so a retry can't carry it — refuse rather than run without it.
      if (run.envDigest !== undefined) return yield* conflict("environment_discarded");
      const key = request.headers["idempotency-key"] ?? body.clientOperationId;
      if (key !== undefined && (typeof key !== "string" || !key.trim() || key.length > 128)) return yield* bad("invalid_idempotency_key");
      const response = yield* Effect.promise(() => forward("POST", "/api/runs", v1RunQueueBody(principal, {
        repoUrl: run.repoUrl,
        task: run.task,
        baseBranch: run.baseBranch,
        publishPullRequest: run.publishPullRequest,
        ...(run.route
          ? { harness: run.route.harness, codingModel: run.route.modelId, connectionId: run.route.connectionId }
          : {}),
        ...(run.route?.reasoningEffort ? { reasoningEffort: run.route.reasoningEffort } : {}),
        ...(run.runSetup === true ? { runSetup: true } : {}),
        ...(run.attachments?.length ? { attachments: run.attachments } : {}),
        ...(run.authAccount ? { authAccount: run.authAccount } : {}),
        ...(run.runtime ? { runtime: run.runtime } : {}),
        ...(run.targetMachineId ? { targetMachineId: run.targetMachineId } : {}),
        ...(run.testCommand ? { testCommand: run.testCommand } : {}),
        ...(run.expectedDeliverables !== undefined ? { expectedDeliverables: [...run.expectedDeliverables] } : {}),
        ...(key ? { commandId: `v1:retry:${params.threadId}:${key}` } : {}),
      })));
      if (!response.ok) return passthrough(response);
      const queued = yield* Effect.promise(() => response.json() as Promise<{ approvalId?: string }>);
      return { ok: true as const, result: { threadId: params.threadId, status: "waiting" as const, ...(queued.approvalId !== undefined ? { approvalId: queued.approvalId } : {}) } };
    })))));
