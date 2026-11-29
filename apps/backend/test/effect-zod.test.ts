import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Effect } from "effect";
import { z } from "zod";

// Node's native TS type stripping does not rewrite the repo's `.js`
// specifiers to `.ts`. Register a resolve hook before loading the helper so
// the same source can run under plain `node --test` as well as tsc/vitest.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".js")) {
      try {
        return nextResolve(specifier, context);
      } catch {
        return nextResolve(specifier.replace(/\.js$/, ".ts"), context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const { decodeZod } = (await import(
  "../src/effect/zod.js"
)) as typeof import("../src/effect/zod.js");
const { RunError } = (await import(
  "../src/run-errors.js"
)) as typeof import("../src/run-errors.js");

test("decodeZod returns the parsed value on success", async () => {
  const value = await Effect.runPromise(
    decodeZod(z.object({ name: z.string() }), { name: "Shiba" }),
  );
  assert.deepEqual(value, { name: "Shiba" });
});

test("decodeZod fails with an invalid_request RunError on bad input", async () => {
  await assert.rejects(
    Effect.runPromise(decodeZod(z.object({ name: z.string() }), { name: 42 })),
    (error: unknown) => error instanceof RunError && error.code === "invalid_request",
  );
});

test("decodeZod does not mutate its input", async () => {
  const input = { name: "Shiba", extra: "keep" };
  const snapshot = structuredClone(input);
  const value = await Effect.runPromise(decodeZod(z.object({ name: z.string() }), input));
  assert.deepEqual(value, { name: "Shiba" });
  assert.deepEqual(input, snapshot);
});

test("decodeZod accepts an object schema with optional fields", async () => {
  const schema = z.object({ name: z.string(), nickname: z.string().optional() });
  assert.deepEqual(await Effect.runPromise(decodeZod(schema, { name: "Shiba" })), {
    name: "Shiba",
  });
  assert.deepEqual(await Effect.runPromise(decodeZod(schema, { name: "Shiba", nickname: "Dog" })), {
    name: "Shiba",
    nickname: "Dog",
  });
});
