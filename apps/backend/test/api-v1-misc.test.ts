import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DelegatedRun, SpineEvent } from "@shiba/shared";
import type { Env } from "../src/env.js";
import type { V1Principal } from "../src/v1-auth.js";
import { handleV1 } from "../src/v1-routes.js";

vi.mock("@cloudflare/sandbox", () => ({
  Sandbox: class {},
  ContainerProxy: class {},
  proxyToSandbox: vi.fn().mockResolvedValue(null),
  getSandbox: vi.fn(),
}));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(), routeAgentRequest: vi.fn().mockResolvedValue(null) }));

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const root: DelegatedRun = {
  runId: "root", sandboxId: "s1", repoUrl: "https://github.com/acme/repo", task: "Fix the bug\nmore",
  baseBranch: "main", publishPullRequest: true, generation: 3, status: "completed", createdAt: NOW - 50_000, updatedAt: NOW - 10_000,
  route: { purpose: "coding", connectionId: null, modelId: "claude-opus-5-5", harness: "claude", policyVersion: 1 }, authAccount: "me",
  signals: [{ kind: "harness.started", at: NOW - 40_000 }], usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.25 },
};
const child: DelegatedRun = {
  ...root, runId: "child", parentRunId: "root", subagentPath: "1", subagentSandbox: "fresh", role: "explorer",
  task: "Inspect the parser\nLook", createdAt: NOW - 30_000, updatedAt: NOW - 20_000, summary: "Found it",
};
const grandchild: DelegatedRun = { ...child, runId: "grandchild", parentRunId: "child", subagentPath: "1.1", usage: undefined, createdAt: NOW - 25_000 };
const running: DelegatedRun = { ...root, runId: "live", status: "running", route: undefined, authAccount: undefined, usage: { costUsd: 0.5, inputTokens: 1 } };
const runs = [root, child, grandchild, running];

const spine: SpineEvent[] = [
  { seq: 5, at: 1000, commandId: "c1", kind: "run.proposed", runId: "root" },
  { seq: 6, at: 2000, commandId: "c2", kind: "side_effect.requested", runId: "root" },
  { seq: 7, at: 3000, commandId: "c3", kind: "run.started", runId: "live" },
  { seq: 8, at: 4000, commandId: "c4", kind: "approval.answered", approvalId: "a1", runId: "root", payload: { approvalId: "a1", result: "approved" } },
  { seq: 9, at: 5000, commandId: "c5", kind: "run.completed", runId: "unknown-run" },
];

interface Backend { failRuns?: number; failBudget?: number; policy?: unknown; earliestSeq?: number; stall?: boolean; pages?: boolean }
const calls: string[] = [];

function backend(options: Backend) {
  return async (req: Request) => {
    const url = new URL(req.url);
    calls.push(`${req.method} ${url.pathname}${url.search}`);
    if (url.pathname === "/api/spine") {
      const since = url.searchParams.get("since");
      return Response.json({ events: since === null ? spine : spine.filter((event) => event.seq > Number(since)), outbox: [],
        earliestSeq: options.earliestSeq ?? 5, latestSeq: 9, totalEvents: spine.length });
    }
    if (url.pathname === "/api/usage/budget") {
      if (options.failBudget) return Response.json({ error: "budget down" }, { status: options.failBudget });
      return Response.json({ policy: options.policy ?? { dailyLimitUsd: 10, perRunLimitUsd: 2, weeklyLimitUsd: null, monthlyLimitUsd: null, enforcement: "block" } });
    }
    if (url.pathname === "/api/runs") {
      if (options.failRuns) return Response.json({ error: "store unavailable" }, { status: options.failRuns });
      if (options.stall) return Response.json({ runs: [root], hasMore: true, nextOffset: 0 });
      if (options.pages) {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        return Response.json({ runs: runs.slice(offset, offset + 2), hasMore: offset + 2 < runs.length, nextOffset: offset + 2 });
      }
      return Response.json({ runs, hasMore: false });
    }
    const match = url.pathname.match(/^\/api\/runs\/(.+)$/);
    const found = match && runs.find((run) => run.runId === decodeURIComponent(match[1]!));
    return found ? Response.json({ run: found }) : Response.json({ error: "Run not found." }, { status: 404 });
  };
}

const principal = (over: Partial<V1Principal> = {}): V1Principal =>
  ({ principal: "user-1", orgId: "org-1", scopes: ["api:read", "api:write"], ...over });
const env = { CODING_MODEL: "anthropic/claude-sonnet-5-5" } as unknown as Env;

async function call(path: string, options: { method?: string; who?: V1Principal | null; backend?: Backend; headers?: Record<string, string> } = {}) {
  calls.length = 0;
  const fetch = backend(options.backend ?? {});
  const response = await handleV1(new Request(`https://worker.test/api/v1${path}`, { method: options.method ?? "GET", headers: options.headers }), env, {
    authorize: async () => (options.who === undefined ? principal() : options.who),
    resolveTarget: async () => ({ agentName: "scoped-test", userId: "user-1" }),
    getStub: async () => ({ fetch }),
  });
  const text = response ? await response.text() : null;
  let body: unknown = text;
  try { body = text === null || text === "" ? text : JSON.parse(text); } catch { /* keep text */ }
  return { status: response?.status, contentType: response?.headers.get("content-type") ?? null, body, calls: [...calls] };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

const GET_PATHS = [
  "/billing/plan", "/billing/summary", "/usage", "/threads/root/usage", "/threads/live/usage", "/threads/r%2F1/usage", "/threads/missing/usage",
  "/threads/root/subagents", "/subagents/child", "/subagents/child/messages", "/events", "/events/head",
];

describe("v1 billing group", () => {
  it.each(GET_PATHS.slice(0, 6))("serves %s", async (path) => {
    expect(await call(path)).toMatchSnapshot();
  });
  it("passes a missing thread through", async () => {
    expect(await call("/threads/missing/usage")).toMatchSnapshot();
  });
  it("reports the summary against an unlimited policy", async () => {
    expect(await call("/billing/summary", { backend: { policy: { dailyLimitUsd: null, perRunLimitUsd: null, weeklyLimitUsd: null, monthlyLimitUsd: null, enforcement: "block" } } })).toMatchSnapshot();
  });
  it("falls back to the default policy when the budget has none", async () => {
    expect(await call("/billing/summary", { backend: { policy: undefined } })).toMatchSnapshot();
  });
  it("preserves budget and store failures", async () => {
    expect(await call("/billing/summary", { backend: { failBudget: 503 } })).toMatchSnapshot();
    expect(await call("/threads/root/usage", { backend: { failBudget: 503 } })).toMatchSnapshot();
    expect(await call("/usage", { backend: { failRuns: 503 } })).toMatchSnapshot();
    expect(await call("/billing/summary", { backend: { failRuns: 502 } })).toMatchSnapshot();
  });
  it("aggregates every run page and reports a stalled pagination", async () => {
    expect(await call("/usage", { backend: { pages: true } })).toMatchSnapshot();
    expect(await call("/usage", { backend: { stall: true } })).toMatchSnapshot();
  });
  it("rejects a malformed thread id and other methods", async () => {
    expect(await call("/threads/%E0/usage")).toMatchSnapshot();
    for (const path of ["/billing/plan", "/billing/summary", "/usage", "/threads/root/usage"]) {
      for (const method of ["POST", "PUT", "DELETE", "PATCH"]) expect(await call(path, { method }), `${method} ${path}`).toMatchSnapshot();
    }
  });
  it("answers HEAD like any non-GET", async () => {
    expect(await call("/usage", { method: "HEAD" })).toMatchSnapshot();
  });
  it("lets a read-only key read but not write", async () => {
    expect((await call("/billing/plan", { who: principal({ scopes: ["api:read"] }) })).status).toBe(200);
    expect(await call("/billing/plan", { who: principal({ scopes: [] }) })).toMatchSnapshot();
    expect(await call("/billing/plan", { who: null })).toMatchSnapshot();
  });
  it("keeps API keys off the runtime stores", async () => {
    expect(await call("/usage", { who: principal({ apiKey: { id: "k1" } } as unknown as Partial<V1Principal>) })).toMatchSnapshot();
  });
});

describe("v1 subagents group", () => {
  it.each([
    "/threads/root/subagents", "/threads/root/subagents?limit=1", "/threads/root/subagents?limit=1&cursor=child",
    "/threads/root/subagents?limit=1&limit=2", "/threads/root/subagents?cursor=live", "/threads/live/subagents",
    "/threads/missing/subagents", "/subagents/child", "/subagents/grandchild", "/subagents/child/messages",
    "/subagents/root", "/subagents/root/messages", "/subagents/missing", "/subagents/missing/messages", "/subagents/c%68ild",
  ])("serves %s", async (path) => {
    expect(await call(path)).toMatchSnapshot();
  });
  it.each(["0", "101", "1.5", "nope", "", "-1", "1e1"])("rejects limit %s", async (limit) => {
    expect(await call(`/threads/root/subagents?limit=${limit}`)).toMatchSnapshot();
  });
  it("rejects malformed ids", async () => {
    expect(await call("/threads/%E0%A4%A/subagents")).toMatchSnapshot();
    expect(await call("/subagents/%E0")).toMatchSnapshot();
    expect(await call("/subagents/%E0/messages")).toMatchSnapshot();
  });
  it("preserves store failures", async () => {
    expect(await call("/threads/root/subagents", { backend: { failRuns: 503 } })).toMatchSnapshot();
    expect(await call("/subagents/child", { backend: { failRuns: 503 } })).toMatchSnapshot();
  });
  it("rejects other methods", async () => {
    for (const path of ["/threads/root/subagents", "/subagents/child", "/subagents/child/messages"]) {
      for (const method of ["POST", "PUT", "DELETE", "HEAD"]) expect(await call(path, { method }), `${method} ${path}`).toMatchSnapshot();
    }
  });
  it("gates unauthenticated and keyed callers first", async () => {
    expect(await call("/subagents/child", { who: null })).toMatchSnapshot();
    expect(await call("/subagents/child", { who: principal({ apiKey: { id: "k1" } } as unknown as Partial<V1Principal>) })).toMatchSnapshot();
  });
});

describe("v1 events group", () => {
  it.each([
    "/events", "/events/head", "/events?limit=1", "/events?limit=1&types=run.proposed,run.started", "/events?cursor=5&projectId=https://github.com/acme/repo",
    "/events?threadId=live", "/events?runId=root", "/events?types=", "/events?types=,%20run.started%20,", "/events?cursor=9", "/events?cursor=4",
    "/events?limit=500", "/events?limit=1&limit=9", "/events/head?cursor=zzz",
  ])("serves %s", async (path) => {
    expect(await call(path)).toMatchSnapshot();
  });
  it.each(["0", "501", "x", "", "1.5"])("rejects limit %s", async (limit) => {
    expect(await call(`/events?limit=${limit}`)).toMatchSnapshot();
  });
  it("rejects a bad cursor and an expired cursor", async () => {
    expect(await call("/events?cursor=abc")).toMatchSnapshot();
    expect(await call("/events?cursor=")).toMatchSnapshot();
    expect(await call("/events?cursor=2", { backend: { earliestSeq: 5 } })).toMatchSnapshot();
    expect(await call("/events?cursor=4", { backend: { earliestSeq: 5 } })).toMatchSnapshot();
  });
  it("ignores Last-Event-ID on the list route", async () => {
    expect(await call("/events", { headers: { "Last-Event-ID": "bad" } })).toMatchSnapshot();
  });
  it("preserves store failures", async () => {
    expect(await call("/events", { backend: { failRuns: 503 } })).toMatchSnapshot();
    expect(await call("/events/head", { backend: { failRuns: 503 } })).toMatchSnapshot();
  });
  it("rejects other methods", async () => {
    for (const path of ["/events", "/events/head"]) {
      for (const method of ["POST", "PUT", "DELETE", "HEAD"]) expect(await call(path, { method }), `${method} ${path}`).toMatchSnapshot();
    }
  });
  it("leaves unknown event paths to the router", async () => {
    expect(await call("/events/other")).toMatchSnapshot();
    expect(await call("/events/head/")).toMatchSnapshot();
  });
  it("keeps the SSE stream on the legacy path", async () => {
    const response = (await handleV1(new Request("https://worker.test/api/v1/events/stream?limit=1", { headers: { "Last-Event-ID": "6" } }), env, {
      authorize: async () => principal(),
      resolveTarget: async () => ({ agentName: "scoped-test", userId: "user-1" }),
      getStub: async () => ({ fetch: backend({}) }),
    }))!;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    const reader = response.body!.getReader();
    const chunk = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(chunk).toContain("id: 7\ndata: ");
    const gone = await handleV1(new Request("https://worker.test/api/v1/events/stream?cursor=1"), env, {
      authorize: async () => principal(),
      resolveTarget: async () => ({ agentName: "scoped-test", userId: "user-1" }),
      getStub: async () => ({ fetch: backend({ earliestSeq: 5 }) }),
    });
    expect(gone!.status).toBe(410);
  });
  it("keeps the thread SSE stream on the legacy path", async () => {
    const response = (await handleV1(new Request("https://worker.test/api/v1/threads/live/stream?limit=1"), env, {
      authorize: async () => principal(),
      resolveTarget: async () => ({ agentName: "scoped-test", userId: "user-1" }),
      getStub: async () => ({ fetch: backend({}) }),
    }))!;
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const chunk = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(chunk).toContain("evt_7");
    expect(chunk).not.toContain("evt_5");
  });
});
