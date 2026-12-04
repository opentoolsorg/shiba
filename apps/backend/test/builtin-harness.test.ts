/**
 * Built-in harness (Shiba agent): the Worker-side contract — endpoint table,
 * dummy-key env, the embedded run config, argv, event mapping, and the
 * registry/egress wiring. The in-sandbox script has its own test.
 */
import { describe, expect, it } from "vitest";
import { BUILTIN_AGENT_SOURCE } from "../src/harness/builtin-agent-source.js";
import type { BuiltinRunConfig } from "../src/harness/builtin-contract.js";
import {
  BUILTIN_ENDPOINTS,
  BUILTIN_PROVIDERS,
  BuiltinErrorEvent,
  BuiltinEventError,
  builtinHarness,
} from "../src/harness/builtin.js";
import { allowedHostsFor, resolveHarness } from "../src/harness/index.js";
import { GIT_EGRESS_HOSTS, PROVIDER_HOSTS, PROVIDER_KEY_ENV } from "../src/harness/types.js";
import type { CodingTaskInput } from "../src/opencode-input.js";
import { DUMMY_PROVIDER_KEY } from "../src/provider-gateway.js";

const task = (codingModel: string): CodingTaskInput => ({
  repoUrl: "https://github.com/owner/repo",
  task: "Fix it.",
  baseBranch: "main",
  publishPullRequest: false,
  sandboxId: "run-builtin1",
  codingModel,
});

const embeddedConfig = (contents: string): BuiltinRunConfig => {
  const match = /^"use strict";\nconst cfg = (.*);\n/.exec(contents);
  if (!match?.[1]) throw new Error("no embedded cfg");
  return JSON.parse(match[1]) as BuiltinRunConfig;
};

describe("builtin harness", () => {
  it("every endpoint's host is the provider's pinned egress host", () => {
    expect(BUILTIN_PROVIDERS.length).toBeGreaterThan(0);
    for (const provider of BUILTIN_PROVIDERS) {
      const row = BUILTIN_ENDPOINTS[provider];
      expect(new URL(row?.endpoint ?? "").host, provider).toBe(PROVIDER_HOSTS[provider]);
    }
  });

  it("container env holds only the dummy key in the provider's key env", () => {
    expect(builtinHarness.env(task("deepseek/deepseek-chat"), null)).toEqual({
      DEEPSEEK_API_KEY: DUMMY_PROVIDER_KEY,
    });
  });

  it("configFile embeds a parseable run config ahead of the agent source", () => {
    const file = builtinHarness.configFile(task("anthropic/claude-sonnet-4-6"), "run-builtin1");
    expect(file.path).toBe("/workspace/run-builtin1.shiba-agent.cjs");
    expect(file.contents.endsWith(BUILTIN_AGENT_SOURCE)).toBe(true);
    expect(embeddedConfig(file.contents)).toEqual({
      model: "claude-sonnet-4-6",
      protocol: "anthropic-messages",
      endpoint: "https://api.anthropic.com/v1/messages",
      keyEnv: PROVIDER_KEY_ENV.anthropic,
      task: "Fix it.",
      workdir: "/workspace/run-builtin1",
      maxSteps: 60,
      commandTimeoutMs: 600_000,
    });
  });

  it("buildArgv runs the written script with node", () => {
    expect(builtinHarness.buildArgv(task("openai/gpt-5"), "/workspace/run-builtin1")).toEqual([
      "node",
      "/workspace/run-builtin1.shiba-agent.cjs",
    ]);
  });

  it("parseEvent maps each agent line to a harness event", () => {
    const parse = (line: object) => builtinHarness.parseEvent(JSON.stringify(line));
    expect(parse({ type: "text", text: "hello" })).toEqual({ kind: "text", text: "hello" });
    expect(parse({ type: "tool", name: "read_file", summary: "src/a.ts" })).toEqual({
      kind: "tool",
      name: "read_file",
      text: "read_file: src/a.ts",
    });
    expect(parse({ type: "tool_result", name: "run_command", ok: false, summary: "exit 1" })).toEqual({
      kind: "progress",
      text: "run_command failed: exit 1",
    });
    expect(parse({ type: "usage", inputTokens: 1200, outputTokens: 30 })).toEqual({
      kind: "usage",
      usage: { inputTokens: 1200, outputTokens: 30 },
      text: "usage: 1,200 in / 30 out",
    });
    expect(parse({ type: "done", summary: "Fixed." })).toEqual({ kind: "result", text: "Fixed." });
    expect(builtinHarness.parseEvent("   ")).toBeNull();
  });

  it("an error line throws a sanitized BuiltinErrorEvent", () => {
    expect(() =>
      builtinHarness.parseEvent(JSON.stringify({ type: "error", message: "boom sk-secret" }), (t) =>
        t.replace("sk-secret", "[redacted]"),
      ),
    ).toThrow(new BuiltinErrorEvent("boom [redacted]"));
  });

  it("a garbage or non-object line throws BuiltinEventError", () => {
    expect(() => builtinHarness.parseEvent("not json")).toThrow(BuiltinEventError);
    expect(() => builtinHarness.parseEvent("[1]")).toThrow(BuiltinEventError);
  });

  it("resolves ungated and pins egress to the provider host plus git", () => {
    const harness = resolveHarness("builtin", undefined);
    expect(harness).toBe(builtinHarness);
    expect(allowedHostsFor(harness, "groq/llama-4")).toEqual(["api.groq.com", ...GIT_EGRESS_HOSTS]);
  });

  it("refuses a provider it cannot reach", () => {
    expect(() => builtinHarness.egressHosts("opencode-go/deepseek-v3.2")).toThrow(/builtin harness supports/);
  });
});
