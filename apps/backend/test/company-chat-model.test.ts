import { generateText, Output, stepCountIs, tool } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CompanyChatModelError, resolveCompanyChatModel } from "../src/company-chat-model.js";
import type { Env } from "../src/env.js";
import { deleteOrgModelKey, setOrgModelKey } from "../src/org-model-keys-store.js";
import { putUserProviderSecret } from "../src/user-provider-keys.js";
import {
  countWorkspaceAiReplies,
  getWorkspaceAiSettings,
  reserveWorkspaceAiReply,
  saveWorkspaceAiSettings,
} from "../src/workspace-ai-settings-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const TEAM_A = `team:ws_${"a1".repeat(12)}`;
const TEAM_B = `team:ws_${"b2".repeat(12)}`;

function fixture() {
  const records = new Map<string, string>();
  const env = {
    AGENT_AUDIT: customAgentD1().database,
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    AGENT_TOKENS: {
      get: async (key: string) => records.get(key) ?? null,
      put: async (key: string, value: string) => void records.set(key, value),
    },
  } as unknown as Env;
  return env;
}

afterEach(() => vi.unstubAllGlobals());

describe("workspace AI settings", () => {
  it("picks the first provider with a key until an owner chooses", async () => {
    const env = fixture();
    expect(await getWorkspaceAiSettings(env, TEAM_A)).toEqual({
      provider: null,
      model: null,
      backgroundModel: null,
      dailyReplyLimit: 300,
    });
    await setOrgModelKey(env, TEAM_A, "xai", "xai-key");
    expect(await getWorkspaceAiSettings(env, TEAM_A)).toMatchObject({ provider: "xai", model: null });
    await setOrgModelKey(env, TEAM_A, "openrouter", "sk-or-key");
    expect(await getWorkspaceAiSettings(env, TEAM_A)).toMatchObject({
      provider: "openrouter",
      model: "anthropic/claude-sonnet-5.6",
      backgroundModel: "anthropic/claude-haiku-5.5",
    });
    expect(await getWorkspaceAiSettings(env, TEAM_B)).toMatchObject({ provider: null });
  });

  it("does not move a company to another provider when the chosen key is removed", async () => {
    const env = fixture();
    await setOrgModelKey(env, TEAM_A, "anthropic", "sk-ant-key");
    await setOrgModelKey(env, TEAM_A, "openai", "sk-key");
    const choice = { provider: "openai", model: "gpt-6.2-sol", backgroundModel: "gpt-6-luna", dailyReplyLimit: 9 } as const;
    await saveWorkspaceAiSettings(env, TEAM_A, choice, "owner@example.test");
    expect(await getWorkspaceAiSettings(env, TEAM_A)).toEqual(choice);
    await deleteOrgModelKey(env, TEAM_A, "openai");
    expect(await getWorkspaceAiSettings(env, TEAM_A)).toMatchObject({ provider: null, dailyReplyLimit: 9 });
  });

  it("counts replies up to the limit for each workspace and UTC day", async () => {
    const env = fixture();
    const day = Date.UTC(2026, 11, 22, 23, 59);
    const results = await Promise.all([1, 2, 3].map(() => reserveWorkspaceAiReply(env, TEAM_A, 2, day)));
    expect(results.filter(Boolean)).toHaveLength(2);
    expect(await countWorkspaceAiReplies(env, TEAM_A, day)).toBe(2);
    expect(await reserveWorkspaceAiReply(env, TEAM_B, 2, day)).toBe(true);
    expect(await reserveWorkspaceAiReply(env, TEAM_A, 2, day + 60_000)).toBe(true);
    expect(await reserveWorkspaceAiReply(env, TEAM_B, 0, day + 60_000)).toBe(false);
    expect(await countWorkspaceAiReplies(env, TEAM_B, day + 60_000)).toBe(0);
  });
});

describe("company chat model", () => {
  /** The one request that a model sends, with a provider that refuses it. */
  async function requestOf(model: Parameters<typeof generateText>[0]["model"]) {
    let sent: { url: string; init: RequestInit } | undefined;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit) => {
      sent = { url: String(input), init };
      return Response.json({}, { status: 400 });
    });
    await generateText({ model, prompt: "hi", maxOutputTokens: 8_192, maxRetries: 0 }).catch(() => undefined);
    const headers = new Headers(sent!.init.headers);
    return {
      url: sent!.url,
      key: headers.get("x-api-key") ?? headers.get("x-goog-api-key") ?? headers.get("authorization"),
      redirect: sent!.init.redirect,
      body: JSON.parse(String(sent!.init.body)) as Record<string, unknown>,
    };
  }

  it.each([
    ["anthropic", "https://api.anthropic.com/v1/messages", "k-1", { model: "claude-sonnet-5-6", max_tokens: 8192 }],
    ["openai", "https://api.openai.com/v1/responses", "Bearer k-1", { model: "gpt-6.2-sol", max_output_tokens: 8192, store: false }],
    ["google", "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent", "k-1", { generationConfig: { maxOutputTokens: 8192 } }],
    ["openrouter", "https://openrouter.ai/api/v1/chat/completions", "Bearer k-1", { model: "anthropic/claude-sonnet-5.6", max_tokens: 8192 }],
  ] as const)("runs replies on the company's %s key", async (provider, url, key, body) => {
    const env = fixture();
    await setOrgModelKey(env, TEAM_A, provider, "k-1");
    const resolved = await resolveCompanyChatModel(env, TEAM_A, "reply");
    expect(resolved).toMatchObject({ provider, maxOutputTokens: 8_192 });
    const request = await requestOf(resolved.model);
    expect(request).toMatchObject({ url, key, redirect: "manual", body });
    for (const refused of ["temperature", "top_p", "top_k", "thinking"]) expect(request.body).not.toHaveProperty(refused);
  });

  it("uses the typed xAI model and the background model", async () => {
    const env = fixture();
    await setOrgModelKey(env, TEAM_A, "xai", "k-1");
    await expect(resolveCompanyChatModel(env, TEAM_A, "reply")).rejects.toThrow(CompanyChatModelError);
    await saveWorkspaceAiSettings(env, TEAM_A, { provider: "xai", model: "grok-a", backgroundModel: "grok-b", dailyReplyLimit: 1 }, "o");
    const background = await resolveCompanyChatModel(env, TEAM_A, "background");
    expect(background).toMatchObject({ provider: "xai", modelId: "grok-b", maxOutputTokens: 4_096 });
    expect(await requestOf(background.model)).toMatchObject({ url: "https://api.x.ai/v1/chat/completions", body: { model: "grok-b" } });
  });

  it("sends DeepSeek's thinking back between tool calls, and puts the JSON schema in the prompt", async () => {
    const env = fixture();
    await setOrgModelKey(env, TEAM_A, "deepseek", "sk-deep");
    const { model } = await resolveCompanyChatModel(env, TEAM_A, "reply");
    const answers = [
      { role: "assistant", content: null, reasoning_content: "I add.", tool_calls: [{ id: "c1", type: "function", function: { name: "add", arguments: '{"a":1}' } }] },
      { role: "assistant", content: "done" },
      { role: "assistant", content: '{"ok":true}' },
    ];
    const sent: Record<string, any>[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const message = answers[sent.push(JSON.parse(String(init.body))) - 1]!;
      return Response.json({ id: "x", created: 1, model: "m", choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    });
    const add = tool({ inputSchema: z.object({ a: z.number() }), execute: async () => "2" });
    expect((await generateText({ model, prompt: "hi", tools: { add }, stopWhen: stepCountIs(3) })).text).toBe("done");
    expect(sent[0]).toMatchObject({ model: "deepseek-v4-pro", thinking: { type: "disabled" } });
    expect(sent[1]!.messages[1]).toMatchObject({ role: "assistant", reasoning_content: "I add." });
    expect((await generateText({ model, prompt: "hi", output: Output.object({ schema: z.object({ ok: z.boolean() }) }) })).output).toEqual({ ok: true });
    expect(sent[2]!.response_format).toEqual({ type: "json_object" });
    expect(sent[2]!.messages[0]).toMatchObject({ role: "system", content: expect.stringContaining('"ok":{"type":"boolean"}') });
  });

  it("takes an employee's own model for replies only with the configured provider's prefix", async () => {
    const env = fixture();
    await setOrgModelKey(env, TEAM_A, "anthropic", "k-1");
    const pick = async (stored: string, purpose: "reply" | "background" = "reply") =>
      (await resolveCompanyChatModel(env, TEAM_A, purpose, stored)).modelId;
    expect(await pick("anthropic/claude-opus-5-6")).toBe("claude-opus-5-6");
    expect(await pick("anthropic/claude-opus-5-6", "background")).toBe("claude-haiku-5-5");
    for (const ignored of ["@cf/meta/llama", "openai/gpt-6.2-sol", "anthropic/../files"]) {
      expect(await pick(ignored)).toBe("claude-sonnet-5-6");
    }
  });

  it("fails closed without the company's own usable key", async () => {
    const env = fixture();
    // Keys of a member, of the deployment and of another company never count.
    await putUserProviderSecret(env, "member@example.test", "openai-api", "sk-personal");
    await setOrgModelKey(env, "self-hosted", "openai", "sk-operator");
    await setOrgModelKey(env, TEAM_B, "openai", "sk-company-b-9876");
    for (const orgId of [TEAM_A, "self-hosted", "team:", "team:other"]) {
      await expect(resolveCompanyChatModel(env, orgId, "reply"), orgId).rejects.toMatchObject({ code: "no_key" });
    }
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    env.MODEL_CREDENTIAL_KEY = "cd".repeat(32);
    const unreadable = await resolveCompanyChatModel(env, TEAM_B, "reply").catch((error: unknown) => error);
    expect(unreadable).toMatchObject({ code: "no_key", message: "An owner or admin needs to connect an AI key first." });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/9876|sk-/);
    log.mockRestore();
  });
});
