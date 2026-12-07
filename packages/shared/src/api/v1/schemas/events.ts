import { Schema } from "effect";

const PublicEvent = Schema.Struct({
  id: Schema.String,
  orgId: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(Schema.String),
  runId: Schema.NullOr(Schema.String),
  sequence: Schema.String,
  type: Schema.String,
  data: Schema.Struct({ id: Schema.String, status: Schema.optional(Schema.String) }),
  occurredAt: Schema.String,
  publishedAt: Schema.String,
  cursor: Schema.String,
}).annotate({ identifier: "V1PublicEvent" });

export const EventsPage = Schema.Struct({
  ok: Schema.Literal(true),
  events: Schema.Array(PublicEvent),
  hasMore: Schema.Boolean,
  nextCursor: Schema.String,
}).annotate({ identifier: "V1EventsPage" });

export const EventHead = Schema.Struct({
  ok: Schema.Literal(true),
  cursor: Schema.String,
}).annotate({ identifier: "V1EventHead" });

export const EventsBadRequest = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["invalid_limit", "invalid_cursor"]),
}).annotate({ identifier: "V1EventsBadRequest", httpApiStatus: 400 });

export const EventsCursorExpired = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literal("cursor_expired"),
}).annotate({ identifier: "V1EventsCursorExpired", httpApiStatus: 410 });
