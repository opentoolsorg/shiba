import { generateText, type LanguageModel as AiSdkModel, type ModelMessage } from "ai";
import { Context, Effect, Layer } from "effect";
import { AiError, LanguageModel, type Prompt } from "effect/ai";

import { toTaggedError, type RunError } from "../run-errors.js";
import { tryRunPromise } from "../effect/runtime.js";

export interface AiSdkSettings {
  maxOutputTokens?: number;
  maxRetries?: number;
  /** Send a lone user turn as the AI SDK `prompt` string rather than a one-item `messages` list. */
  singlePrompt?: boolean;
}

/** Per-call settings Effect's LanguageModel options do not carry; the AI SDK transport reads them. */
export const AiSdkCallSettings = Context.Reference<AiSdkSettings>(
  "shiba/ai/AiSdkCallSettings",
  { defaultValue: () => ({}) },
);

export function isProviderBusy(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 4) return false;
  const record = error as { statusCode?: number; status?: number; message?: string; responseBody?: string; cause?: unknown; lastError?: unknown };
  return [429, 503, 529].includes(record.statusCode ?? record.status ?? 0) ||
    /rate.?limit|overload|concurren|too many requests|\bbusy\b|resource.?exhausted/i.test(`${record.message ?? ""} ${record.responseBody ?? ""}`) ||
    isProviderBusy(record.lastError ?? record.cause, depth + 1);
}

function toAiSdkMessages(prompt: Prompt.Prompt): { system: string | undefined; messages: ModelMessage[] } {
  const system: string[] = [];
  const messages: ModelMessage[] = [];
  for (const message of prompt.content) {
    if (message.role === "system") {
      system.push(message.content);
    } else if (message.role === "user" || message.role === "assistant") {
      const text: string[] = [];
      for (const part of message.content) {
        if (typeof part === "string" || part.type !== "text") throw new Error(`Unsupported ${message.role} prompt part`);
        text.push(part.text);
      }
      messages.push({ role: message.role, content: text.join("\n") });
    } else {
      throw new Error("Tool messages are not supported by the AI SDK text adapter");
    }
  }
  return { system: system.length ? system.join("\n\n") : undefined, messages };
}

const aiError = (reason: AiError.AiErrorReason) => new AiError.AiError({ module: "AiSdkLanguageModel", method: "generateText", reason });

/**
 * An Effect `LanguageModel` whose transport is an AI SDK model (the Workers AI binding resolved by
 * Think). Text only, no tools: the shape every Shiba side call needs.
 */
export const layerFromAiSdk = (model: AiSdkModel): Layer.Layer<LanguageModel.LanguageModel> =>
  Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: (options) =>
        Effect.gen(function* () {
          const { singlePrompt, ...settings } = yield* Effect.service(AiSdkCallSettings);
          const text = yield* Effect.tryPromise({
            try: async (signal) => {
              const { system, messages } = toAiSdkMessages(options.prompt);
              const only = singlePrompt && messages.length === 1 && messages[0]!.role === "user" ? messages[0]!.content : undefined;
              const result = await generateText({
                model,
                ...(system ? { system } : {}),
                ...(typeof only === "string" ? { prompt: only } : { messages }),
                tools: {},
                ...settings,
                abortSignal: signal,
              });
              return result.text;
            },
            catch: (error) =>
              aiError(
                isProviderBusy(error)
                  ? new AiError.RateLimitError({})
                  : new AiError.UnknownError({ description: error instanceof Error ? error.message : "AI SDK call failed" }),
              ),
          });
          return [
            { type: "text" as const, text },
            { type: "finish" as const, reason: "stop" as const, usage: { inputTokens: {}, outputTokens: {} } },
          ];
        }),
      streamText: () => {
        throw new Error("Streaming is not supported by the AI SDK text adapter");
      },
    }),
  );

export interface TextCall {
  readonly model: () => AiSdkModel;
  readonly prompt: Prompt.RawInput;
  readonly timeoutMs: number;
  readonly settings?: AiSdkSettings;
}

/** A failure in `runText`: `rate_limit_exceeded` when the provider reported it was busy, `request_timeout` on deadline. */
export const runText = (call: TextCall): Effect.Effect<string, RunError> =>
  Effect.gen(function* () {
    const model = yield* tryRunPromise(async () => call.model());
    const response = yield* LanguageModel.generateText({ prompt: call.prompt }).pipe(
      Effect.provide(layerFromAiSdk(model)),
      Effect.provideService(AiSdkCallSettings, call.settings ?? {}),
      Effect.timeoutOrElse({
        duration: call.timeoutMs,
        orElse: () => Effect.fail(toTaggedError("request_timeout", `Model call exceeded ${call.timeoutMs}ms`)),
      }),
      Effect.mapError((error) =>
        "code" in error ? error : toTaggedError(error.reason._tag === "RateLimitError" ? "rate_limit_exceeded" : "server_error", error.message),
      ),
    );
    return response.text;
  });
