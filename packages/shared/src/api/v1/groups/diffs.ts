import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Schema } from "effect";
import { V1InvalidRequest, V1ResourceNotFound } from "../errors.js";
import { CheckpointListResponse, CheckpointRestoreBody, CheckpointRestoreResponse, QueryText, ThreadDiffResponse } from "../schemas/vcs.js";

export class DiffsGroup extends HttpApiGroup.make("diffs")
  .add(
    HttpApiEndpoint.get("getThreadDiff", "/threads/:threadId/diff", {
      params: { threadId: Schema.String },
      query: { mode: QueryText },
      success: ThreadDiffResponse,
      error: [V1InvalidRequest, V1ResourceNotFound],
    }),
    HttpApiEndpoint.get("listCheckpoints", "/threads/:threadId/checkpoints", {
      params: { threadId: Schema.String },
      query: { limit: QueryText, cursor: QueryText },
      success: CheckpointListResponse,
      error: [V1InvalidRequest, V1ResourceNotFound],
    }),
    HttpApiEndpoint.post("restoreCheckpoint", "/threads/:threadId/checkpoints/:checkpointId/restore", {
      params: { threadId: Schema.String, checkpointId: Schema.String },
      payload: CheckpointRestoreBody,
      success: CheckpointRestoreResponse,
      error: [V1InvalidRequest, V1ResourceNotFound],
    }),
  ) {}
