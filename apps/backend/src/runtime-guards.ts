/** Pure runtime guard decisions for model tool loops, turn budgets, and approval aging. */
import type { ModelMessage } from "ai";

export const IDENTICAL_CALL_LOOP_THRESHOLD = 5;
export const TURN_NUDGE_MS = 60_000;
export const TURN_WRAP_UP_MS = 3 * 60_000;
export const TURN_TOOLS_OFF_MS = 5 * 60_000;
/** A turn that still runs now is stuck. It stays under the 15-minute limit of the alarm that runs a routine. */
export const TURN_DEADLINE_MS = 14 * 60_000;

export interface GuardedToolCall {
  toolName: string;
  input?: unknown;
}

function canonical(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value) ?? "undefined";
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(String(value));
}

export function toolCallSignature(call: GuardedToolCall): string {
  return `${call.toolName}:${canonical(call.input ?? null)}`;
}

/** Detect a trailing run of at least `threshold` identical tool calls. */
export function findIdenticalCallLoop(
  calls: readonly GuardedToolCall[],
  threshold = IDENTICAL_CALL_LOOP_THRESHOLD,
): { toolName: string; signature: string; count: number } | null {
  if (threshold < 2 || calls.length < threshold) return null;
  const signature = toolCallSignature(calls[calls.length - 1]!);
  let count = 1;
  for (let index = calls.length - 2; index >= 0; index -= 1) {
    if (toolCallSignature(calls[index]!) !== signature) break;
    count += 1;
  }
  return count >= threshold
    ? { toolName: calls[calls.length - 1]!.toolName, signature, count }
    : null;
}

export type TurnBudgetPhase = "normal" | "nudge" | "wrap_up" | "tools_off";

export interface TurnBudgetDecision {
  elapsedMs: number;
  phase: TurnBudgetPhase;
  toolsEnabled: boolean;
  instruction?: string;
}

/** 60s nudge, 3-minute wrap-up, and tools off at five minutes. */
export function evaluateTurnBudget(startedAt: number, now: number): TurnBudgetDecision {
  const elapsedMs = Math.max(0, now - startedAt);
  if (elapsedMs >= TURN_TOOLS_OFF_MS) {
    return {
      elapsedMs,
      phase: "tools_off",
      toolsEnabled: false,
      instruction: "The five-minute turn budget is exhausted. Tools are disabled; answer now with the best available evidence and name what remains unverified.",
    };
  }
  if (elapsedMs >= TURN_WRAP_UP_MS) {
    return {
      elapsedMs,
      phase: "wrap_up",
      toolsEnabled: true,
      instruction: "The turn is past three minutes. Stop exploratory work, wrap up, and produce the final answer promptly.",
    };
  }
  if (elapsedMs >= TURN_NUDGE_MS) {
    return {
      elapsedMs,
      phase: "nudge",
      toolsEnabled: true,
      instruction: "The turn is past sixty seconds. Prefer the shortest sufficient tool path and begin converging on an answer.",
    };
  }
  return { elapsedMs, phase: "normal", toolsEnabled: true };
}

/**
 * One turn's `prepareStep`. The system prompt and the tool list never change,
 * so the prompt cache holds and past tool calls stay valid. Each warning is
 * added once, after the tool results; the AI SDK carries it to later steps.
 */
export function turnBudgetStep(startedAt: number): (step: { messages: ModelMessage[] }) => { messages?: ModelMessage[]; toolChoice?: "none" } {
  let warned: TurnBudgetPhase = "normal";
  return ({ messages }) => {
    const { phase, instruction, toolsEnabled } = evaluateTurnBudget(startedAt, Date.now());
    const warn = instruction !== undefined && phase !== warned;
    warned = phase;
    return {
      ...(warn ? { messages: [...messages, { role: "user", content: `Runtime guard: ${instruction}` }] } : {}),
      ...(toolsEnabled ? {} : { toolChoice: "none" }),
    };
  };
}
