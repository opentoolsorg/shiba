import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";
import { Schema } from "effect";
import {
  ActiveRunResponse,
  RetryRunResponse,
  RunActivityBoundsResponse,
  RunActivityResponse,
  RunFailureResponse,
  RetryRunMutationBody,
  RunStateResponse,
  RunsListResponse,
  StopRunMutationBody,
  StopRunResponse,
  V1RunsBadRequest,
  V1RunsConflict,
  V1RunsNotFound,
} from "../schemas/runs.js";

const threadParams = { threadId: Schema.String };
const runParams = { threadId: Schema.String, runId: Schema.String };
const error = [V1RunsBadRequest, V1RunsNotFound] as const;
const QueryValue = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
const page = { limit: Schema.optionalKey(QueryValue), cursor: Schema.optionalKey(QueryValue) };

export class RunsGroup extends HttpApiGroup.make("runs")
  .add(
    HttpApiEndpoint.get("list", "/threads/:threadId/runs", { params: threadParams, query: page, success: RunsListResponse, error })
      .annotate(OpenApi.Summary, "Read runs with captured deliverable metadata"),
    HttpApiEndpoint.get("state", "/threads/:threadId/run-state", { params: threadParams, success: RunStateResponse, error })
      .annotate(OpenApi.Summary, "Read run-state with captured deliverable metadata"),
    HttpApiEndpoint.get("active", "/threads/:threadId/active-run", { params: threadParams, success: ActiveRunResponse, error })
      .annotate(OpenApi.Identifier, "getThreadActiveRun")
      .annotate(OpenApi.Summary, "Get the active run for a thread"),
    HttpApiEndpoint.get("failure", "/threads/:threadId/runs/:runId/failure", { params: runParams, success: RunFailureResponse, error })
      .annotate(OpenApi.Identifier, "getThreadRunFailure")
      .annotate(OpenApi.Summary, "Get durable failure detail for a run"),
    HttpApiEndpoint.get("activity", "/threads/:threadId/runs/:runId/activity", {
      params: runParams,
      query: { ...page, pagination: Schema.optionalKey(QueryValue) },
      success: RunActivityResponse,
      error,
    })
      .annotate(OpenApi.Identifier, "getThreadRunActivity")
      .annotate(OpenApi.Summary, "Get redacted run activity items"),
    HttpApiEndpoint.get("activityBounds", "/threads/:threadId/runs/:runId/activity/bounds", { params: runParams, success: RunActivityBoundsResponse, error })
      .annotate(OpenApi.Summary, "Get the first and last activity times for a run"),
    HttpApiEndpoint.post("stop", "/threads/:threadId/stop", { params: threadParams, payload: StopRunMutationBody, success: StopRunResponse, error })
      .annotate(OpenApi.Identifier, "stopThreadRun")
      .annotate(OpenApi.Summary, "Stop the active or named run for a thread"),
    HttpApiEndpoint.post("retry", "/threads/:threadId/retry", {
      params: threadParams,
      payload: RetryRunMutationBody,
      success: RetryRunResponse,
      error: [V1RunsBadRequest, V1RunsNotFound, V1RunsConflict],
    })
      .annotate(OpenApi.Identifier, "retryThreadRun")
      .annotate(OpenApi.Summary, "Retry a finished thread run"),
  ) {}
