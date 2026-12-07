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

const run: DelegatedRun = { runId: "r1", sandboxId: "s1", repoUrl: "https://github.com/acme/repo", task: "Fix bugs",
  baseBranch: "main", publishPullRequest: false, generation: 2, status: "completed", createdAt: 1000, updatedAt: 4000,
  summary: "Fixed bugs", signals: [{ kind: "sandbox.ready", at: 2000 }, { kind: "harness.started", at: 3000 }] };
const principal: V1Principal = { principal: "user-1", orgId: "org-1", scopes: ["api:read", "api:write"] };
const env = {} as unknown as Env;

interface Sent { method: string; path: string; body: unknown }

function fixture(current: DelegatedRun = run, override?: (method: string, path: string) => Response | undefined) {
  const sent: Sent[] = [];
  const deps = {
    authorize: async () => principal,
    resolveTarget: async () => ({ agentName: "caller", userId: "u1" }),
    getStub: async () => ({
      fetch: async (request: Request) => {
        const url = new URL(request.url);
        const text = await request.text();
        sent.push({ method: request.method, path: url.pathname + url.search, body: text ? JSON.parse(text) : undefined });
        const custom = override?.(request.method, url.pathname);
        if (custom) return custom;
        if (request.method === "DELETE") return Response.json({ run: { ...current, status: "cancelled" } });
        if (request.method === "POST") return Response.json({ ok: true, approvalId: "a1" });
        return Response.json({ run: current });
      },
    }),
  };
  const call = async (path: string, method = "GET", body?: BodyInit | null, headers: Record<string, string> = {}) => {
    const response = await handleV1(new Request(`https://worker.test/api/v1${path}`, {
      method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined || body === null ? {} : { body }),
    }), env, deps);
    const text = response ? await response.text() : null;
    let json: unknown = text;
    try { json = text ? JSON.parse(text) : text; } catch { /* keep text */ }
    return { status: response?.status, contentType: response?.headers.get("content-type") ?? null, body: json };
  };
  return { call, sent };
}
const json = (value: unknown) => JSON.stringify(value);

describe("v1 runs group", () => {
  it.each(["pending", "running", "error", "unknown", "aborted", "cancelled", "completed"] as const)("lists the namesake run as %s", async (status) => {
    expect(await fixture({ ...run, status }).call("/threads/r1/runs")).toMatchSnapshot();
  });
  it("lists runs without milestones and with deliverables", async () => {
    expect(await fixture({ ...run, signals: [] }).call("/threads/r1/runs?limit=100")).toMatchSnapshot();
    const withFiles = { ...run, expectedDeliverables: ["a.md"], deliverables: [
      { path: "a.md", mediaType: "text/markdown", bytes: 3, sha256: "x".repeat(64), artifactId: "art", version: 2, sourceRunId: "r0", provenance: { skills: [{ skillId: "s", version: 1, name: "n" }], customAgent: { id: "c", version: 3 } }, review: { status: "approved", revision: 2, updatedAt: 9, note: "ok" } },
      { path: "b.md", mediaType: "text/markdown", bytes: 1, sha256: "y".repeat(64) },
    ] } as unknown as DelegatedRun;
    expect(await fixture(withFiles).call("/threads/r1/runs")).toMatchSnapshot();
    expect(await fixture(withFiles).call("/threads/r1/run-state")).toMatchSnapshot();
  });
  it("validates run list query", async () => {
    for (const query of ["limit=0", "limit=101", "limit=abc", "limit=", "limit=-1", "cursor=x", "cursor=", "limit=5&unknown=1", "limit=1&limit=500", "limit=500&limit=1", "limit=%20"]) {
      expect(await fixture().call(`/threads/r1/runs?${query}`), query).toMatchSnapshot(query);
    }
  });
  it("reads run-state and active-run", async () => {
    expect(await fixture().call("/threads/r1/run-state")).toMatchSnapshot();
    expect(await fixture({ ...run, status: "running", summary: undefined as unknown as string }).call("/threads/r1/run-state")).toMatchSnapshot();
    expect(await fixture().call("/threads/r1/active-run")).toMatchSnapshot();
    expect(await fixture({ ...run, status: "running" }).call("/threads/r1/active-run")).toMatchSnapshot();
    expect(await fixture({ ...run, status: "pending" }).call("/threads/r1/active-run")).toMatchSnapshot();
  });
  it("reads failures", async () => {
    const failed = { ...run, status: "error" as const, error: "secret-token", errorCode: "internal_error" as const };
    const bare = { ...run, status: "error" as const };
    expect(await fixture(failed).call("/threads/r1/runs/r1/failure")).toMatchSnapshot();
    expect(JSON.stringify((await fixture(failed).call("/threads/r1/runs/r1/failure")).body)).not.toContain("secret-token");
    expect(await fixture(bare).call("/threads/r1/runs/r1/failure")).toMatchSnapshot();
    expect(await fixture().call("/threads/r1/runs/r1/failure")).toMatchSnapshot();
  });
  it("pages activity", async () => {
    const f = fixture();
    expect(await f.call("/threads/r1/runs/r1/activity")).toMatchSnapshot();
    expect(await f.call("/threads/r1/runs/r1/activity?limit=1&pagination=cursor")).toMatchSnapshot();
    expect(await f.call("/threads/r1/runs/r1/activity?limit=1&cursor=r1%3Asignal%3A0")).toMatchSnapshot();
    expect(await f.call("/threads/r1/runs/r1/activity?cursor=r1%3Asignal%3A1")).toMatchSnapshot();
    expect(await f.call("/threads/r1/runs/r1/activity?cursor=foreign")).toMatchSnapshot();
    for (const query of ["limit=0", "limit=101", "limit=abc", "pagination=offset", "limit=1&pagination=", "limit=1&limit=500", "pagination=cursor&pagination=offset", "limit=2&limit=x"]) {
      expect(await f.call(`/threads/r1/runs/r1/activity?${query}`), query).toMatchSnapshot(query);
    }
    expect(await fixture({ ...run, signals: [] }).call("/threads/r1/runs/r1/activity")).toMatchSnapshot();
    expect(await f.call("/threads/r1/runs/r1/activity/bounds")).toMatchSnapshot();
    expect(await f.call("/threads/r1/runs/r1/activity/bounds?limit=zzz")).toMatchSnapshot();
    expect(await fixture({ ...run, signals: [] }).call("/threads/r1/runs/r1/activity/bounds")).toMatchSnapshot();
  });
  it("rejects foreign runs before looking them up", async () => {
    for (const suffix of ["failure", "activity", "activity/bounds"]) {
      const f = fixture();
      expect(await f.call(`/threads/r1/runs/r2/${suffix}`), suffix).toMatchSnapshot(suffix);
      expect(f.sent).toEqual([]);
    }
  });
  it("encodes the thread id when reading", async () => {
    const f = fixture();
    await f.call("/threads/a%20b/run-state");
    expect(f.sent).toEqual([{ method: "GET", path: "/api/runs/a%20b", body: undefined }]);
  });
  it("rejects malformed thread encoding", async () => {
    for (const path of ["/threads/%E0/runs", "/threads/%E0/run-state", "/threads/r1/runs/%E0/failure", "/threads/%E0/stop", "/threads/%E0/retry"]) {
      const post = path.endsWith("stop") || path.endsWith("retry");
      expect(await fixture().call(path, post ? "POST" : "GET", post ? "{}" : undefined), path).toMatchSnapshot(path);
    }
  });
  it("passes through run lookup failures", async () => {
    const missing = (method: string) => method === "GET" ? Response.json({ error: "Run not found." }, { status: 404 }) : undefined;
    const broken = () => new Response("boom", { status: 502, headers: { "x-up": "1" } });
    for (const [path, method] of [["/threads/x/run-state", "GET"], ["/threads/x/active-run", "GET"], ["/threads/x/runs", "GET"],
      ["/threads/x/runs/x/failure", "GET"], ["/threads/x/runs/x/activity", "GET"], ["/threads/x/stop", "POST"], ["/threads/x/retry", "POST"]] as const) {
      expect(await fixture(run, missing).call(path, method, method === "POST" ? json({ runId: "x" }) : undefined), path).toMatchSnapshot(path);
      expect(await fixture(run, broken).call(path, method, method === "POST" ? json({ runId: "x" }) : undefined), path).toMatchSnapshot(`${path} 502`);
    }
  });
  it("rejects wrong methods", async () => {
    for (const path of ["/threads/r1/runs", "/threads/r1/run-state", "/threads/r1/active-run", "/threads/r1/runs/r1/failure", "/threads/r1/runs/r1/activity", "/threads/r1/runs/r1/activity/bounds"]) {
      expect(await fixture().call(path, "POST", "{}"), path).toMatchSnapshot(path);
      expect(await fixture().call(path, "DELETE"), path).toMatchSnapshot(`${path} DELETE`);
    }
    for (const path of ["/threads/r1/stop", "/threads/r1/retry"]) {
      expect(await fixture().call(path), path).toMatchSnapshot(path);
      expect(await fixture().call(path, "PUT", "{}"), path).toMatchSnapshot(`${path} PUT`);
    }
  });

  describe("stop", () => {
    it("stops the run", async () => {
      const f = fixture({ ...run, status: "running" });
      expect(await f.call("/threads/r1/stop", "POST", json({ runId: "r1" }))).toMatchSnapshot();
      expect(f.sent).toMatchSnapshot();
    });
    it("rejects bad bodies", async () => {
      const cases: [string, BodyInit | null | undefined][] = [
        ["empty", undefined], ["empty string", ""], ["malformed", "{"], ["null", "null"], ["array", "[]"], ["string", "\"x\""], ["number", "1"],
        ["no run id", "{}"], ["empty run id", json({ runId: "" })], ["numeric run id", json({ runId: 1 })], ["foreign run id", json({ runId: "r2" })],
        ["bad op id", json({ runId: "r1", clientOperationId: "" })], ["blank op id", json({ runId: "r1", clientOperationId: "  " })],
        ["long op id", json({ runId: "r1", clientOperationId: "x".repeat(65) })], ["numeric op id", json({ runId: "r1", clientOperationId: 1 })],
        ["null op id", json({ runId: "r1", clientOperationId: null })],
      ];
      for (const [name, body] of cases) {
        const f = fixture();
        expect(await f.call("/threads/r1/stop", "POST", body), name).toMatchSnapshot(name);
        expect(f.sent.map((entry) => entry.method), name).toMatchSnapshot(`${name} forwarded`);
      }
      expect(await fixture().call("/threads/r1/stop", "POST", json({ runId: "r1" }), { "content-type": "text/plain" })).toMatchSnapshot("text/plain");
      expect(await fixture().call("/threads/r1/stop", "POST", json({ runId: "r1" }), { "content-type": "" })).toMatchSnapshot("no content type");
    });
    it("passes through cancellation failures and maps stopped statuses", async () => {
      const fail = (method: string) => method === "DELETE" ? Response.json({ error: "nope" }, { status: 409 }) : undefined;
      expect(await fixture(run, fail).call("/threads/r1/stop", "POST", json({ runId: "r1" }))).toMatchSnapshot();
      expect(await fixture({ ...run, status: "running" }, (method) => method === "DELETE" ? Response.json({ run: { ...run, status: "error" } }) : undefined)
        .call("/threads/r1/stop", "POST", json({ runId: "r1" }))).toMatchSnapshot("failed status");
    });
  });

  describe("retry", () => {
    it("queues a retry", async () => {
      const f = fixture();
      expect(await f.call("/threads/r1/retry", "POST", json({}))).toMatchSnapshot();
      expect(f.sent).toMatchSnapshot();
      const keyed = fixture();
      expect(await keyed.call("/threads/r1/retry", "POST", json({ clientOperationId: "once" }))).toMatchSnapshot("keyed");
      expect(keyed.sent).toMatchSnapshot("keyed forwarded");
      const header = fixture();
      expect(await header.call("/threads/r1/retry", "POST", json({ clientOperationId: "body" }), { "Idempotency-Key": "hdr" })).toMatchSnapshot("header");
      expect(header.sent).toMatchSnapshot("header forwarded");
    });
    it("carries run settings onto the retry", async () => {
      const route = { purpose: "coding", connectionId: "c1", modelId: "openai/gpt-5", harness: "codex", policyVersion: 0, reasoningEffort: "high" as const };
      const full = { ...run, route, runSetup: true, attachments: [{ name: "a" }], authAccount: "acct", runtime: "cloud", targetMachineId: "m1",
        testCommand: "pnpm test", expectedDeliverables: ["a.md"], publishPullRequest: true } as unknown as DelegatedRun;
      const f = fixture(full);
      expect(await f.call("/threads/r1/retry", "POST", json({ clientOperationId: "k" }))).toMatchSnapshot();
      expect(f.sent).toMatchSnapshot();
    });
    it("refuses active runs, discarded environments, and bad bodies", async () => {
      expect(await fixture({ ...run, status: "running" }).call("/threads/r1/retry", "POST", json({}))).toMatchSnapshot("active");
      expect(await fixture({ ...run, status: "pending" }).call("/threads/r1/retry", "POST", json({}))).toMatchSnapshot("pending");
      const discarded = fixture({ ...run, envNames: ["DATABASE_URL"], envDigest: "d".repeat(64) } as unknown as DelegatedRun);
      expect(await discarded.call("/threads/r1/retry", "POST", json({}))).toMatchSnapshot("discarded");
      expect(discarded.sent.map((entry) => entry.method)).toEqual(["GET"]);
      const cases: [string, BodyInit | null | undefined, Record<string, string>?][] = [
        ["empty", undefined], ["malformed", "{"], ["array", "[]"], ["null", "null"], ["blank op id", json({ clientOperationId: " " })],
        ["long op id", json({ clientOperationId: "x".repeat(65) })], ["numeric op id", json({ clientOperationId: 1 })],
        ["blank header", json({}), { "Idempotency-Key": " " }], ["long header", json({}), { "Idempotency-Key": "k".repeat(129) }],
        ["ok header length", json({}), { "Idempotency-Key": "k".repeat(128) }],
      ];
      for (const [name, body, headers] of cases) {
        const f = fixture();
        expect(await f.call("/threads/r1/retry", "POST", body, headers), name).toMatchSnapshot(name);
        expect(f.sent.map((entry) => entry.method), name).toMatchSnapshot(`${name} forwarded`);
      }
    });
    it("passes through queue failures", async () => {
      const fail = (method: string) => method === "POST" ? Response.json({ error: "busy" }, { status: 429 }) : undefined;
      expect(await fixture(run, fail).call("/threads/r1/retry", "POST", json({}))).toMatchSnapshot();
    });
  });

  it("still gates unauthenticated and read-only callers first", async () => {
    const deps = { authorize: async () => null };
    const unauth = await handleV1(new Request("https://worker.test/api/v1/threads/r1/stop", { method: "POST", body: "{}" }), env, deps);
    expect(unauth?.status).toBe(401);
    const readOnly = await handleV1(new Request("https://worker.test/api/v1/threads/r1/stop", { method: "POST", body: "{}" }), env,
      { authorize: async () => ({ ...principal, scopes: ["api:read"] }) });
    expect(readOnly?.status).toBe(403);
  });
});
