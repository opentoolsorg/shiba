import { Effect, Layer } from "effect";
import { LanguageModel } from "effect/ai";
import { describe, expect, it } from "vitest";
import { runWorkerEffect, RunFailure } from "../src/effect/runtime.js";
import { runText } from "../src/ai/ai-sdk-language-model.js";

const fake = (text: string) =>
  Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: () => Effect.succeed([{ type: "text" as const, text }, { type: "finish" as const, reason: "stop" as const, usage: { inputTokens: {}, outputTokens: {} } }]),
      streamText: () => { throw new Error("unused"); },
    }),
  );

describe("effect/ai test layer", () => {
  it("serves a fake LanguageModel without network", async () => {
    const out = await runWorkerEffect(LanguageModel.generateText({ prompt: "hi" }).pipe(Effect.provide(fake("hello")), Effect.map((r) => r.text)));
    expect(out).toBe("hello");
  });
});

describe("runText", () => {
  it("fails with a classified RunFailure when the model resolver throws", async () => {
    await expect(runWorkerEffect(runText({ model: () => { throw new Error("AI binding is not configured"); }, prompt: "x", timeoutMs: 1000 }))).rejects.toBeInstanceOf(RunFailure);
  });
});
