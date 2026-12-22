import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import type { V1Context } from "../src/v1/context.js";

const state = vi.hoisted(() => ({
  runtimeCalls: [] as Array<{ url: string; body: Record<string, unknown> }>,
  runtimeResponse: undefined as Response | undefined,
  access: "manage" as "none" | "view" | "chat" | "manage",
  visible: null as Array<Record<string, unknown>> | null,
}));

vi.mock("../src/org-request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/org-request-auth.js")>(),
  resolveOrgForApiRequest: vi.fn(async () => ({
    orgId: "self-hosted",
    principal: { principal: "ci", orgId: "self-hosted", scopes: ["api:read", "api:write"] },
  })),
}));
vi.mock("../src/custom-agents-resolve.js", () => ({
  resolveCustomAgentForRun: vi.fn(async () => ({
    id: "emp-1", orgId: "self-hosted", slug: "scout", version: 2,
    config: { name: "Scout", instructions: "Answer carefully.", harness: "opencode", codingModel: "secret-model", connectionId: "conn", defaultRepoUrl: "https://github.com/acme/repo" },
    createdAt: 1000, updatedAt: 1000,
  })),
}));
vi.mock("../src/custom-agents-routes.js", () => ({
  handleCustomAgents: vi.fn(async (request: Request) => {
    state.runtimeCalls.push({ url: new URL(request.url).pathname, body: await request.json() as Record<string, unknown> });
    return state.runtimeResponse ?? Response.json({ answer: "deterministic answer", execution: { id: "exec-1", status: "completed" } });
  }),
}));
vi.mock("../src/governance/employee-access.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/governance/employee-access.js")>(),
  resolveEmployeeAccess: vi.fn(async () => state.access),
  visibleEmployees: vi.fn(async (_env: unknown, _workspaceId: string, _userId: string, agents: Array<Record<string, unknown>>) => state.visible ?? agents),
}));
vi.mock("../src/custom-agents-store.js", () => ({
  listCustomAgents: vi.fn(async () => [{ id: "emp-1", orgId: "self-hosted", slug: "scout", version: 2, config: { name: "Scout" }, createdAt: 1000, updatedAt: 1000 }]),
}));

import { handleOpenAiCompatible } from "../src/v1/openai-compatible.js";
import { resolveOrgForApiRequest } from "../src/org-request-auth.js";

function fixture(path: string, body?: unknown): V1Context {
  const request = new Request(`https://worker.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", authorization: "Bearer shk_0123456789abcdef_0123456789abcdef0123456789abcdef0123456789abcdef" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    request,
    url: new URL(request.url),
    env: { AGENT_AUDIT: {} } as Env,
    forward: vi.fn(),
    principal: { principal: "ci", orgId: "self-hosted", scopes: ["api:read", "api:write"] },
  };
}

describe("OpenAI-compatible employee chat facade", () => {
  beforeEach(() => {
    state.runtimeCalls = [];
    state.runtimeResponse = undefined;
    state.access = "manage";
    state.visible = null;
    vi.mocked(resolveOrgForApiRequest).mockResolvedValue({
      orgId: "self-hosted",
      principal: { principal: "ci", orgId: "self-hosted", scopes: ["api:read", "api:write"] },
    } as never);
  });

  it("creates an inference-only completion without forwarding harness, repository, connection, or tool actor authority", async () => {
    const response = await handleOpenAiCompatible(fixture("/api/v1/chat/completions", {
      model: "scout",
      messages: [{ role: "user", content: "hello" }],
      temperature: 0.2,
    }));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ object: "chat.completion", model: "emp-1", choices: [{ message: { role: "assistant", content: "deterministic answer" }, finish_reason: "stop" }] });
    expect(state.runtimeCalls).toHaveLength(1);
    expect(state.runtimeCalls[0]?.url).toBe("/api/custom-agents/emp-1/runtime/chat");
    expect(state.runtimeCalls[0]?.body).toMatchObject({ mode: "chat", message: "hello", inferenceOnly: true });
    expect(state.runtimeCalls[0]?.body).not.toHaveProperty("toolActorId");
    expect(state.runtimeCalls[0]?.body).not.toHaveProperty("profile");
  });

  it("rejects over-limit flattened input and over-long derived conversation identity before inference", async () => {
    const tooLong = await handleOpenAiCompatible(fixture("/api/v1/chat/completions", {
      model: "scout",
      messages: [{ role: "system", content: "x".repeat(6000) }, { role: "user", content: "y".repeat(7000) }],
    }));
    expect(tooLong?.status).toBe(400);
    const longUser = await handleOpenAiCompatible(fixture("/api/v1/chat/completions", {
      model: "scout", user: "u".repeat(117), messages: [{ role: "user", content: "hello" }],
    }));
    expect(longUser?.status).toBe(400);
    expect(state.runtimeCalls).toHaveLength(0);
  });

  it("reports a cut answer as a length finish, not as an error", async () => {
    const cut = { code: "cut_off", error: "The answer was cut off. The text so far is saved.", execution: { id: "exec-cut", status: "failed" } };
    state.runtimeResponse = Response.json({ ...cut, answer: "half an answer" });
    const buffered = await handleOpenAiCompatible(fixture("/api/v1/chat/completions", { model: "scout", messages: [{ role: "user", content: "hello" }] }));
    expect(await buffered?.json()).toMatchObject({ choices: [{ message: { content: "half an answer" }, finish_reason: "length" }] });
    state.runtimeResponse = new Response(`data: ${JSON.stringify({ type: "delta", text: "half" })}\n\ndata: ${JSON.stringify({ type: "error", ...cut })}\n\n`, { headers: { "content-type": "text/event-stream" } });
    const streamed = await (await handleOpenAiCompatible(fixture("/api/v1/chat/completions", { model: "scout", stream: true, messages: [{ role: "user", content: "hello" }] })))?.text();
    expect(streamed).toContain('"finish_reason":"length"');
    expect(streamed).not.toContain('"error"');
    expect(streamed).toContain("data: [DONE]");
  });

  it("translates durable employee stream events into OpenAI chunks and a done sentinel", async () => {
    const internal = `id: 1\ndata: ${JSON.stringify({ type: "execution", execution: { id: "exec-stream" } })}\n\n` +
      `id: 2\ndata: ${JSON.stringify({ type: "delta", text: "streamed answer" })}\n\n` +
      `id: 3\ndata: ${JSON.stringify({ type: "done", answer: "streamed answer", execution: { id: "exec-stream" } })}\n\n`;
    state.runtimeResponse = new Response(internal, { headers: { "content-type": "text/event-stream" } });
    const response = await handleOpenAiCompatible(fixture("/api/v1/chat/completions", {
      model: "scout", stream: true, messages: [{ role: "user", content: "hello" }],
    }));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toContain("text/event-stream");
    const text = await response?.text() ?? "";
    expect(text).toContain('"chat.completion.chunk"');
    expect(text).toContain('"content":"streamed answer"');
    expect(text).toContain('"finish_reason":"stop"');
    expect(text).toContain("data: [DONE]");
    expect(state.runtimeCalls[0]?.url).toBe("/api/custom-agents/emp-1/runtime/chat/stream");
    expect(state.runtimeCalls[0]?.body.inferenceOnly).toBe(true);
  });

  it("filters model listing and enforces chat access in team workspaces", async () => {
    const workspaceId = `ws_${"a".repeat(24)}`;
    vi.mocked(resolveOrgForApiRequest).mockResolvedValue({
      orgId: `team:${workspaceId}`,
      principal: { principal: "member@example.test", orgId: `team:${workspaceId}`, scopes: ["api:read", "api:write"] },
    } as never);
    state.visible = [];
    const models = await handleOpenAiCompatible(fixture("/api/v1/models"));
    expect(await models?.json()).toMatchObject({ object: "list", data: [] });
    state.access = "view";
    const denied = await handleOpenAiCompatible(fixture("/api/v1/chat/completions", { model: "scout", messages: [{ role: "user", content: "hello" }] }));
    expect(denied?.status).toBe(403);
    state.access = "none";
    const hidden = await handleOpenAiCompatible(fixture("/api/v1/chat/completions", { model: "scout", messages: [{ role: "user", content: "hello" }] }));
    expect(hidden?.status).toBe(404);
    expect(state.runtimeCalls).toHaveLength(0);
  });
});
