import { expect, test } from "vitest";
import { Effect } from "effect";
import { z } from "zod";
import { decodeZod } from "../src/effect/zod.js";
import { RunError } from "../src/run-errors.js";

test("decodeZod returns the parsed value on success", async () => {
  const value = await Effect.runPromise(
    decodeZod(z.object({ name: z.string() }), { name: "Shiba" }),
  );
  expect(value).toEqual({ name: "Shiba" });
});

test("decodeZod fails with an invalid_request RunError on bad input", async () => {
  const failure = Effect.runPromise(decodeZod(z.object({ name: z.string() }), { name: 42 }));
  await expect(failure).rejects.toBeInstanceOf(RunError);
  await expect(failure).rejects.toMatchObject({ code: "invalid_request" });
});

test("decodeZod does not mutate its input", async () => {
  const input = { name: "Shiba", extra: "keep" };
  const snapshot = structuredClone(input);
  const value = await Effect.runPromise(decodeZod(z.object({ name: z.string() }), input));
  expect(value).toEqual({ name: "Shiba" });
  expect(input).toEqual(snapshot);
});

test("decodeZod accepts an object schema with optional fields", async () => {
  const schema = z.object({ name: z.string(), nickname: z.string().optional() });
  await expect(Effect.runPromise(decodeZod(schema, { name: "Shiba" }))).resolves.toEqual({
    name: "Shiba",
  });
  await expect(
    Effect.runPromise(decodeZod(schema, { name: "Shiba", nickname: "Dog" })),
  ).resolves.toEqual({
    name: "Shiba",
    nickname: "Dog",
  });
});
