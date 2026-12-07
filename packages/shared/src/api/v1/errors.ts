import { Schema } from "effect";

/** Wire-compatible with the `{ ok: false, error }` bodies /api/v1 has always sent. */
export const V1InvalidOperation = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literal("invalid_operation"),
}).annotate({ identifier: "V1InvalidOperation", httpApiStatus: 400 });

export const V1NotImplemented = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literal("not_implemented"),
  detail: Schema.String,
}).annotate({ identifier: "V1NotImplemented", httpApiStatus: 501 });

export const V1InvalidRequest = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["invalid_request", "invalid_limit", "invalid_cursor", "invalid_idempotency_key", "invalid_repository"]),
}).annotate({ identifier: "V1InvalidRequest", httpApiStatus: 400 });

export const V1ResourceNotFound = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.String,
  userMessage: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "V1ResourceNotFound", httpApiStatus: 404 });

export const V1GithubNotConfigured = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literal("github_not_configured"),
}).annotate({ identifier: "V1GithubNotConfigured", httpApiStatus: 503 });

export const V1GithubRequestFailed = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["github_request_failed", "github_timeout", "cancelled"]),
  userMessage: Schema.optionalKey(Schema.String),
  timedOut: Schema.optionalKey(Schema.Literal(true)),
}).annotate({ identifier: "V1GithubRequestFailed", httpApiStatus: 502 });

export const V1NotImplementedDetail = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literal("not_implemented"),
  code: Schema.Literal("not_implemented"),
  detail: Schema.String,
}).annotate({ identifier: "V1NotImplementedDetail", httpApiStatus: 501 });
