import { Effect } from "effect";
import type { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { isActiveStatus, type DelegatedRun } from "@shiba/shared";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { pageLimit } from "../../v1/paging.js";
import { activityBounds, activityPage, idempotencyKeySchema, retryRequest, runActionSchema, runFailure, runRow, runState, runStatus } from "../../v1/runs.js";
import { CurrentPrincipal, V1Forward } from "./services.js";
import { isResponse, relay } from "./vcs-http.js";

const bad = (error: "invalid_thread" | "invalid_limit" | "invalid_cursor" | "invalid_request" | "invalid_idempotency_key") =>
  Effect.fail({ ok: false as const, error });
const notFound = (error: "run_not_found" | "run_failure_not_found") => Effect.fail({ ok: false as const, error });
const conflict = (error: "run_active" | "environment_discarded") => Effect.fail({ ok: false as const, error });

const first = (value: string | readonly string[] | undefined) => typeof value === "string" || value === undefined ? value : value[0];

/** Until threads have their own registry, a thread owns exactly its namesake run. */
const readRun = Effect.fn("Runs.read")(function* (threadId: string, runId?: string) {
  const forward = yield* V1Forward;
  if (runId !== undefined && runId !== threadId) return yield* notFound("run_not_found");
  const response = yield* Effect.promise(() => forward("GET", `/api/runs/${encodeURIComponent(threadId)}`));
  if (response.status === 404) return yield* notFound("run_not_found");
  if (!response.ok) return relay(response);
  return (yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>)).run;
});

/** Call it after the run lookup: the legacy handler answered a missing run before a bad body. */
const readAction = Effect.fn("Runs.readAction")(function* (request: HttpServerRequest.HttpServerRequest) {
  return yield* request.text.pipe(
    Effect.flatMap((text) => Effect.try(() => runActionSchema.parse(JSON.parse(text)))),
    Effect.catch(() => bad("invalid_request")),
  );
});

export const RunsGroupLive = HttpApiBuilder.group(ShibaApiV1, "runs", (handlers) =>
  Effect.succeed(handlers
    .handle("state", Effect.fn("Runs.state")(function* ({ params }) {
      const run = yield* readRun(params.threadId);
      return isResponse(run) ? run : { ok: true as const, run: runState(params.threadId, run) };
    }))
    .handle("active", Effect.fn("Runs.active")(function* ({ params }) {
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      return { ok: true as const, activeRun: isActiveStatus(run.status) ? { runId: params.threadId, status: runStatus(run) } : null };
    }))
    .handle("list", Effect.fn("Runs.list")(function* ({ params, query }) {
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      if (pageLimit(first(query.limit) ?? "100") === null) return yield* bad("invalid_limit");
      if (query.cursor !== undefined) return yield* bad("invalid_cursor");
      return { ok: true as const, nextCursor: null, runs: [runRow(params.threadId, run)] };
    }))
    .handle("failure", Effect.fn("Runs.failure")(function* ({ params }) {
      const run = yield* readRun(params.threadId, params.runId);
      if (isResponse(run)) return run;
      const detail = runFailure(run);
      return detail ? { ok: true as const, detail } : yield* notFound("run_failure_not_found");
    }))
    .handle("activityBounds", Effect.fn("Runs.activityBounds")(function* ({ params }) {
      const run = yield* readRun(params.threadId, params.runId);
      return isResponse(run) ? run : { ok: true as const, bounds: activityBounds(run) };
    }))
    .handle("activity", Effect.fn("Runs.activity")(function* ({ params, query }) {
      const run = yield* readRun(params.threadId, params.runId);
      if (isResponse(run)) return run;
      const page = activityPage(run, { limit: first(query.limit), cursor: first(query.cursor), pagination: first(query.pagination) });
      return typeof page === "string" ? yield* bad(page) : { ok: true as const, ...page };
    }))
    .handleRaw("stop", Effect.fn("Runs.stop")(function* ({ params, request }) {
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      const { runId } = yield* readAction(request);
      if (typeof runId !== "string" || !runId) return yield* bad("invalid_request");
      if (runId !== params.threadId) return yield* notFound("run_not_found");
      const forward = yield* V1Forward;
      const response = yield* Effect.promise(() => forward("DELETE", `/api/runs/${encodeURIComponent(params.threadId)}`));
      if (!response.ok) return relay(response);
      const stopped = (yield* Effect.promise(() => response.json() as Promise<{ run: DelegatedRun }>)).run;
      return { ok: true as const, result: { threadId: params.threadId, runId: params.threadId, status: runStatus(stopped) } };
    }))
    .handleRaw("retry", Effect.fn("Runs.retry")(function* ({ params, request }) {
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      const body = yield* readAction(request);
      if (isActiveStatus(run.status)) return yield* conflict("run_active");
      // A finished run's sealed env is discarded, so a retry can't carry it — refuse rather than run without it.
      if (run.envDigest !== undefined) return yield* conflict("environment_discarded");
      const key = idempotencyKeySchema.safeParse(request.headers["idempotency-key"] ?? body.clientOperationId);
      if (!key.success) return yield* bad("invalid_idempotency_key");
      const forward = yield* V1Forward;
      const principal = yield* CurrentPrincipal;
      const response = yield* Effect.promise(() => forward("POST", "/api/runs", retryRequest(principal, params.threadId, run, key.data)));
      if (!response.ok) return relay(response);
      const queued = yield* Effect.promise(() => response.json() as Promise<{ approvalId?: string }>);
      return { ok: true as const, result: { threadId: params.threadId, status: "waiting" as const, ...(queued.approvalId !== undefined ? { approvalId: queued.approvalId } : {}) } };
    }))));
