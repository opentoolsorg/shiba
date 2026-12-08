import { describe, expect, it, vi } from "vitest";
import type { DelegatedRun } from "@shiba/shared";
import type { Env } from "../src/env.js";
import type { V1Context } from "../src/v1/context.js";
import { handleV1 } from "../src/v1-routes.js";

vi.mock("@cloudflare/sandbox", () => ({ Sandbox: class {}, ContainerProxy: class {}, proxyToSandbox: vi.fn().mockResolvedValue(null), getSandbox: vi.fn() }));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(), routeAgentRequest: vi.fn().mockResolvedValue(null) }));

const run: DelegatedRun = { runId: "r1", sandboxId: "s1", repoUrl: "https://github.com/acme/repo", task: "Fix bugs",
  baseBranch: "main", publishPullRequest: false, generation: 2, status: "completed", createdAt: 1000, updatedAt: 4000,
  summary: "Fixed bugs", signals: [{ kind: "sandbox.ready", at: 2000 }, { kind: "harness.started", at: 3000 }] };

function fixture(path: string, method = "GET", body?: unknown, current = run) {
  const request = new Request(`https://worker.test/api/v1${path}`, { method,
    headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const forward = vi.fn(async (verb: string, route: string, _input?: Record<string, unknown>) => {
    if (verb === "DELETE") return Response.json({ run: { ...current, status: "cancelled" } });
    if (route.endsWith("/archive")) return Response.json({ run: { ...current, archivedAt: 5000 } });
    if (verb === "POST") return Response.json({ ok: true, approvalId: "a1" });
    return Response.json({ run: current });
  });
  const ctx: V1Context = {
    request, url: new URL(request.url), env: {} as Env, forward,
    principal: { principal: "test", orgId: "self-hosted", scopes: ["api:read", "api:write", "api:keys:admin"] },
  };
  return { ctx, forward };
}

// Threads and messages are served by the Effect contract; drive them through the dispatcher with the fixture's forward.
async function handleThreads(ctx: V1Context): Promise<Response | null> {
  return handleV1(ctx.request, ctx.env, {
    authorize: async () => ctx.principal,
    resolveTarget: async () => ({ agentName: "agent", userId: "test" }),
    getStub: async () => ({ fetch: async (internal) => ctx.forward(internal.method, new URL(internal.url).pathname) }),
  });
}
const handleMessages = handleThreads;

describe("v1 method errors", () => {
  it.each([
    ["/capabilities", "HEAD", "GET"],
    ["/capabilities", "OPTIONS", "GET"],
    ["/threads/r1/messages", "DELETE", "GET, POST"],
  ])("advertises allowed methods for %s when called with %s", async (path, method, allow) => {
    const { ctx, forward } = fixture(path, method);
    const response = await handleThreads(ctx);
    expect(response?.status).toBe(405);
    expect(response?.headers.get("Allow")).toBe(allow);
    if (method !== "HEAD") expect(await response?.json()).toEqual({ ok: false, error: "method_not_allowed" });
    expect(forward).not.toHaveBeenCalled();
  });
});

describe("v1 messages and thread mutations", () => {
  it("paginates the stored task and summary backward", async () => {
    const first = await (await handleMessages(fixture("/threads/r1/messages?limit=1").ctx))!.json() as { nextCursor: string };
    expect(first).toMatchObject({ hasMore: true, messages: [{ role: "assistant", content: run.summary }] });
    const next = await (await handleMessages(fixture(`/threads/r1/messages?cursor=${first.nextCursor}`).ctx))!.json();
    expect(next).toMatchObject({ hasMore: false, messages: [{ role: "user", content: run.task }] });
    expect((await handleMessages(fixture("/threads/r1/messages?cursor=bad").ctx))!.status).toBe(400);
    expect((await handleMessages(fixture("/threads/r1/messages?limit=0").ctx))!.status).toBe(400);
  });
  it("exports JSON and Markdown from persisted data only", async () => {
    const response = await handleMessages(fixture("/threads/r1/export?format=json&level=activity").ctx);
    expect(await response!.json()).toMatchObject({ schemaVersion: 1, thread: { id: "r1" }, runs: [{ entries: [{ type: "message" }, { type: "message" }, { type: "tool_call" }, { type: "tool_call" }] }] });
    const markdown = await handleMessages(fixture("/threads/r1/export").ctx);
    expect(markdown!.headers.get("content-type")).toContain("text/markdown");
    expect(await markdown!.text()).toContain("Fixed bugs");
    expect((await handleMessages(fixture("/threads/r1/export?level=full").ctx))!.status).toBe(501);
  });
  it("archives through the existing durable mutation", async () => {
    const f = fixture("/threads/r1", "PATCH", { archived: true });
    expect(await (await handleThreads(f.ctx))!.json()).toMatchObject({ ok: true, thread: { id: "r1", status: "archived" } });
    expect(f.forward).toHaveBeenLastCalledWith("POST", "/api/runs/r1/archive");
  });
  it.each([{ title: "New title" }, { archived: false }, { expectedArchiveVersion: 0, archived: true }])("explicitly rejects unsupported metadata: %j", async (body) => {
    expect((await handleThreads(fixture("/threads/r1", "PATCH", body).ctx))!.status).toBe(501);
  });
  it("does not turn arbitrary question answers into approval decisions", async () => {
    expect(await (await handleThreads(fixture("/threads/r1/questions").ctx))!.json()).toEqual({ ok: true, questions: [] });
    const f = fixture("/threads/r1/questions/a1", "POST", { answer: "approve" });
    expect((await handleThreads(f.ctx))!.status).toBe(404);
    expect(f.forward).toHaveBeenCalledTimes(1);
    expect((await handleThreads(fixture("/threads/r1/compact", "POST", {}).ctx))!.status).toBe(501);
  });
});
