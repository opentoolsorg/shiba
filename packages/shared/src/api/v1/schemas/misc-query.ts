import { Schema } from "effect";

/** Legacy routes read the first value of a repeated query key, so a repeat must not fail decoding. */
export const OptionalQueryText = Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)]));
