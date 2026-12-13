import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { handleMemory } from "../src/memory-routes.js";

describe("owner-scoped memory API routing", () => {
  function fixture() {
    const names: string[] = [];
    const forwarded: Array<{ name: string; url: string; method: string; body: string }> = [];
    const namespace = {
      idFromName(name: string) {
        names.push(name);
        return name;
      },
      get(name: string) {
        return {
          fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(input, init);
            forwarded.push({
              name,
              url: request.url,
              method: request.method,
              body: request.method === "GET" ? "" : await request.text(),
            });
            return Response.json({ sources: [] });
          },
        };
      },
    };
    const env = { Memory: namespace, REQUIRE_ACCESS: "1" } as unknown as Env;
    return { env, names, forwarded };
  }

  it.each(["missing", "wrong", "cross-site"])(
    "blocks %s origin intent before owner or legacy write dispatch",
    async (intent) => {
      for (const [method, path] of [
        ["POST", "/sources"],
        ["PATCH", "/sources/memsrc_1"],
        ["DELETE", "/sources/memsrc_1"],
        ["POST", "/projects"],
        ["PATCH", "/projects/memproj_1"],
        ["DELETE", "/projects/memproj_1"],
        ["POST", "/facts"],
        ["PATCH", "/facts/fact-1"],
        ["DELETE", "/facts/fact-1"],
      ]) {
        const { env, names, forwarded } = fixture();
        const headers = new Headers({ "CF-Access-Authenticated-User-Email": "alice@example.test" });
        if (intent !== "missing")
          headers.set("origin", intent === "wrong" ? "https://other.test" : "https://app.test");
        if (intent === "cross-site") headers.set("sec-fetch-site", "cross-site");
        const request = new Request(`https://app.test/api/memory${path}`, {
          method,
          headers,
          ...(method !== "DELETE" ? { body: "{}" } : {}),
        });
        expect((await handleMemory(request, env))?.status).toBe(403);
        expect(names).toEqual([]);
        expect(forwarded).toEqual([]);
        expect(request.bodyUsed).toBe(false);
      }
    },
  );

  it.each(["web", "electron"])(
    "allows explicit same-origin %s writes without trusting a caller owner",
    async (client) => {
      const { env, names, forwarded } = fixture();
      const headers = new Headers({
        "CF-Access-Authenticated-User-Email": "alice@example.test",
        Origin: "https://app.test",
        "User-Agent": client === "electron" ? "Electron/39 Chrome/142" : "Chrome/142",
      });
      if (client === "web") headers.set("sec-fetch-site", "same-origin");
      const response = await handleMemory(
        new Request("https://app.test/api/memory/sources?owner=bob", {
          method: "POST",
          headers,
          body: "{}",
        }),
        env,
      );
      expect(response?.status).toBe(200);
      expect(names).toHaveLength(1);
      expect(forwarded[0]?.url).toBe("https://internal/internal/memory/sources");
    },
  );

  it("preserves read routing and authentication ahead of write-intent checks", async () => {
    const { env, names } = fixture();
    const unauthenticated = await handleMemory(
      new Request("https://app.test/api/memory/sources", { method: "POST", body: "{}" }),
      env,
    );
    expect(unauthenticated?.status).toBe(401);
    expect(names).toEqual([]);
    const read = await handleMemory(
      new Request("https://app.test/api/memory/sources", {
        headers: { "CF-Access-Authenticated-User-Email": "alice@example.test" },
      }),
      env,
    );
    expect(read?.status).toBe(200);
    expect(names).toHaveLength(1);
  });

  it("derives owner partitions from the authenticated identity and ignores owner query parameters", async () => {
    const { env, names, forwarded } = fixture();
    await handleMemory(
      new Request("https://app.test/api/memory/sources?owner=bob", {
        headers: { "CF-Access-Authenticated-User-Email": "alice@example.test" },
      }),
      env,
    );
    await handleMemory(
      new Request("https://app.test/api/memory/sources", {
        headers: { "CF-Access-Authenticated-User-Email": "bob@example.test" },
      }),
      env,
    );
    expect(names[0]).toMatch(/^owner-memory:[a-f0-9]{64}$/);
    expect(names[0]).not.toBe(names[1]);
    expect(forwarded[0]?.url).toBe("https://internal/internal/memory/sources");
    expect(forwarded.map((call) => call.body)).toEqual(["", ""]);
  });

  it("forwards source edits and text to the authenticated owner's private partition", async () => {
    const { env, names, forwarded } = fixture();
    const request = new Request("https://app.test/api/memory/sources/memsrc_1", {
      method: "PATCH",
      headers: {
        "CF-Access-Authenticated-User-Email": "alice@example.test",
        "Content-Type": "application/json",
        Origin: "https://app.test",
      },
      body: JSON.stringify({ content: "my own note", enabled: false }),
    });
    const response = await handleMemory(request, env);
    expect(response?.status).toBe(200);
    expect(names).toHaveLength(1);
    expect(forwarded[0]).toMatchObject({
      url: "https://internal/internal/memory/sources/memsrc_1",
      method: "PATCH",
    });
    expect(JSON.parse(forwarded[0]?.body ?? "")).toEqual({
      content: "my own note",
      enabled: false,
    });
  });

  it("routes project creation only to the authenticated owner's partition", async () => {
    const { env, names, forwarded } = fixture();
    const response = await handleMemory(
      new Request("https://app.test/api/memory/projects?owner=bob", {
        method: "POST",
        headers: {
          "CF-Access-Authenticated-User-Email": "alice@example.test",
          "Content-Type": "application/json",
          Origin: "https://app.test",
        },
        body: JSON.stringify({ name: "Alice project", sourceIds: ["alice-source"] }),
      }),
      env,
    );
    expect(response?.status).toBe(200);
    expect(names[0]).toMatch(/^owner-memory:[a-f0-9]{64}$/);
    expect(forwarded[0]?.url).toBe("https://internal/internal/memory/projects");
    expect(JSON.parse(forwarded[0]?.body ?? "")).toEqual({
      name: "Alice project",
      sourceIds: ["alice-source"],
    });
  });

  it("scopes legacy fact and session compatibility to the authenticated agent identity", async () => {
    const { env, names, forwarded } = fixture();
    const headers = {
      "CF-Access-Authenticated-User-Email": "alice@example.test",
      Origin: "https://app.test",
    };
    await handleMemory(
      new Request("https://app.test/api/memory/facts?agent=bob@example.test&q=secret&limit=4", {
        headers,
      }),
      env,
    );
    await handleMemory(
      new Request("https://app.test/api/memory/sessions?agent=bob@example.test", { headers }),
      env,
    );
    await handleMemory(
      new Request("https://app.test/api/memory/facts/fact-from-bob?agent=bob@example.test", {
        method: "DELETE",
        headers,
      }),
      env,
    );

    expect(forwarded[0]?.url).toBe(
      "https://internal/internal/memory/facts/search?agent=alice%40example.test&limit=4&q=secret",
    );
    expect(forwarded[1]?.url).toBe(
      "https://internal/internal/memory/sessions?agent=alice%40example.test",
    );
    expect(names[2]).toBe("alice@example.test");
    expect(forwarded[2]?.url).toBe("https://internal/internal/memory/facts/fact-from-bob");
    expect(forwarded[2]?.method).toBe("DELETE");
  });

  it("forwards manual fact creation and editing only to the authenticated agent partition", async () => {
    const { env, names, forwarded } = fixture();
    const headers = {
      "CF-Access-Authenticated-User-Email": "alice@example.test",
      "Content-Type": "application/json",
      Origin: "https://app.test",
    };
    const create = await handleMemory(
      new Request("https://app.test/api/memory/facts", {
        method: "POST",
        headers,
        body: JSON.stringify({ fact: "prefer pnpm", source: "manual" }),
      }),
      env,
    );
    const edit = await handleMemory(
      new Request("https://app.test/api/memory/facts/fact_1", {
        method: "PATCH",
        headers,
        body: JSON.stringify({ fact: "prefer pnpm always" }),
      }),
      env,
    );
    expect(create?.status).toBe(200);
    expect(edit?.status).toBe(200);
    expect(names).toEqual(["alice@example.test", "alice@example.test"]);
    expect(forwarded[0]).toMatchObject({
      url: "https://internal/internal/memory/facts",
      method: "POST",
    });
    expect(JSON.parse(forwarded[0]?.body ?? "")).toEqual({ fact: "prefer pnpm", source: "manual" });
    expect(forwarded[1]).toMatchObject({
      url: "https://internal/internal/memory/facts/fact_1",
      method: "PATCH",
    });
    expect(JSON.parse(forwarded[1]?.body ?? "")).toEqual({ fact: "prefer pnpm always" });
  });

  it("fails closed for a non-loopback request without an authenticated owner", async () => {
    const { env, names } = fixture();
    const response = await handleMemory(new Request("https://app.test/api/memory/sources"), env);
    expect(response?.status).toBe(401);
    expect(names).toEqual([]);
  });

  it("never interprets the reserved global registry as a caller-owned partition", async () => {
    const { env, names, forwarded } = fixture();
    const response = await handleMemory(
      new Request("https://app.test/api/memory/facts", {
        headers: { "CF-Access-Authenticated-User-Email": " global " },
      }),
      env,
    );
    expect(response?.status).toBe(404);
    expect(names).toEqual([]);
    expect(forwarded).toEqual([]);
  });
});

describe("owner memory export and wipe", () => {
  function fixture() {
    const facts = new Map<string, Array<Record<string, unknown>>>([
      ["alice@example.test", [
        { id: "f1", fact: "Prefers short status notes.", source: "manual", embedding_id: "f1", created_at: 1_700_000_000_000, ttl: null, agent: "alice@example.test" },
        { id: "f2", fact: "Owns the billing rollout.", source: "run", embedding_id: null, created_at: 1_700_000_100_000, ttl: null, agent: "alice@example.test" },
      ]],
      ["bob@example.test", [{ id: "b1", fact: "Bob private fact.", source: "manual", embedding_id: null, created_at: 1, ttl: null, agent: "bob@example.test" }]],
    ]);
    const sessions = [
      { id: "s1", agent: "alice@example.test", started_at: 1_700_000_000_000, summary: "Alice planned the launch." },
      { id: "s2", agent: "bob@example.test", started_at: 1, summary: "Bob session." },
    ];
    const calls: Array<{ name: string; method: string; url: string }> = [];
    const namespace = {
      idFromName(name: string) { return name; },
      get(name: string) {
        return {
          fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(input, init);
            const url = new URL(request.url);
            calls.push({ name, method: request.method, url: url.pathname + url.search });
            const agent = name === "global" ? url.searchParams.get("agent") ?? "" : name;
            if (url.pathname.endsWith("/facts") && request.method === "GET") return Response.json({ facts: facts.get(agent) ?? [] });
            if (url.pathname.includes("/facts/") && request.method === "DELETE") {
              const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
              facts.set(agent, (facts.get(agent) ?? []).filter((fact) => fact.id !== id));
              return Response.json({ forgotten: true });
            }
            if (url.pathname.endsWith("/sessions") && request.method === "GET") return Response.json({ sessions: sessions.filter((row) => row.agent === agent) });
            if (url.pathname.endsWith("/sessions") && request.method === "DELETE") return Response.json({ deleted: sessions.filter((row) => row.agent === agent).length });
            return Response.json({ error: "unexpected" }, { status: 500 });
          },
        };
      },
    };
    const env = { Memory: namespace, REQUIRE_ACCESS: "1" } as unknown as Env;
    const headers = { "CF-Access-Authenticated-User-Email": "alice@example.test", Origin: "https://app.test", "Content-Type": "application/json" };
    return { env, facts, calls, headers };
  }

  it("exports only the caller's facts and sessions as a JSON or Markdown download", async () => {
    const { env, headers } = fixture();
    const json = await handleMemory(new Request("https://app.test/api/memory/export?format=json&agent=bob@example.test", { headers }), env);
    expect(json?.headers.get("Content-Disposition")).toMatch(/^attachment; filename="shiba-memory-\d{4}-\d{2}-\d{2}\.json"$/);
    const body = await json!.json() as { owner: string; facts: Array<Record<string, unknown>>; sessions: unknown[]; truncated: boolean };
    expect(body).toMatchObject({ owner: "alice@example.test", truncated: false, sessions: [{ id: "s1", summary: "Alice planned the launch." }] });
    expect(body.facts.map((fact) => fact.id)).toEqual(["f1", "f2"]);
    expect(JSON.stringify(body)).not.toMatch(/Bob|embedding_id/);
    const markdown = await handleMemory(new Request("https://app.test/api/memory/export?format=markdown", { headers }), env);
    const text = await markdown!.text();
    expect(text).toContain("# Shiba memory export");
    expect(text).toContain("- Owns the billing rollout.");
    expect(text).not.toContain("Bob");
    expect((await handleMemory(new Request("https://app.test/api/memory/export?format=csv", { headers }), env))?.status).toBe(400);
  });

  it("wipes only after the typed phrase, from the owner's own session, and only the owner's partition", async () => {
    const { env, facts, calls, headers } = fixture();
    const wipe = (body: unknown, extra: Record<string, string> = {}) => handleMemory(new Request("https://app.test/api/memory/wipe", {
      method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body),
    }), env);
    expect((await wipe({ confirm: "yes" }))?.status).toBe(400);
    expect((await wipe({ confirm: "wipe my memory" }, { Authorization: "Bearer key" }))?.status).toBe(403);
    expect(calls).toEqual([]);
    const response = await wipe({ confirm: "wipe my memory" });
    expect(await response!.json()).toEqual({ deletedFacts: 2, deletedSessions: 1, complete: true });
    expect(facts.get("alice@example.test")).toEqual([]);
    expect(facts.get("bob@example.test")).toHaveLength(1);
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.name)).toEqual(["alice@example.test", "alice@example.test", "global"]);
    expect(calls.at(-1)?.url).toBe("/internal/memory/sessions?agent=alice%40example.test");
  });
});
