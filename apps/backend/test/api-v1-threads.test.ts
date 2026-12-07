import { describe, expect, it, vi } from "vitest";
import type { DelegatedRun } from "@shiba/shared";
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

const run: DelegatedRun = { runId: "r1", sandboxId: "s1", repoUrl: "https://github.com/acme/repo", task: "Fix bugs\nsecond line",
  baseBranch: "main", publishPullRequest: false, generation: 2, status: "completed", createdAt: 1000, updatedAt: 4000,
  summary: "Fixed bugs", signals: [{ kind: "sandbox.ready", at: 2000 }, { kind: "harness.started", at: 3000 }] };
const runs: Record<string, DelegatedRun> = {
  r1: run,
  nosummary: { ...run, runId: "nosummary", status: "running", summary: undefined as never, signals: [] },
  failarchive: { ...run, runId: "failarchive" },
};
const env = { CODING_MODEL: "x" } as unknown as Env;
const principal = (scopes: V1Principal["scopes"] = ["api:read", "api:write"]): V1Principal => ({ principal: "user-1", orgId: "org-1", scopes });

async function call(path: string, method = "GET", body?: string, scopes?: V1Principal["scopes"]) {
  const forwarded: Array<{ method: string; path: string; body: string }> = [];
  const getStub = async () => ({ fetch: async (request: Request) => {
    const url = new URL(request.url);
    forwarded.push({ method: request.method, path: url.pathname + url.search, body: await request.text() });
    const match = url.pathname.match(/^\/api\/runs\/([^/]+)(\/archive)?$/);
    const id = match ? decodeURIComponent(match[1]!) : "";
    if (id === "boom") return new Response("store down", { status: 503, headers: { "x-extra": "1" } });
    if (!runs[id]) return Response.json({ error: "Run not found." }, { status: 404 });
    if (match![2]) return id === "failarchive" ? Response.json({ error: "archive failed" }, { status: 409 })
      : Response.json({ run: { ...runs[id], archivedAt: 5000 } });
    return Response.json({ run: runs[id] });
  } });
  const response = await handleV1(
    new Request(`https://worker.test/api/v1${path}`, { method, ...(body === undefined ? {} : { body, headers: { "content-type": "application/json" } }) }),
    env, { authorize: async () => principal(scopes), resolveTarget: async () => ({ agentName: "agent-1", userId: "user-1" }), getStub });
  if (!response) return { status: null };
  const text = await response.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* text body */ }
  if (parsed && typeof parsed === "object" && "exportedAt" in parsed) (parsed as Record<string, unknown>).exportedAt = "<now>";
  const headers = Object.fromEntries(["content-type", "cache-control", "content-disposition", "x-extra"].flatMap((name) => {
    const value = response.headers.get(name);
    return value === null ? [] : [[name, value]];
  }));
  return { status: response.status, headers, body: parsed, forwarded };
}

const cursor = btoa(JSON.stringify({ id: "r1:assistant", createdAt: new Date(4000).toISOString() })).replace(/=+$/, "");
const cases: Array<[string, string, string?, V1Principal["scopes"]?]> = [
  ["GET", "/threads/r1/messages"], ["GET", "/threads/r1/messages?limit=1"], ["GET", `/threads/r1/messages?cursor=${cursor}`],
  ["GET", "/threads/r1/messages?cursor=bad"], ["GET", "/threads/r1/messages?limit=0"], ["GET", "/threads/r1/messages?limit=abc"],
  ["GET", "/threads/r1/messages?activityLimit=x"], ["GET", "/threads/r1/messages?limit=1&limit=2"], ["GET", "/threads/r1/messages?limit=9999"],
  ["GET", "/threads/r1/messages?limit="], ["GET", "/threads/r1/messages?limit=1&activityLimit=2&unknown=3"],
  ["GET", "/threads/nosummary/messages"], ["GET", "/threads/missing/messages"], ["GET", "/threads/boom/messages"], ["GET", "/threads/%E0/messages"],
  ["GET", "/threads/r%31/messages"], ["PUT", "/threads/r1/messages", "{}"], ["DELETE", "/threads/r1/messages"], ["HEAD", "/threads/r1/messages"],
  ["POST", "/threads/r1/messages", "{}"], ["POST", "/threads/r1/messages", "{bad"], ["POST", "/threads/missing/messages", "{}"],
  ["GET", "/threads/r1/export"], ["GET", "/threads/r1/export?format=json"], ["GET", "/threads/r1/export?format=json&level=activity"],
  ["GET", "/threads/r1/export?level=activity"], ["GET", "/threads/r1/export?level=full"], ["GET", "/threads/r1/export?level=bad"],
  ["GET", "/threads/r1/export?format=xml"], ["GET", "/threads/r1/export?subagents=false&format=json"], ["GET", "/threads/r1/export?subagents=maybe"],
  ["GET", "/threads/nosummary/export?format=json&level=activity"], ["GET", "/threads/nosummary/export"], ["GET", "/threads/missing/export"],
  ["GET", "/threads/%E0/export"], ["POST", "/threads/r1/export", "{}"],
  ["GET", "/threads/r1/questions"], ["GET", "/threads/missing/questions"], ["GET", "/threads/%E0/questions"], ["POST", "/threads/r1/questions", "{}"],
  ["POST", "/threads/r1/questions/a1", '{"answer":"approve"}'], ["POST", "/threads/r1/questions/a1", "{bad"], ["POST", "/threads/r1/questions/a1"],
  ["POST", "/threads/r1/questions/a1", "[]"], ["POST", "/threads/r1/questions/a1", "null"], ["POST", "/threads/missing/questions/a1", "{}"],
  ["POST", "/threads/%E0/questions/a1", "{}"], ["POST", "/threads/r1/questions/%E0", "{}"], ["GET", "/threads/r1/questions/a1"], ["PATCH", "/threads/r1/questions/a1", "{}"],
  ["POST", "/threads/r1/compact", "{}"], ["POST", "/threads/r1/compact", "{bad"], ["POST", "/threads/r1/compact"], ["POST", "/threads/missing/compact", "{}"],
  ["GET", "/threads/r1/compact"], ["PUT", "/threads/r1/compact", "{}"], ["POST", "/threads/%E0/compact", "{}"],
  ["PATCH", "/threads/r1", '{"archived":true}'], ["PATCH", "/threads/r1", '{"status":"archived"}'], ["PATCH", "/threads/r1", '{"status":"archived","archived":true}'],
  ["PATCH", "/threads/r1", '{"status":"ready","archived":true}'], ["PATCH", "/threads/r1", '{"status":"ready"}'], ["PATCH", "/threads/r1", "{}"],
  ["PATCH", "/threads/r1", '{"archived":false}'], ["PATCH", "/threads/r1", '{"title":"New"}'], ["PATCH", "/threads/r1", '{"title":null}'],
  ["PATCH", "/threads/r1", '{"spendLimitMicros":5}'], ["PATCH", "/threads/r1", '{"spendLimitMicros":0}'], ["PATCH", "/threads/r1", '{"expectedVersion":1}'],
  ["PATCH", "/threads/r1", '{"expectedVersion":-1}'], ["PATCH", "/threads/r1", '{"clientOperationId":"op"}'], ["PATCH", "/threads/r1", '{"clientOperationId":""}'],
  ["PATCH", "/threads/r1", '{"unknown":1}'], ["PATCH", "/threads/r1", '{"archived":"yes"}'], ["PATCH", "/threads/r1", '{"status":"other"}'],
  ["PATCH", "/threads/r1", '{"expectedArchiveVersion":0,"archived":true}'], ["PATCH", "/threads/r1", "{bad"], ["PATCH", "/threads/r1"], ["PATCH", "/threads/r1", "[]"],
  ["PATCH", "/threads/missing", '{"archived":true}'], ["PATCH", "/threads/missing", "{bad"], ["PATCH", "/threads/boom", '{"archived":true}'],
  ["PATCH", "/threads/failarchive", '{"archived":true}'], ["PATCH", "/threads/%E0", "{}"], ["PATCH", "/threads/nosummary", '{"archived":true}'],
  ["GET", "/threads/r1"], ["GET", "/threads/missing"], ["DELETE", "/threads/r1"], ["PUT", "/threads/r1", "{}"], ["POST", "/threads/r1", "{}"],
  ["GET", "/threads/a%2Fb/messages"], ["GET", "/threads/%2541/export"], ["GET", "/threads/r1/messages/"], ["PATCH", "/threads/a%2Fb", '{"archived":true}'],
  ["POST", "/threads/a%2Fb/questions/c%2Fd", "{}"], ["PATCH", "/threads/r1/", "{}"], ["PATCH", "/threads/r1", '{"archived":true,"archived":false}'],
  ["PATCH", "/threads/r1", '{"archived":true}', ["api:read"]], ["GET", "/threads/r1/messages", undefined, []],
];

describe("v1 threads and messages group (frozen wire format)", () => {
  it.each(cases)("%s %s %s", async (method, path, body, scopes) => {
    expect(await call(path, method, body, scopes)).toMatchSnapshot();
  });
});
