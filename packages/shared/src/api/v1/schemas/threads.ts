import { Schema } from "effect";

/** Wire-compatible with the `{ ok: false, error }` bodies the threads and messages routes have always sent. */
export const V1ThreadBadRequest = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["invalid_request", "invalid_thread", "invalid_cursor", "invalid_export_options"]),
}).annotate({ identifier: "V1ThreadBadRequest", httpApiStatus: 400 });

export const V1ThreadNotFound = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literal("thread_not_found"),
}).annotate({ identifier: "V1ThreadNotFound", httpApiStatus: 404 });

export const V1QuestionNotFound = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literal("question_not_found"),
}).annotate({ identifier: "V1QuestionNotFound", httpApiStatus: 404 });

export const ThreadId = { threadId: Schema.String };

const ThreadMessage = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  runId: Schema.String,
  role: Schema.String,
  kind: Schema.String,
  content: Schema.String,
  createdAt: Schema.String,
});

export const ThreadMessagesResponse = Schema.Struct({
  ok: Schema.Literal(true),
  messages: Schema.Array(ThreadMessage),
  hasMore: Schema.Boolean,
  activityHasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "V1ThreadMessages" });

export const ThreadExportJson = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  exportedAt: Schema.String,
  level: Schema.String,
  includeSubagents: Schema.Boolean,
  thread: Schema.Struct({ id: Schema.String, title: Schema.String, createdAt: Schema.String }),
  runs: Schema.Array(Schema.Struct({
    id: Schema.String,
    status: Schema.String,
    createdAt: Schema.String,
    entries: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  })),
}).annotate({ identifier: "V1ThreadExport" });

export const ThreadQuestionsResponse = Schema.Struct({
  ok: Schema.Literal(true),
  questions: Schema.Array(Schema.Unknown),
}).annotate({ identifier: "V1ThreadQuestions" });

export const ThreadQuestionAnswer = Schema.Record(Schema.String, Schema.Unknown).annotate({ identifier: "V1ThreadQuestionAnswer" });

export const ThreadUpdateRequest = Schema.Struct({
  archived: Schema.optional(Schema.Boolean),
  status: Schema.optional(Schema.Literals(["archived", "ready"])),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  spendLimitMicros: Schema.optional(Schema.NullOr(Schema.Number)),
  expectedArchiveVersion: Schema.optional(Schema.Number),
  expectedTitleVersion: Schema.optional(Schema.Number),
  expectedVersion: Schema.optional(Schema.Number),
  clientOperationId: Schema.optional(Schema.String),
}).annotate({ identifier: "V1ThreadUpdateRequest" });

export const ThreadUpdateResponse = Schema.Struct({
  ok: Schema.Literal(true),
  thread: Schema.Struct({
    id: Schema.String,
    projectId: Schema.String,
    title: Schema.String,
    status: Schema.String,
    archivedAt: Schema.NullOr(Schema.String),
    createdAt: Schema.String,
    updatedAt: Schema.String,
  }),
}).annotate({ identifier: "V1ThreadUpdate" });
