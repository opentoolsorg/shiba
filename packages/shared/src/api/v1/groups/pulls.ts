import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Schema } from "effect";
import {
  V1GithubNotConfigured, V1GithubRequestFailed, V1InvalidRequest, V1NotImplementedDetail, V1ResourceNotFound,
} from "../errors.js";
import {
  OrchestratorResult, PullRequestCommentsResponse, PullRequestCreateBody, PullRequestCreateResponse, PullRequestMergeBody,
  PullRequestReadyResponse, PullRequestStatusResponse, ReviewFindingTriageBody, ReviewLoopBody,
} from "../schemas/vcs.js";

const errors = [V1InvalidRequest, V1ResourceNotFound, V1GithubRequestFailed, V1GithubNotConfigured, V1NotImplementedDetail];
const thread = { threadId: Schema.String };

export class PullsGroup extends HttpApiGroup.make("pulls")
  .add(
    HttpApiEndpoint.post("createPullRequest", "/threads/:threadId/pr", {
      params: thread, payload: PullRequestCreateBody, success: PullRequestCreateResponse, error: errors,
    }),
    HttpApiEndpoint.get("getPullRequestStatus", "/threads/:threadId/pr/status", {
      params: thread, success: PullRequestStatusResponse, error: errors,
    }),
    HttpApiEndpoint.get("getPullRequestComments", "/threads/:threadId/pr/comments", {
      params: thread, success: PullRequestCommentsResponse, error: errors,
    }),
    HttpApiEndpoint.post("markPullRequestReady", "/threads/:threadId/pr/ready", {
      params: thread, success: PullRequestReadyResponse, error: errors,
    }),
    HttpApiEndpoint.post("mergePullRequest", "/threads/:threadId/pr/merge", {
      params: thread, payload: PullRequestMergeBody, success: OrchestratorResult, error: errors,
    }),
    HttpApiEndpoint.get("getPullRequestReview", "/threads/:threadId/pr/review", {
      params: thread, success: OrchestratorResult, error: errors,
    }),
    HttpApiEndpoint.post("retryPullRequestReview", "/threads/:threadId/pr/review/retry", {
      params: thread, success: OrchestratorResult, error: errors,
    }),
    HttpApiEndpoint.get("getReviewLoop", "/threads/:threadId/pr/review-loop", {
      params: thread, success: OrchestratorResult, error: errors,
    }),
    HttpApiEndpoint.patch("updateReviewLoop", "/threads/:threadId/pr/review-loop", {
      params: thread, payload: ReviewLoopBody, success: OrchestratorResult, error: errors,
    }),
    HttpApiEndpoint.patch("triageReviewFinding", "/threads/:threadId/pr/review/findings/:findingId/triage", {
      params: { ...thread, findingId: Schema.String }, payload: ReviewFindingTriageBody, success: OrchestratorResult, error: errors,
    }),
  ) {}
