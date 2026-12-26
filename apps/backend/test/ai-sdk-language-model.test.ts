import { Effect, Fiber, Layer } from "effect";
import { LanguageModel } from "effect/ai";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { runWorkerEffect, RunFailure } from "../src/effect/runtime.js";
import { runText, type TextCall } from "../src/ai/ai-sdk-language-model.js";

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

  it("stops a model that does not answer at the time limit, and not before", async () => {
    let stopped = false;
    const silent = { specificationVersion: "v3", provider: "test", modelId: "silent", supportedUrls: {},
      doGenerate: ({ abortSignal }: { abortSignal?: AbortSignal }) => new Promise((_resolve, reject) => {
        abortSignal?.addEventListener("abort", () => { stopped = true; reject(abortSignal.reason); });
      }),
      doStream: () => { throw new Error("unused"); },
    } as unknown as ReturnType<TextCall["model"]>;
    await Effect.runPromise(Effect.gen(function* () {
      const call = yield* Effect.forkChild(Effect.flip(runText({ model: () => silent, prompt: "x", timeoutMs: 5_000 })));
      yield* TestClock.adjust(4_999);
      expect(call.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(call)).toMatchObject({ code: "request_timeout" });
    }).pipe(Effect.provide(TestClock.layer())));
    expect(stopped).toBe(true);
  });
});
