import { describe, expect, it } from "vitest";
import { approvalLifecycle, APPROVAL_REMINDER_MS, APPROVAL_TTL_MS } from "@shiba/shared";
import {
  evaluateTurnBudget,
  findIdenticalCallLoop,
  IDENTICAL_CALL_LOOP_THRESHOLD,
  toolCallSignature,
  TURN_NUDGE_MS,
  TURN_TOOLS_OFF_MS,
  TURN_WRAP_UP_MS,
} from "../src/runtime-guards.js";

describe("runtime guard helpers", () => {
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
