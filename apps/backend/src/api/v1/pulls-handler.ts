import { Effect } from "effect";
import type { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import type { DelegatedRun } from "@shiba/shared";
import type { z } from "zod";
import { ShibaApiV1 } from "@shiba/shared/api/v1";
import type { Env } from "../../env.js";
import { isTimeoutError } from "../../http-retry.js";
import { createPullSchema, markPullReady, mergePullSchema, publishedPull, pullActionSchema, pullComments, pullStatus, pullSummary, reviewLoopSchema, type PullRef } from "../../v1/pulls.js";
import { WorkerEnv } from "./services.js";
import { failure, forwardRun, isResponse, jsonResponse, readJsonObject, readRun } from "./vcs-http.js";

function githubFailure(error: unknown) {
  if (error instanceof Error && error.name === "AbortError") {
    return failure(499, "cancelled", { userMessage: "The GitHub request was cancelled." });
  }
  if (isTimeoutError(error) || (error instanceof Error && /status 408|timed out/i.test(error.message))) {
    return failure(504, "github_timeout", { userMessage: "GitHub timed out. Retry in a moment.", timedOut: true });
  }
  const status = Number((error instanceof Error ? error.message : "").replace("github_", ""));
  return failure(status === 404 ? 404 : 502, "github_request_failed", { userMessage: "GitHub could not complete that request." });
}

/** The body is checked before the run lookup, as the legacy group did. */
const readAction = Effect.fn("Pulls.readAction")(function* (threadId: string, request: HttpServerRequest.HttpServerRequest, schema: z.ZodType = pullActionSchema) {
  const body = yield* readJsonObject(request);
  if (isResponse(body)) return body;
  if (!schema.safeParse(body).success) return failure(400, "invalid_request");
  const run = yield* readRun(threadId);
  return isResponse(run) ? run : { body, run };
});

/** Calls GitHub for the pull request the run published. `missing` answers for a run without one. */
const withPull = Effect.fn("Pulls.withPull")(function* <A>(
  run: DelegatedRun,
  use: (env: Env, signal: AbortSignal, ref: PullRef) => Promise<A>,
  missing = failure(404, "pull_request_not_found"),
) {
  const env = yield* WorkerEnv;
  const ref = publishedPull(run);
  if (!ref) return missing;
  if (!env.GITHUB_TOKEN) return failure(503, "github_not_configured");
  return yield* Effect.tryPromise({ try: (signal) => use(env, signal, ref), catch: (error) => error })
    .pipe(Effect.catch((error) => Effect.succeed(githubFailure(error))));
});

const runPath = (threadId: string, suffix: string) => `/api/runs/${encodeURIComponent(threadId)}/${suffix}`;

export const PullsGroupLive = HttpApiBuilder.group(ShibaApiV1, "pulls", (handlers) =>
  Effect.succeed(handlers
    .handleRaw("createPullRequest", Effect.fn("Pulls.create")(function* ({ params, request }) {
      const checked = yield* readAction(params.threadId, request, createPullSchema);
      if (isResponse(checked)) return checked;
      // Publishing needs the run's captured files, which die with the settled sandbox.
      const missing = jsonResponse({ ok: false, error: "not_implemented", code: "not_implemented",
        detail: "Opening a PR for a settled run needs its captured files; queue it with publishPullRequest." }, 501);
      // Idempotent: the run already published its PR, so return it rather than open a second one.
      return yield* withPull(checked.run, async (env, signal, ref) =>
        jsonResponse({ ok: true, pullRequest: await pullSummary(env, signal, ref, params.threadId) }, 201), missing);
    }))
    .handleRaw("markPullRequestReady", Effect.fn("Pulls.markReady")(function* ({ params, request }) {
      const checked = yield* readAction(params.threadId, request);
      if (isResponse(checked)) return checked;
      return yield* withPull(checked.run, async (env, signal, ref) => ({ ok: true as const, result: await markPullReady(env, signal, ref) }));
    }))
    .handleRaw("getPullRequestStatus", Effect.fn("Pulls.status")(function* ({ params }) {
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      return yield* withPull(run, async (env, signal, ref) => ({ ok: true as const, pullRequestStatus: await pullStatus(env, signal, ref) }));
    }))
    .handleRaw("getPullRequestComments", Effect.fn("Pulls.comments")(function* ({ params }) {
      const run = yield* readRun(params.threadId);
      if (isResponse(run)) return run;
      return yield* withPull(run, async (env, signal, ref) => ({ ok: true as const, pullRequestComments: await pullComments(env, signal, ref) }));
    }))
    .handleRaw("mergePullRequest", Effect.fn("Pulls.merge")(function* ({ params, request }) {
      const checked = yield* readAction(params.threadId, request, mergePullSchema);
      return isResponse(checked) ? checked : yield* forwardRun("POST", runPath(params.threadId, "merge"), checked.body);
    }))
    .handleRaw("getPullRequestReview", Effect.fn("Pulls.review")(function* ({ params }) {
      const run = yield* readRun(params.threadId);
      return isResponse(run) ? run : yield* forwardRun("GET", runPath(params.threadId, "review"));
    }))
    .handleRaw("retryPullRequestReview", Effect.fn("Pulls.retryReview")(function* ({ params, request }) {
      const checked = yield* readAction(params.threadId, request);
      return isResponse(checked) ? checked : yield* forwardRun("POST", runPath(params.threadId, "review/retry"));
    }))
    .handleRaw("getReviewLoop", Effect.fn("Pulls.reviewLoop")(function* ({ params }) {
      const run = yield* readRun(params.threadId);
      return isResponse(run) ? run : yield* forwardRun("GET", runPath(params.threadId, "review-loop"));
    }))
    .handleRaw("updateReviewLoop", Effect.fn("Pulls.updateReviewLoop")(function* ({ params, request }) {
      const checked = yield* readAction(params.threadId, request, reviewLoopSchema);
      return isResponse(checked) ? checked : yield* forwardRun("PATCH", runPath(params.threadId, "review-loop"), checked.body);
    }))
    .handleRaw("triageReviewFinding", Effect.fn("Pulls.triageFinding")(function* ({ params, request }) {
      const body = yield* readJsonObject(request);
      if (isResponse(body)) return body;
      return yield* forwardRun("PATCH", runPath(params.threadId, `review/findings/${encodeURIComponent(params.findingId)}/triage`), body);
    }))));
