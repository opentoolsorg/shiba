import { describe, expect, it } from "vitest";
import { summarizeAgentStatus } from "./agent-status";
import type { WebThread } from "./agent-threads";

const thread = (id: string, status?: string): WebThread => ({
  id,
  name: id,
  agentName: "",
  updatedAt: 1,
  metadata: status ? { status } : undefined,
});

describe("summarizeAgentStatus", () => {
  it("has no headline when every thread is idle", () => {
    expect(summarizeAgentStatus([thread("a"), thread("b", "completed")])).toEqual({
      needsYou: 0,
      working: 0,
      headline: null,
    });
  });

  it("reports working threads from stored metadata", () => {
    const summary = summarizeAgentStatus([thread("a", "running"), thread("b", "live"), thread("c")]);
    expect(summary.headline).toEqual({ tone: "working", label: "2 working" });
  });

  it("prefers needs-you over working and counts both", () => {
    const summary = summarizeAgentStatus(
      [thread("a", "running"), thread("b", "waiting-approval"), thread("c", "waiting")],
    );
    expect(summary).toMatchObject({ needsYou: 2, working: 1 });
    expect(summary.headline).toEqual({ tone: "needs-you", label: "2 needs you" });
  });

  it("lets live thread state override stored metadata", () => {
    const summary = summarizeAgentStatus([thread("a", "running")], { a: "waiting" });
    expect(summary.headline?.tone).toBe("needs-you");
  });
});
