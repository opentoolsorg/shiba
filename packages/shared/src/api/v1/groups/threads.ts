import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { Schema } from "effect";
import { V1NotImplemented } from "../errors.js";
import {
  ThreadExportJson, ThreadId, ThreadMessagesResponse, ThreadQuestionAnswer,
  ThreadQuestionsResponse, ThreadUpdateRequest, ThreadUpdateResponse, V1QuestionNotFound, V1ThreadBadRequest, V1ThreadNotFound,
} from "../schemas/threads.js";

const QueryValue = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
const readError = [V1ThreadBadRequest, V1ThreadNotFound] as const;

export class ThreadsGroup extends HttpApiGroup.make("threads")
  .add(
    HttpApiEndpoint.get("messages", "/threads/:threadId/messages", {
      params: ThreadId,
      query: {
        limit: Schema.optionalKey(QueryValue),
        activityLimit: Schema.optionalKey(QueryValue),
        cursor: Schema.optionalKey(QueryValue),
      },
      success: ThreadMessagesResponse,
      error: readError,
    }),
    HttpApiEndpoint.get("export", "/threads/:threadId/export", {
      params: ThreadId,
      query: {
        level: Schema.optionalKey(QueryValue),
        format: Schema.optionalKey(QueryValue),
        subagents: Schema.optionalKey(QueryValue),
      },
      success: [ThreadExportJson, Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/markdown" }))],
      error: [V1ThreadBadRequest, V1ThreadNotFound, V1NotImplemented],
    }),
    HttpApiEndpoint.get("questions", "/threads/:threadId/questions", {
      params: ThreadId,
      success: ThreadQuestionsResponse,
      error: readError,
    }),
    HttpApiEndpoint.post("answerQuestion", "/threads/:threadId/questions/:questionId", {
      params: { ...ThreadId, questionId: Schema.String },
      payload: ThreadQuestionAnswer,
      success: Schema.Never,
      error: [V1ThreadBadRequest, V1ThreadNotFound, V1QuestionNotFound],
    }),
    HttpApiEndpoint.post("compact", "/threads/:threadId/compact", {
      params: ThreadId,
      payload: ThreadQuestionAnswer,
      success: Schema.Never,
      error: [V1ThreadBadRequest, V1ThreadNotFound, V1NotImplemented],
    }),
    HttpApiEndpoint.patch("update", "/threads/:threadId", {
      params: ThreadId,
      payload: ThreadUpdateRequest,
      success: ThreadUpdateResponse,
      error: [V1ThreadBadRequest, V1ThreadNotFound, V1NotImplemented],
    }),
  ) {}
