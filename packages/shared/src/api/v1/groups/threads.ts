import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { Schema } from "effect";
import { V1NotImplemented } from "../errors.js";
import {
  ThreadExportJson, ThreadId, ThreadMessagesResponse, ThreadQuestionAnswer,
  ThreadQuestionsResponse, ThreadUpdateRequest, ThreadUpdateResponse, V1QuestionNotFound, V1ThreadBadRequest,
} from "../schemas/threads.js";

export class ThreadsGroup extends HttpApiGroup.make("threads")
  .add(
    HttpApiEndpoint.get("messages", "/threads/:threadId/messages", {
      params: ThreadId,
      success: ThreadMessagesResponse,
      error: V1ThreadBadRequest,
    }),
    HttpApiEndpoint.get("export", "/threads/:threadId/export", {
      params: ThreadId,
      success: [ThreadExportJson, Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/markdown" }))],
      error: [V1ThreadBadRequest, V1NotImplemented],
    }),
    HttpApiEndpoint.get("questions", "/threads/:threadId/questions", {
      params: ThreadId,
      success: ThreadQuestionsResponse,
      error: V1ThreadBadRequest,
    }),
    HttpApiEndpoint.post("answerQuestion", "/threads/:threadId/questions/:questionId", {
      params: { ...ThreadId, questionId: Schema.String },
      payload: ThreadQuestionAnswer,
      success: Schema.Never,
      error: [V1ThreadBadRequest, V1QuestionNotFound],
    }),
    HttpApiEndpoint.post("compact", "/threads/:threadId/compact", {
      params: ThreadId,
      payload: ThreadQuestionAnswer,
      success: Schema.Never,
      error: [V1ThreadBadRequest, V1NotImplemented],
    }),
    HttpApiEndpoint.patch("update", "/threads/:threadId", {
      params: ThreadId,
      payload: ThreadUpdateRequest,
      success: ThreadUpdateResponse,
      error: [V1ThreadBadRequest, V1NotImplemented],
    }),
  ) {}
