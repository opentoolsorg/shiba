import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import type { V1Context } from "../src/v1/context.js";
import { handleStreamTicketsV1, principalForStreamTicket } from "../src/v1/stream-tickets.js";

function kv() {
  const data = new Map<string, string>();
  return {
    get: async (key: string) => data.get(key) ?? null,
    put: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("short-lived stream tickets", () => {
  it("mints a URL capability that authenticates only the exact thread stream", async () => {
    const store = kv();
    const env = { AGENT_TOKENS: store } as unknown as Env;
    const request = new Request("https://worker.test/api/v1/threads/thread%201/stream-tickets", {
      method: "POST",
    });
    const ctx: V1Context = {
      request,
      url: new URL(request.url),
      env,
      forward: async () => new Response(),
      principal: {
        principal: "owner@example.test",
        orgId: "self-hosted",
        scopes: ["api:read", "api:write"],
      },
    };
    const minted = await handleStreamTicketsV1(ctx);
    expect(minted?.status).toBe(200);
    const body = (await minted?.json()) as { streamUrl: string };
    const principal = await principalForStreamTicket(new Request(body.streamUrl), env);
    expect(principal?.principal).toBe("owner@example.test");
    const wrong = new URL(body.streamUrl);
    wrong.pathname = "/api/v1/threads/other/stream";
    expect(await principalForStreamTicket(new Request(wrong), env)).toBeNull();
  });
});

describe("stream ticket authority binding", () => {
  it("does not mint for an unresolved thread and carries device identity into SSE rechecks", async () => {
    const store = kv();
    const env = { AGENT_TOKENS: store } as unknown as Env;
    const missingCtx: V1Context = {
      request: new Request("https://worker.test/api/v1/threads/missing/stream-tickets", {
        method: "POST",
      }),
      url: new URL("https://worker.test/api/v1/threads/missing/stream-tickets"),
      env,
      forward: async () => Response.json({ error: "missing" }, { status: 404 }),
      principal: {
        principal: "owner@example.test",
        orgId: "self-hosted",
        scopes: ["api:read", "api:write"],
      },
    };
    expect((await handleStreamTicketsV1(missingCtx))?.status).toBe(404);

    const request = new Request("https://worker.test/api/v1/threads/thread-1/stream-tickets", {
      method: "POST",
    });
    const ctx: V1Context = {
      request,
      url: new URL(request.url),
      env,
      forward: async () => Response.json({ run: {} }),
      principal: {
        principal: "owner@example.test",
        orgId: "self-hosted",
        scopes: ["api:read", "api:write"],
        device: { deviceId: "dev_1" },
      },
    };
    const minted = await handleStreamTicketsV1(ctx);
    const body = (await minted?.json()) as { streamUrl: string };
    expect((await principalForStreamTicket(new Request(body.streamUrl), env))?.device).toEqual({
      deviceId: "dev_1",
    });
  });
});

describe("stream ticket least privilege and ambiguity", () => {
  it("redeems with read-only scope and rejects duplicate tickets", async () => {
    const store = kv();
    const env = { AGENT_TOKENS: store } as unknown as Env;
    const request = new Request("https://worker.test/api/v1/threads/thread-1/stream-tickets", {
      method: "POST",
    });
    const ctx: V1Context = {
      request,
      url: new URL(request.url),
      env,
      forward: async () => Response.json({ run: {} }),
      principal: {
        principal: "owner@example.test",
        orgId: "self-hosted",
        scopes: ["api:read", "api:write"],
      },
    };
    const minted = await handleStreamTicketsV1(ctx);
    const body = (await minted?.json()) as { streamUrl: string; ticket: string };
    const principal = await principalForStreamTicket(new Request(body.streamUrl), env);
    expect(principal?.scopes).toEqual(["api:read"]);
    expect(principal?.scopes).not.toContain("api:keys:admin");
    const duplicated = new URL(body.streamUrl);
    duplicated.searchParams.append("ticket", body.ticket);
    expect(await principalForStreamTicket(new Request(duplicated), env)).toBeNull();
  });
});
