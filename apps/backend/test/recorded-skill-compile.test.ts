import { describe, expect, it } from "vitest";
import { compileRecordedSkillDraft } from "../src/recorded-skill-compile.js";

function claudeTool(name: string, input: Record<string, unknown>): string {
  return JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", name, input }] },
  });
}

function sessionTool(name: string, input?: Record<string, unknown>): string {
  return JSON.stringify({
    type: "shiba.event",
    event: { type: "tool.started", name, ...(input ? { input } : {}) },
  });
}

describe("compileRecordedSkillDraft", () => {
  it("compiles a six-step browser recording and parameterizes user-specific inputs", () => {
    const lines = [
      claudeTool("browser_open", { url: "https://example.test/login" }),
      claudeTool("browser_click", { selector: "button.accept", ref: "r1.2" }),
      claudeTool("browser_type", { selector: "input[name=email]", text: "alice@example.test" }),
      claudeTool("browser_type", { selector: "input[type=password]", text: "correct horse battery staple" }),
      claudeTool("browser_click", { selector: "button[type=submit]" }),
      claudeTool("browser_snapshot", {}),
    ].join("\n");
    const draft = compileRecordedSkillDraft({
      runId: "run-123",
      task: "Sign in and inspect the account page",
      chunks: [{ stream: "stdout", data: `${lines}\n` }],
    });

    expect(draft.actions).toHaveLength(6);
    expect(draft.instructions).toContain("standard human approval");
    expect(draft.instructions).not.toContain("alice@example.test");
    expect(draft.instructions).not.toContain("correct horse battery staple");
    expect(draft.instructions).toMatch(/\{\{text(?:_\d+)?\}\}/);
    expect(draft.parameters.length).toBeGreaterThanOrEqual(3);
    expect(draft.actions[2]?.summary).toContain("{{text");
    expect(draft.redactedCount).toBe(1);
    expect(draft.parameters.some((parameter) => parameter.sensitive)).toBe(true);
  });

  it("removes credential-shaped and credential-keyed values before writing markdown", () => {
    const draft = compileRecordedSkillDraft({
      runId: "run-secret",
      task: "Check the account",
      chunks: [{ stream: "stdout", data: `${claudeTool("web_fetch", {
        url: "https://example.test/api",
        headers: { authorization: "Bearer abcdef1234567890", cookie: "sid=very-secret-cookie" },
        token: "ghp_a123456789012345",
      })}\n` }],
    });

    expect(draft.instructions).not.toContain("abcdef1234567890");
    expect(draft.instructions).not.toContain("very-secret-cookie");
    expect(draft.instructions).not.toContain("ghp_a123456789012345");
    expect(draft.instructions).toContain("never reuse the recorded credential");
    expect(draft.redactedCount).toBeGreaterThanOrEqual(3);
    expect(draft.parameters.filter((parameter) => parameter.sensitive)).toHaveLength(3);
  });

  it("redacts space-separated CLI secrets and cookie pairs inside generic strings", () => {
    const draft = compileRecordedSkillDraft({
      runId: "run-cli-secret",
      task: "Run a command",
      chunks: [{ stream: "stdout", data: `${JSON.stringify({
        type: "item.started",
        item: { type: "command_execution", command: "tool login --password hunter2 && curl -H session=abcdef123456" },
      })}\n` }],
    });
    expect(draft.instructions).not.toContain("hunter2");
    expect(draft.instructions).not.toContain("abcdef123456");
    expect(draft.redactedCount).toBeGreaterThanOrEqual(1);
  });

  it("reassembles JSON event lines split across terminal chunks", () => {
    const line = sessionTool("browser_click", { ref: "r2.9" });
    const split = Math.floor(line.length / 2);
    const draft = compileRecordedSkillDraft({
      runId: "run-chunks",
      task: "Click through",
      chunks: [
        { stream: "stdout", data: line.slice(0, split) },
        { stream: "stdout", data: `${line.slice(split)}\n` },
      ],
    });
    expect(draft.actions).toHaveLength(1);
    expect(draft.actions[0]?.tool).toBe("browser_click");
  });

  it("keeps inputless normalized tool events explicit instead of inventing arguments", () => {
    const draft = compileRecordedSkillDraft({
      runId: "run-inputless",
      task: "Inspect",
      chunks: [{ stream: "stdout", data: `${sessionTool("browser_snapshot")}\n` }],
    });
    expect(draft.actions).toHaveLength(1);
    expect(draft.actions[0]?.summary).toContain("recording did not retain its inputs");
    expect(draft.instructions).toContain("did not retain");
  });

  it("marks incomplete retained windows as truncated guidance", () => {
    const draft = compileRecordedSkillDraft({
      runId: "run-gap",
      task: "Inspect",
      chunks: [{ stream: "stdout", data: `${sessionTool("browser_snapshot")}\n` }],
      logIncomplete: true,
    });
    expect(draft.truncated).toBe(true);
    expect(draft.instructions).toContain("omitted part of the event log");
  });
});

describe("coderabbit review fixes", () => {
  it("records command-style tool events instead of dropping them", () => {
    const draft = compileRecordedSkillDraft({
      runId: "run-cmd",
      task: "ship it",
      chunks: [{ stream: "stdout", data: `${sessionTool("git status")}\n` }],
    });
    expect(draft.actions.length).toBe(1);
    expect(draft.actions[0]?.tool).toBe("shell_command");
    expect(draft.actions[0]?.summary).toContain("git status");
  });

  it("propagates input truncation into the truncated flag", () => {
    const bigArray = Array.from({ length: 20 }, (_, i) => `v${i}`);
    const draft = compileRecordedSkillDraft({
      runId: "run-trunc",
      task: "ship it",
      chunks: [{ stream: "stdout", data: `${claudeTool("browser_type", { selector: "input", text: "x", items: bigArray })}\n` }],
    });
    expect(draft.truncated).toBe(true);
  });

  it("expands browser_run_steps into their operations", () => {
    const draft = compileRecordedSkillDraft({
      runId: "run-steps",
      task: "ship it",
      chunks: [{ stream: "stdout", data: `${sessionTool("browser_run_steps", { steps: [{ action: "open", url: "https://example.com" }, { action: "click", selector: "#go" }] })}\n` }],
    });
    // user-specific values like urls are parameterized into placeholders by design
    expect(draft.actions[0]?.summary).toContain("open");
    expect(draft.actions[0]?.summary).toContain("click");
    expect(draft.actions[0]?.summary).toContain("#go");
    expect(draft.parameters.some((parameter) => parameter.actions.includes(1))).toBe(true);
  });

  it("enforces the instruction budget for single-action drafts", () => {
    const hugeInput: Record<string, unknown> = {};
    for (let i = 0; i < 24; i++) hugeInput[`field${i}`] = `user${i}@example.com `.repeat(12);
    const draft = compileRecordedSkillDraft({
      runId: "run-huge",
      task: "ship it",
      chunks: [{ stream: "stdout", data: `${claudeTool("browser_type", { selector: "input", text: "x", ...hugeInput })}\n` }],
    });
    expect(draft.instructions.length).toBeLessThanOrEqual(15500);
  });
});
