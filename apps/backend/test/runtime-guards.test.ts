import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { streamText, tool } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { approvalLifecycle, APPROVAL_REMINDER_MS, APPROVAL_TTL_MS } from "@shiba/shared";
import {
  evaluateTurnBudget,
  findIdenticalCallLoop,
  IDENTICAL_CALL_LOOP_THRESHOLD,
  toolCallSignature,
  turnBudgetStep,
  TURN_NUDGE_MS,
  TURN_TOOLS_OFF_MS,
  TURN_WRAP_UP_MS,
} from "../src/runtime-guards.js";

afterEach(() => { vi.useRealTimers(); });

describe("runtime guard helpers", () => {
  it("warns once per phase after the tool results and keeps the prompt and the tools", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
    let calls = 0;
    const model = new MockLanguageModelV4({
      doStream: async () => {
        calls += 1;
        const last = calls === 4;
        return { stream: simulateReadableStream<LanguageModelV4StreamPart>({ chunks: last
          ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Done." }, { type: "text-end", id: "t" }, { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage }]
          : [{ type: "tool-call", toolCallId: `call_${calls}`, toolName: "lookup", input: JSON.stringify({ calls }) }, { type: "finish", finishReason: { unified: "tool-calls", raw: "tool" }, usage }] }) };
      },
    });
    const elapsed = [TURN_NUDGE_MS, TURN_NUDGE_MS + 1, TURN_TOOLS_OFF_MS];
    const result = streamText({
      model, system: "Fixed prompt.", messages: [{ role: "user", content: "hi" }],
      tools: { lookup: tool({ inputSchema: z.object({ calls: z.number() }), execute: async () => { vi.setSystemTime(elapsed.shift() ?? 0); return "ok"; } }) },
      stopWhen: () => false,
      prepareStep: turnBudgetStep(0),
    });
    expect(await result.text).toBe("Done.");
    const roles = model.doStreamCalls.map((call) => call.prompt.map((message) => message.role).join(" "));
    expect(roles).toEqual([
      "system user",
      "system user assistant tool user",
      "system user assistant tool user assistant tool",
      "system user assistant tool user assistant tool assistant tool user",
    ]);
    expect(model.doStreamCalls.map((call) => call.prompt[0]?.content)).toEqual(Array(4).fill("Fixed prompt."));
    expect(model.doStreamCalls.map((call) => call.tools?.length)).toEqual([1, 1, 1, 1]);
    expect(model.doStreamCalls.map((call) => call.toolChoice?.type)).toEqual(["auto", "auto", "auto", "none"]);
    expect(JSON.stringify(model.doStreamCalls[3]?.prompt.at(-1))).toContain("Runtime guard: The five-minute turn budget is exhausted.");
  });

  it("detects exactly five trailing identical calls with canonical input ordering", () => {
    const call = { toolName: "lookup", input: { b: 2, a: { d: 4, c: 3 } } };
    const reordered = { toolName: "lookup", input: { a: { c: 3, d: 4 }, b: 2 } };
    expect(toolCallSignature(call)).toBe(toolCallSignature(reordered));
    expect(findIdenticalCallLoop(Array(IDENTICAL_CALL_LOOP_THRESHOLD - 1).fill(call))).toBeNull();
    expect(findIdenticalCallLoop(Array(IDENTICAL_CALL_LOOP_THRESHOLD).fill(reordered))).toMatchObject({
      toolName: "lookup",
      count: IDENTICAL_CALL_LOOP_THRESHOLD,
    });
    expect(findIdenticalCallLoop([...Array(IDENTICAL_CALL_LOOP_THRESHOLD).fill(call), { toolName: "lookup", input: { b: 2, a: 1 } }])).toBeNull();
  });

  it("maps elapsed turn time to nudge, wrap-up, and tools-off phases", () => {
    const start = 10_000;
    expect(evaluateTurnBudget(start, start + TURN_NUDGE_MS - 1)).toMatchObject({ phase: "normal", toolsEnabled: true });
    expect(evaluateTurnBudget(start, start + TURN_NUDGE_MS)).toMatchObject({ phase: "nudge", toolsEnabled: true });
    expect(evaluateTurnBudget(start, start + TURN_WRAP_UP_MS)).toMatchObject({ phase: "wrap_up", toolsEnabled: true });
    expect(evaluateTurnBudget(start, start + TURN_TOOLS_OFF_MS)).toMatchObject({ phase: "tools_off", toolsEnabled: false });
  });

  it("reminds approvals at four hours and expires them at twenty-four hours", () => {
    const createdAt = 100_000;
    expect(APPROVAL_REMINDER_MS).toBe(4 * 60 * 60 * 1000);
    expect(APPROVAL_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(approvalLifecycle({ createdAt }, createdAt + APPROVAL_REMINDER_MS - 1).phase).toBe("fresh");
    expect(approvalLifecycle({ createdAt }, createdAt + APPROVAL_REMINDER_MS)).toMatchObject({ phase: "reminder_due", shouldRemind: true, expired: false });
    expect(approvalLifecycle({ createdAt }, createdAt + APPROVAL_TTL_MS + 1)).toMatchObject({ phase: "expired", expired: true });
  });
});
