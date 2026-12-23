import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { automationsNameFor, localDispatchNameFor, orchestratorNameFor, orchestratorStub } from "../src/platform/do-resolver.js";

/** Records each call to one object, the way the SDK sees it: a start call and requests. */
function namespace(answer: (call: number) => Response | Error) {
  const calls: string[] = [];
  let requests = 0;
  const stub = {
    __unsafe_ensureInitialized: async () => { calls.push("start"); },
    fetch: async (input: string | Request, init?: RequestInit) => {
      calls.push(new Request(input, init).method);
      const result = answer(++requests);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { calls, binding: { idFromName: (name: string) => name, get: () => stub } as unknown as Env["WorkOrchestrator"] };
}

describe("requests to one named orchestrator", () => {
  const url = "https://internal/api/runs";
  it("reads in one trip and starts the object first for a write", async () => {
    const { calls, binding } = namespace(() => Response.json({ ok: true }));
    expect((await orchestratorStub(binding, "a").fetch(url)).status).toBe(200);
    expect(calls).toEqual(["GET"]);
    await orchestratorStub(binding, "a").fetch(url, { method: "POST" });
    expect(calls).toEqual(["GET", "start", "POST"]);
  });

  it.each([["an interrupted read", new Error("reset")], ["a read that answers 500", new Response(null, { status: 500 })]])("starts the object and repeats %s", async (_name, first) => {
    const { calls, binding } = namespace((call) => call === 1 ? first : Response.json({ ok: true }));
    expect((await orchestratorStub(binding, "a").fetch(url)).status).toBe(200);
    expect(calls).toEqual(["GET", "start", "GET"]);
  });

  it("does not repeat a failed write or a read of an overloaded object", async () => {
    const { calls, binding } = namespace(() => Object.assign(new Error("busy"), { overloaded: true }));
    await expect(orchestratorStub(binding, "a").fetch(url)).rejects.toThrow("busy");
    await expect(orchestratorStub(binding, "a").fetch(url, { method: "POST" })).rejects.toThrow("busy");
    expect(calls).toEqual(["GET", "start", "POST"]);
  });
});

describe("Durable Object names", () => {
  it("preserves legacy names unless scoped addressing is enabled", () => {
    const env = { SHIBA_SCOPED_DO: "0" };
    expect(orchestratorNameFor(env, { workspaceId: "ws-a", threadKey: "thread-a" })).toBe("default");
    expect(automationsNameFor(env, { workspaceId: "ws-a" })).toBe("default");
    expect(localDispatchNameFor(env, { ownerId: "owner-a" })).toBe("local-dispatch");
  });

  it("uses workspace, thread, and device scopes when enabled", () => {
    const env = { SHIBA_SCOPED_DO: "1" };
    expect(orchestratorNameFor(env, { workspaceId: "ws-a" })).toBe("ws:ws-a");
    expect(orchestratorNameFor(env, { workspaceId: "ws-a", threadKey: "slack:t:c:1" })).toBe("ws:ws-a:thread:slack%3At%3Ac%3A1");
    expect(automationsNameFor(env, { workspaceId: "ws-a" })).toBe("ws:ws-a");
    expect(localDispatchNameFor(env, { ownerId: "device-a" })).toBe("dev:device-a");
  });

  it("cannot confuse a workspace component with a thread boundary", () => {
    const env = { SHIBA_SCOPED_DO: "1" };
    expect(orchestratorNameFor(env, { workspaceId: "a:thread:b" }))
      .not.toBe(orchestratorNameFor(env, { workspaceId: "a", threadKey: "b" }));
    expect(orchestratorNameFor(env, {})).toBe("ws:self-hosted");
  });

  it("keeps direct default name addressing inside the resolver", () => {
    const sourceRoot = new URL("../src/", import.meta.url);
    const collect = (directory: URL): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const child = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, directory);
      return entry.isDirectory() ? collect(child) : [child.pathname];
    });
    const files = collect(sourceRoot);
    const matches = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return /idFromName\(\s*["']default["']\s*\)/.test(text) && !file.endsWith("/platform/do-resolver.ts") ? [file] : [];
    });
    expect(matches).toEqual([]);
  });
});
