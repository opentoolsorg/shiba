import { Schema } from "effect";

export const Subagent = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  parentId: Schema.String,
  subagentPath: Schema.String,
  taskPath: Schema.String,
  projectId: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["queued", "running", "completed", "cancelled", "failed"]),
  archived: Schema.Boolean,
  usage: Schema.NullOr(Schema.Struct({
    inputTokens: Schema.optional(Schema.Number),
    outputTokens: Schema.optional(Schema.Number),
    costUsd: Schema.optional(Schema.Number),
  })),
  role: Schema.NullOr(Schema.String),
  sandboxMode: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  lastActivityAt: Schema.String,
}).annotate({ identifier: "V1Subagent" });

export const SubagentPage = Schema.Struct({
  items: Schema.Array(Subagent),
  cursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "V1SubagentPage" });

export const SubagentMessagePage = Schema.Struct({
  items: Schema.Array(Schema.Struct({
    id: Schema.String,
    threadId: Schema.String,
    runId: Schema.String,
    role: Schema.String,
    kind: Schema.String,
    content: Schema.String,
    createdAt: Schema.String,
  })),
  cursor: Schema.Null,
}).annotate({ identifier: "V1SubagentMessagePage" });

export const SubagentNotFound = Schema.Struct({
  _tag: Schema.Literal("shiba/SubagentNotFound"),
  subagentId: Schema.String,
}).annotate({ identifier: "V1SubagentNotFound", httpApiStatus: 404 });

export const SubagentBadRequest = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["invalid_id", "invalid_limit", "invalid_cursor"]),
}).annotate({ identifier: "V1SubagentBadRequest", httpApiStatus: 400 });
