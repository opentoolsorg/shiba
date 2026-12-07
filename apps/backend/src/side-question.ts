import type { LanguageModel, UIMessage } from "ai";
import type { MessageEncoded } from "effect/ai/Prompt";
import { z } from "zod";
import { RunFailure, runWorkerEffect } from "./effect/runtime.js";
import { runText } from "./ai/ai-sdk-language-model.js";

const boundedText = z.string().trim().min(1).max(4000);
export const sideQuestionSchema = z.object({
  question: boundedText,
  threadId: z.string().min(1).max(128),
  earlier: z.array(z.object({ question: boundedText, answer: z.string().max(16000) })).max(20).default([]),
});

export async function answerSideQuestion(
  input: z.infer<typeof sideQuestionSchema>,
  instructions: string,
  tail: UIMessage[],
  model: () => LanguageModel,
): Promise<Response> {
  const messages: MessageEncoded[] = tail.slice(-25).filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({ role: message.role as "user" | "assistant", content: message.parts.filter((part) => part.type === "text").map((part) => part.text).join("\n").slice(-16000) })).filter((message) => message.content.trim());
  for (const pair of input.earlier) messages.push({ role: "user", content: pair.question }, { role: "assistant", content: pair.answer });
  messages.push({ role: "user", content: input.question });
  const prompt: MessageEncoded[] = [{ role: "system", content: instructions || "You are Shiba, a helpful conversational assistant." }, ...messages];
  try {
    const answer = await runWorkerEffect(runText({ model, prompt, timeoutMs: 60000, settings: { maxOutputTokens: 2048 } }));
    return Response.json({ answer }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const busy = error instanceof RunFailure && error.code === "rate_limit_exceeded";
    return Response.json({ error: busy ? "The chat provider is busy or over its limit. Please try again shortly." : "The side question could not be answered. Please try again." }, { status: busy ? 409 : 502, headers: { "Cache-Control": "no-store" } });
  }
}
