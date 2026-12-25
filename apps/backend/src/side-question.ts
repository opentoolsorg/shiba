import type { LanguageModel, UIMessage } from "ai";
import type { MessageEncoded } from "effect/ai/Prompt";
import { z } from "zod";
import { RunFailure, runWorkerEffect } from "./effect/runtime.js";

const boundedText = z.string().trim().min(1).max(4000);
export const sideQuestionSchema = z.object({
  question: boundedText,
  threadId: z.string().min(1).max(128),
  earlier: z.array(z.object({ question: boundedText, answer: z.string().max(16000) })).max(20).default([]),
});

export const SIDE_QUESTION_MESSAGES = 25;
export const SIDE_QUESTION_FAILED = "The side question could not be answered. Please try again.";

/**
 * The messages that the person sees. The dashboard shows the employee chat, except in an older thread
 * that has chat messages of its own (`runtimeMainEmployee` in the dashboard's `app.tsx`).
 */
export function sideQuestionTail(thread: UIMessage[], employeeChat: UIMessage[]): UIMessage[] {
  const olderChat = thread.some((message) => (message.metadata as { shibaMode?: unknown } | undefined)?.shibaMode !== "work");
  return olderChat || employeeChat.length === 0 ? thread : employeeChat;
}

export async function answerSideQuestion(
  input: z.infer<typeof sideQuestionSchema>,
  instructions: string,
  tail: UIMessage[],
  model: () => LanguageModel,
): Promise<Response> {
  const messages: MessageEncoded[] = tail.slice(-SIDE_QUESTION_MESSAGES).filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({ role: message.role as "user" | "assistant", content: message.parts.filter((part) => part.type === "text").map((part) => part.text).join("\n").slice(-16000) })).filter((message) => message.content.trim());
  for (const pair of input.earlier) messages.push({ role: "user", content: pair.question }, { role: "assistant", content: pair.answer });
  messages.push({ role: "user", content: input.question });
  const prompt: MessageEncoded[] = [{ role: "system", content: instructions || "You are Shiba, a helpful conversational assistant." }, ...messages];
  try {
    const { runText } = await import("./ai/ai-sdk-language-model.js");
    const answer = await runWorkerEffect(runText({ model, prompt, timeoutMs: 60000, settings: { maxOutputTokens: 2048, maxRetries: 0 } }));
    if (!answer.trim()) return Response.json({ error: SIDE_QUESTION_FAILED }, { status: 502, headers: { "Cache-Control": "no-store" } });
    return Response.json({ answer }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const busy = error instanceof RunFailure && error.code === "rate_limit_exceeded";
    return Response.json({ error: busy ? "The chat provider is busy or over its limit. Please try again shortly." : SIDE_QUESTION_FAILED }, { status: busy ? 409 : 502, headers: { "Cache-Control": "no-store" } });
  }
}
