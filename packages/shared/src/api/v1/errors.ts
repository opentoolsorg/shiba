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
