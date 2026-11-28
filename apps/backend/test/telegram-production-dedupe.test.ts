/**
 * Production ingress proof for Telegram durable dedupe. The handler unit
 * tests inject `deps.dedupe`; this test goes through the real Worker route
 * table so removing the production wiring in routes/handlers.ts fails closed
 * here instead of only in production.
 */
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { TELEGRAM_SECRET_HEADER, TELEGRAM_WEBHOOK_PATH } from "../src/telegram.js";
import worker from "../src/index.js";

vi.mock("@cloudflare/sandbox", () => ({
  Sandbox: class {},
  ContainerProxy: class {},
  proxyToSandbox: vi.fn().mockResolvedValue(null),
  getSandbox: vi.fn(),
}));
vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(),
  routeAgentRequest: vi.fn().mockResolvedValue(null),
}));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/agents/orchestrator.js", () => ({ CodingOrchestrator: class {} }));

const PRIVATE_BACKEND_DETAIL = "private-dedupe-backend-detail";

function brokenDedupeEnv(keys: string[]): Env {
  return {
    TELEGRAM_BOT_TOKEN: "123456:telegram-bot-token-for-tests",
    TELEGRAM_WEBHOOK_SECRET: "telegram-webhook-secret-for-tests",
    Automations: {
      idFromName: () => "automations",
      get: () => ({
        fetch: async (request: Request) => {
          const body = await request.json() as { key?: string };
          if (typeof body.key === "string") keys.push(body.key);
          return Response.json({ error: PRIVATE_BACKEND_DETAIL }, { status: 500 });
        },
      }),
    },
  } as unknown as Env;
}

describe("Telegram production dedupe wiring", () => {
  it("returns a retryable 503 without leaking backend detail when the Automations dedupe backend fails", async () => {
    const keys: string[] = [];
    const update = {
      update_id: 9101,
      message: {
        message_id: 5,
        chat: { id: -100123, type: "group" },
        from: { id: 42, username: "alice" },
        text: "/shiba https://github.com/owner/repo fix the login bug",
      },
    };
    const response = await worker.fetch(
      new Request(`https://worker.test${TELEGRAM_WEBHOOK_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", [TELEGRAM_SECRET_HEADER]: "telegram-webhook-secret-for-tests" },
        body: JSON.stringify(update),
      }),
      brokenDedupeEnv(keys),
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );

    expect(response.status).toBe(503);
    expect(keys).toEqual(["telegram-update:9101"]);
    const body = await response.text();
    expect(body).toContain("Telegram update dedupe is unavailable");
    expect(body).not.toContain(PRIVATE_BACKEND_DETAIL);
  });
});
