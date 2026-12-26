import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import { checkpointLimit, checkpointPage, isDiffMode, runCheckpoints, threadDiff } from "../../v1/diffs.js";
import { idempotencyKeySchema } from "../../v1/runs.js";
import { V1Forward } from "./services.js";
import { failure, isResponse, jsonResponse, readJsonObject, readRun, relay, requestUrl } from "./vcs-http.js";

export const DiffsGroupLive = HttpApiBuilder.group(ShibaApiV1, "diffs", (handlers) =>
  Effect.succeed(handlers
    .handleRaw("getThreadDiff", Effect.fn("Diffs.get")(function* ({ params, request }) {
      const mode = requestUrl(request).searchParams.get("mode") ?? "uncommitted";
      if (!isDiffMode(mode)) return failure(400, "invalid_request");
      const run = yield* readRun(params.threadId);
      return isResponse(run) ? run : { ok: true as const, diff: threadDiff(params.threadId, run, mode) };
    }))
    .handleRaw("listCheckpoints", Effect.fn("Diffs.listCheckpoints")(function* ({ params, request }) {
      const query = requestUrl(request).searchParams;
      const limit = checkpointLimit(query);
      if (limit === null) return failure(400, "invalid_limit");
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      const page = checkpointPage(run, query.get("cursor"), limit);
      return page ? { ok: true as const, ...page } : failure(400, "invalid_cursor");
    }))
    .handleRaw("restoreCheckpoint", Effect.fn("Diffs.restoreCheckpoint")(function* ({ params, request }) {
      const body = yield* readJsonObject(request);
      if (isResponse(body)) return body;
      const key = idempotencyKeySchema.safeParse(request.headers["idempotency-key"] ?? body.clientOperationId);
      if (!key.success) return failure(400, "invalid_idempotency_key");
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      const checkpoint = runCheckpoints(run).find((candidate) => candidate.id === params.checkpointId);
      if (!checkpoint) return failure(404, "checkpoint_not_found");
      const forward = yield* V1Forward;
      // In-place restore is refused by every harness (no conversation rollback); fork mints an approval-gated run from the ref.
      const response = yield* Effect.promise(() => forward("POST", `/api/runs/${encodeURIComponent(params.threadId)}/fork`, {
        checkpoint: checkpoint.ref, ...(key.data ? { commandId: `v1:restore:${params.threadId}:${checkpoint.id}:${key.data}` } : {}),
      }));
      if (!response.ok) return relay(response);
      const queued = yield* Effect.promise(() => response.json() as Promise<{ approvalId?: string }>);
      return jsonResponse({ ok: true, result: { threadId: params.threadId, checkpointId: checkpoint.id, status: "waiting",
        approvalId: queued.approvalId } }, 202);
    }))));
