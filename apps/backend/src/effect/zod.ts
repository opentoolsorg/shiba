import { Effect } from "effect";
import type { z } from "zod";
import { type RunError, toTaggedError } from "../run-errors.js";

/**
 * Bridge zod 4 validation into an Effect using the existing run-error
 * vocabulary. `schema.parse` is synchronous; a failure becomes an
 * `invalid_request` RunError so callers can `catchTag("RunError")` like any
 * other Effect seam. Input is never mutated — this is validation, not a
 * coercion boundary.
 */
export function decodeZod<S extends z.ZodType>(
  schema: S,
  input: unknown,
): Effect.Effect<z.output<S>, RunError> {
  return Effect.try({
    try: () => schema.parse(input),
    catch: (error) =>
      toTaggedError("invalid_request", error instanceof Error ? error.message : "Invalid input"),
  });
}
