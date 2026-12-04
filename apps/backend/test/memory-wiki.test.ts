import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { handleMemory } from "../src/memory-routes.js";
import { memoryWikiIndex, memoryWikiSourceRunId, projectMemoryWiki } from "../src/memory-wiki.js";

const t = (value: string) => new Date(value).getTime();

describe("memory wiki projection", () => {
  const sessions = [
    { id: "run/one", agent: "alice@example.test", started_at: t("2026-01-02T10:00:00Z"), summary: "Fixed TypeScript build memory." },
  ];
  const facts = [
    {
      id: "distill_run_one_0",
      fact: "TypeScript build now uses pnpm for frontend verification.",
      source: "run",
      embedding_id: null,
      created_at: t("2026-01-02T10:01:00Z"),
      ttl: null,
      agent: "alice@example.test",
    },
    {
      id: "distill_run_one_1",
      fact: "TypeScript strict mode stays enabled for dashboard changes.",
      source: "run",
      embedding_id: null,
      created_at: t("2026-01-02T10:02:00Z"),
      ttl: null,
      agent: "alice@example.test",
    },
    {
      id: "manual_1",
      fact: "Alice prefers concise status updates.",
      source: "manual",
      embedding_id: null,
      created_at: t("2026-01-03T09:00:00Z"),
      ttl: null,
      agent: "alice@example.test",
    },
  ];

  it("groups claims into subject pages with run ids and timestamps", () => {
    const projection = projectMemoryWiki(facts, sessions, t("2026-01-04T00:00:00Z"));
    const typescript = projection.subjects.find((subject) => subject.id === "typescript");
    expect(typescript).toBeDefined();
    expect(typescript?.claimCount).toBe(2);
    expect(typescript?.runIds).toEqual(["run/one"]);
    expect(typescript?.claims.every((claim) => claim.sourceRunId === "run/one")).toBe(true);
    expect(typescript?.claims.every((claim) => claim.sourceSessionId === "run/one")).toBe(true);
    expect(typescript?.claims.every((claim) => claim.createdAt > 0)).toBe(true);
    expect(typescript?.claims.map((claim) => claim.id)).toEqual(["distill_run_one_1", "distill_run_one_0"]);
  });

  it("does not treat a non-run fact id as run provenance", () => {
    const projection = projectMemoryWiki([{ ...facts[2]!, id: "distill_run_one_9" }], sessions);
    const general = projection.subjects.find((subject) => subject.id === "alice");
    expect(general?.claims[0]?.sourceRunId).toBeNull();
    expect(general?.claims[0]?.sourceSessionId).toBeNull();
  });

  it("recovers slash-containing run ids through exact session prefixes", () => {
    expect(memoryWikiSourceRunId("distill_run_one_0", ["run/one"])).toBe("run/one");
    expect(memoryWikiSourceRunId("distill_missing_0", ["run/one"])).toBe("missing");
    expect(memoryWikiSourceRunId("manual_1", ["run/one"])).toBeNull();
  });

  it("builds daily logs from run history and unmatched memory rows", () => {
    const projection = projectMemoryWiki(facts, sessions);
    const runDay = projection.days.find((day) => day.date === "2026-01-02");
    const manualDay = projection.days.find((day) => day.date === "2026-01-03");
    expect(runDay?.entries).toHaveLength(1);
    expect(runDay?.entries[0]).toMatchObject({ kind: "run", sourceRunId: "run/one" });
    expect(runDay?.entries[0]?.claimIds).toEqual(["distill_run_one_1", "distill_run_one_0"]);
    expect(manualDay?.entries[0]).toMatchObject({ kind: "claim", sourceRunId: null, claimIds: ["manual_1"] });
  });

  it("summarizes the index and renders an audit diff for the generated memory file", () => {
    const projection = projectMemoryWiki(facts, sessions, t("2026-01-04T00:00:00Z"));
    const index = memoryWikiIndex(projection);
    expect(index.totals).toEqual({ claims: 3, subjects: 2, runs: 1, days: 2 });
    expect(index.subjects[0]).not.toHaveProperty("claims");
    expect(index.days[0]).not.toHaveProperty("entries");
    expect(index.audit.filePath).toBe("MEMORY.md");
    expect(index.audit.diff).toContain("--- /dev/null");
    expect(index.audit.diff).toContain("+++ b/MEMORY.md");
    expect(index.audit.diff).toContain("+## TypeScript");
    expect(index.audit.diff).toContain("run run/one");
    expect(index.audit.limitations.join(" ")).toContain("stores no snapshots");
  });
});

describe("memory wiki API routing", () => {
  function fixture() {
    const forwarded: Array<{ name: string; url: string; method: string; body: string }> = [];
    const facts = [
      {
        id: "distill_run-a_0",
        fact: "TypeScript uses pnpm for verification.",
        source: "run",
        embedding_id: null,
        created_at: t("2026-01-02T10:01:00Z"),
        ttl: null,
        agent: "alice@example.test",
      },
      {
        id: "distill_run-b_0",
        fact: "Bob secret memory must never leak.",
        source: "run",
        embedding_id: null,
        created_at: t("2026-01-02T10:01:00Z"),
        ttl: null,
        agent: "bob@example.test",
      },
      {
        id: "orphan",
        fact: "Ownerless rows cannot prove scope.",
        source: "manual",
        embedding_id: null,
        created_at: t("2026-01-02T10:01:00Z"),
        ttl: null,
      },
    ];
    const sessions = [
      { id: "run-a", agent: "alice@example.test", started_at: t("2026-01-02T10:00:00Z"), summary: "Alice run summary." },
      { id: "run-b", agent: "bob@example.test", started_at: t("2026-01-02T10:00:00Z"), summary: "Bob run summary." },
    ];
    const namespace = {
      idFromName(name: string) { return name; },
      get(name: string) {
        return {
          fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(input, init);
            forwarded.push({ name, url: request.url, method: request.method, body: request.method === "GET" ? "" : await request.text() });
            if (request.url.includes("/facts?")) return Response.json({ facts });
            if (request.url.includes("/sessions?")) return Response.json({ sessions });
            return Response.json({ error: "unexpected" }, { status: 500 });
          },
        };
      },
    };
    const env = { Memory: namespace, REQUIRE_ACCESS: "1" } as unknown as Env;
    const headers = { "CF-Access-Authenticated-User-Email": "alice@example.test" };
    return { env, forwarded, headers };
  }

  it("serves an owner-scoped wiki index while ignoring caller-supplied scope selectors", async () => {
    const { env, forwarded, headers } = fixture();
    const response = await handleMemory(new Request("https://app.test/api/memory/wiki?agent=bob@example.test&scope=team", { headers }), env);
    expect(response?.status).toBe(200);
    const body = await response?.json() as { subjects: Array<{ claimCount: number }>; totals: { claims: number }; audit: { diff: string } };
    expect(body.totals.claims).toBe(1);
    expect(body.subjects).toHaveLength(1);
    expect(body.audit.diff).toContain("TypeScript uses pnpm");
    expect(JSON.stringify(body)).not.toContain("Bob secret");
    expect(forwarded.map((call) => call.name)).toEqual(["global", "global"]);
    expect(forwarded[0]?.url).toContain("agent=alice%40example.test");
    expect(forwarded[0]?.url).not.toContain("bob%40example.test");
    expect(forwarded[1]?.url).toContain("agent=alice%40example.test");
  });

  it("serves subject detail with every visible claim's source run id and timestamp", async () => {
    const { env, headers } = fixture();
    const response = await handleMemory(new Request("https://app.test/api/memory/wiki/subjects/typescript", { headers }), env);
    expect(response?.status).toBe(200);
    const body = await response?.json() as { subject: { claims: Array<{ sourceRunId: string | null; createdAt: number; text: string }> } };
    expect(body.subject.claims).toHaveLength(1);
    expect(body.subject.claims[0]?.sourceRunId).toBe("run-a");
    expect(body.subject.claims[0]?.createdAt).toBe(t("2026-01-02T10:01:00Z"));
    expect(JSON.stringify(body)).not.toContain("Bob secret");
  });

  it("serves daily detail derived from run history", async () => {
    const { env, headers } = fixture();
    const response = await handleMemory(new Request("https://app.test/api/memory/wiki/daily/2026-01-02", { headers }), env);
    expect(response?.status).toBe(200);
    const body = await response?.json() as { day: { entries: Array<{ kind: string; sourceRunId: string; claimIds: string[] }>; claims: unknown[] } };
    expect(body.day.entries[0]).toMatchObject({ kind: "run", sourceRunId: "run-a", claimIds: ["distill_run-a_0"] });
    expect(body.day.claims).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("Bob secret");
  });

  it("returns 404 for unknown wiki pages", async () => {
    const { env, headers } = fixture();
    const subject = await handleMemory(new Request("https://app.test/api/memory/wiki/subjects/unknown", { headers }), env);
    const day = await handleMemory(new Request("https://app.test/api/memory/wiki/daily/2026-01-09", { headers }), env);
    expect(subject?.status).toBe(404);
    expect(day?.status).toBe(404);
  });

  it.each(["POST", "PATCH", "DELETE"])("rejects %s as a wiki write path before touching memory", async (method) => {
    const { env, forwarded } = fixture();
    const response = await handleMemory(new Request("https://app.test/api/memory/wiki", {
      method,
      headers: {
        "CF-Access-Authenticated-User-Email": "alice@example.test",
        Origin: "https://app.test",
        "Content-Type": "application/json",
      },
      body: "{}",
    }), env);
    expect(response?.status).toBe(405);
    expect(forwarded).toEqual([]);
  });

  it("requires authentication and never treats global as a readable wiki partition", async () => {
    const { env, forwarded } = fixture();
    const unauthenticated = await handleMemory(new Request("https://app.test/api/memory/wiki"), env);
    expect(unauthenticated?.status).toBe(401);
    const global = await handleMemory(new Request("https://app.test/api/memory/wiki", {
      headers: { "CF-Access-Authenticated-User-Email": " global " },
    }), env);
    expect(global?.status).toBe(404);
    expect(forwarded).toEqual([]);
  });
});
