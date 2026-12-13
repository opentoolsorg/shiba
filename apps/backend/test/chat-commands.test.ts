import { describe, expect, it } from "vitest";
import { chatCommandHelpText, chatReplyTierEffort, parseChatCommand } from "@shiba/shared";
import {
  CHAT_STOP_REFUSED,
  consumeChatReplyTier,
  isChatThreadMuted,
  pendingChatReplyEffort,
  readChatThreadControls,
  runChatCommand,
  stopChatThreadRuns,
} from "../src/chat-commands.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { runsOrchestrator } from "./helpers/runs-orchestrator.js";

const KEY = "slack:T1:C1:1758217392.000100";

function commandEnv(overrides: Record<string, unknown> = {}) {
  const fixture = customAgentD1();
  return { AGENT_AUDIT: fixture.database, SHIBA_CHAT_COMMANDS: "1", ...overrides } as never;
}

describe("parseChatCommand", () => {
  it("reads a whole-message !command in any case", () => {
    expect(parseChatCommand("  !STOP ")).toEqual({ name: "stop" });
    expect(parseChatCommand("!deep")).toEqual({ name: "deep" });
  });

  it("ignores unknown commands, bare words and commands inside a task", () => {
    expect(parseChatCommand("!launch")).toBeNull();
    expect(parseChatCommand("stop")).toBeNull();
    expect(parseChatCommand("please !stop the deploy")).toBeNull();
  });

  it("accepts a bare word only as a /shiba argument", () => {
    expect(parseChatCommand("mute", { slashArgument: true })).toEqual({ name: "mute" });
    expect(parseChatCommand("!help", { slashArgument: true })).toEqual({ name: "help" });
  });
});

describe("chatReplyTierEffort", () => {
  it("maps a tier onto an effort only where the harness supports it", () => {
    expect(chatReplyTierEffort("fast", "codex")).toBe("low");
    expect(chatReplyTierEffort("deep", "claude-code")).toBe("high");
    expect(chatReplyTierEffort("deep", "grok")).toBeUndefined();
  });
});

describe("chat thread controls", () => {
  it("records mute and a one-shot tier that clears once consumed", async () => {
    const env = commandEnv();
    expect(await runChatCommand(env, { command: { name: "mute" }, controlKey: KEY, actor: "slack:U1", canStop: false, orchestrators: async () => [] }))
      .toMatch(/^Muted/);
    expect(await isChatThreadMuted(env, KEY)).toBe(true);
    await runChatCommand(env, { command: { name: "deep" }, controlKey: KEY, actor: "slack:U1", canStop: false, orchestrators: async () => [] });
    const pending = await pendingChatReplyEffort(env, KEY, "codex");
    expect(pending).toEqual({ tier: "deep", effort: "high" });
    await consumeChatReplyTier(env, KEY, "deep");
    expect(await readChatThreadControls(env, KEY)).toEqual({ muted: true, nextTier: null });
  });

  it("reads nothing while the flag is off", async () => {
    const env = commandEnv({ SHIBA_CHAT_COMMANDS: "0" });
    await runChatCommand(env, { command: { name: "mute" }, controlKey: KEY, actor: "slack:U1", canStop: false, orchestrators: async () => [] });
    expect(await isChatThreadMuted(env, KEY)).toBe(false);
  });
});

describe("stop", () => {
  it("cancels only active top-level runs", async () => {
    const { stub, cancelled } = runsOrchestrator([
      { runId: "r1", status: "running" },
      { runId: "r2", status: "succeeded" },
      { runId: "r3", status: "running", parentRunId: "r1" },
    ]);
    expect(await stopChatThreadRuns([stub])).toEqual({ cancelled: 1, failed: 0 });
    expect(cancelled).toEqual(["r1"]);
  });

  it("refuses a person who is not an approver and touches no orchestrator", async () => {
    let resolved = false;
    const text = await runChatCommand(commandEnv(), {
      command: { name: "stop" }, controlKey: KEY, actor: "slack:U2", canStop: false,
      orchestrators: async () => { resolved = true; return []; },
    });
    expect(text).toBe(CHAT_STOP_REFUSED);
    expect(resolved).toBe(false);
  });

  it("says when nothing is running", async () => {
    const { stub } = runsOrchestrator([{ runId: "r1", status: "failed" }]);
    expect(await runChatCommand(commandEnv(), {
      command: { name: "stop" }, controlKey: KEY, actor: "slack:U1", canStop: true, orchestrators: async () => [stub],
    })).toBe("Nothing is running in this thread.");
  });
});

describe("help", () => {
  it("lists every command and names the slash form when there is one", () => {
    const text = chatCommandHelpText({ slashCommand: "/shiba" });
    for (const name of ["!stop", "!fast", "!deep", "!mute", "!unmute", "!help"]) expect(text).toContain(name);
    expect(text).toContain("/shiba stop");
    expect(text).toContain("never start work or create an approval");
  });
});
