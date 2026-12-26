import { readFileSync } from "node:fs";
import { describe, expect, it, vi, afterEach } from "vitest";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import type { Env } from "../src/env.js";
import { dispatchQueueBatch } from "../src/platform/queues.js";
import { createWebhookSubscription, getDelivery, insertDelivery } from "../src/webhooks/store.js";
import { executeWebhookDelivery, WEBHOOK_MAX_ATTEMPTS } from "../src/webhooks/deliver.js";
import { heldTimeLimit, stalledAnswer } from "./fixtures/stalled-service.js";

describe("webhook retry and DLQ", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("dead-letters after max attempts on repeated 500 responses", async () => {
    const db = customAgentD1();
    db.sqlite.exec(readFileSync(new URL("../migrations/0054_webhooks.sql", import.meta.url), "utf8"));
    const env = {
      AGENT_AUDIT: db.database,
      MODEL_CREDENTIAL_KEY: "a".repeat(64),
    } as unknown as Env;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("fail", { status: 500 })));
    const sub = await createWebhookSubscription(env, {
      url: "https://public.example.com/hook",
      events: ["run.completed"],
    });
    const row = await insertDelivery(env, {
      subscriptionId: sub.subscription.id,
      event: "run.completed",
      payload: { sample: true },
    });
    for (let i = 0; i < WEBHOOK_MAX_ATTEMPTS + 2; i++) {
      const current = await getDelivery(env, row.id);
      if (!current || current.status === "dead_letter") break;
      await executeWebhookDelivery(env, {
        deliveryId: row.id,
        subscriptionId: sub.subscription.id,
        attempt: current.attempt,
      });
    }
    const terminal = await getDelivery(env, row.id);
    expect(terminal?.status).toBe("dead_letter");
  });

  it.each([
    { part: "headers", status: 200, outcome: "queued", row: { status: "pending", attempt: 3, response_body: expect.stringContaining("timeout") } },
    { part: "body", status: 500, outcome: "queued", row: { status: "pending", attempt: 3, response_code: 500 } },
    { part: "body", status: 200, outcome: "ok", row: { status: "delivered", response_code: 200 } },
  ] as const)("ends as $outcome when the $part of a $status answer does not arrive in time", async ({ part, status, outcome, row: expected }) => {
    const db = customAgentD1();
    db.sqlite.exec(readFileSync(new URL("../migrations/0054_webhooks.sql", import.meta.url), "utf8"));
    const queued = vi.fn(async (_message: unknown, _options?: unknown) => undefined);
    const env = { AGENT_AUDIT: db.database, MODEL_CREDENTIAL_KEY: "a".repeat(64), WEBHOOK_QUEUE: { send: queued } } as unknown as Env;
    const limit = heldTimeLimit();
    const send = vi.fn((_url: string, init?: RequestInit) => {
      queueMicrotask(limit.end);
      return stalledAnswer(init, part, status);
    });
    vi.stubGlobal("fetch", send);
    try {
      const { subscription } = await createWebhookSubscription(env, { url: "https://public.example.com/hook", events: ["run.completed"] });
      const row = await insertDelivery(env, { subscriptionId: subscription.id, event: "run.completed", payload: { sample: true } });
      expect(await executeWebhookDelivery(env, { deliveryId: row.id, subscriptionId: subscription.id, attempt: 2 })).toBe(outcome);
      expect(await getDelivery(env, row.id)).toMatchObject(expected);
      if (outcome === "ok") expect(queued).not.toHaveBeenCalled();
      else expect(queued).toHaveBeenCalledWith(expect.objectContaining({ body: { deliveryId: row.id, subscriptionId: subscription.id, attempt: 3 } }), { delaySeconds: 40 });
      // The receiver may have done the work already, so a repeat carries the same id.
      expect(new Headers(send.mock.calls[0]?.[1]?.headers).get("x-shiba-delivery-id")).toBe(row.id);
      expect(limit.timeout).toHaveBeenCalledWith(10_000);
    } finally {
      limit.timeout.mockRestore();
    }
  });

  it.each([
    { name: "queues one next try and ends the old message", queueWorks: true },
    { name: "keeps the old message when the next try cannot be queued", queueWorks: false },
  ])("$name", async ({ queueWorks }) => {
    const db = customAgentD1();
    db.sqlite.exec(readFileSync(new URL("../migrations/0054_webhooks.sql", import.meta.url), "utf8"));
    const send = vi.fn(async () => { if (!queueWorks) throw new Error("queue unavailable"); });
    const env = { AGENT_AUDIT: db.database, MODEL_CREDENTIAL_KEY: "a".repeat(64), WEBHOOK_QUEUE: { send } } as unknown as Env;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("fail", { status: 500 })));
    const { subscription } = await createWebhookSubscription(env, { url: "https://public.example.com/hook", events: ["run.completed"] });
    const row = await insertDelivery(env, { subscriptionId: subscription.id, event: "run.completed", payload: { sample: true } });
    const message = { body: { deliveryId: row.id, subscriptionId: subscription.id, attempt: 0 }, ack: vi.fn(), retry: vi.fn() };
    await dispatchQueueBatch({ queue: "shiba-webhooks", messages: [message] } as unknown as MessageBatch<unknown>, env, {} as ExecutionContext);
    expect(send).toHaveBeenCalledTimes(1);
    expect(message.ack).toHaveBeenCalledTimes(queueWorks ? 1 : 0);
    expect(message.retry).toHaveBeenCalledTimes(queueWorks ? 0 : 1);
  });

  it("does not send to a private address that was saved before the rule refused it", async () => {
    const db = customAgentD1();
    db.sqlite.exec(readFileSync(new URL("../migrations/0054_webhooks.sql", import.meta.url), "utf8"));
    const env = { AGENT_AUDIT: db.database, MODEL_CREDENTIAL_KEY: "a".repeat(64) } as unknown as Env;
    const send = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", send);
    const { subscription } = await createWebhookSubscription(env, { url: "https://public.example.com/hook", events: ["run.completed"] });
    db.sqlite.prepare("UPDATE webhook_subscriptions SET url = ? WHERE id = ?").run("https://[::1]/hook", subscription.id);
    const row = await insertDelivery(env, { subscriptionId: subscription.id, event: "run.completed", payload: { sample: true } });
    await executeWebhookDelivery(env, { deliveryId: row.id, subscriptionId: subscription.id, attempt: 0 });
    expect(send).not.toHaveBeenCalled();
    expect((await getDelivery(env, row.id))?.response_body).toContain("private addresses are not allowed");
  });

  it("does not follow a redirect", async () => {
    const db = customAgentD1();
    db.sqlite.exec(readFileSync(new URL("../migrations/0054_webhooks.sql", import.meta.url), "utf8"));
    const env = { AGENT_AUDIT: db.database, MODEL_CREDENTIAL_KEY: "a".repeat(64) } as unknown as Env;
    const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 307, headers: { location: "https://other.example.com/" } }));
    vi.stubGlobal("fetch", send);
    const { subscription } = await createWebhookSubscription(env, { url: "https://public.example.com/hook", events: ["run.completed"] });
    const row = await insertDelivery(env, { subscriptionId: subscription.id, event: "run.completed", payload: { sample: true } });
    expect(await executeWebhookDelivery(env, { deliveryId: row.id, subscriptionId: subscription.id, attempt: 0 })).toBe("retry");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[1]).toMatchObject({ redirect: "manual", signal: expect.any(AbortSignal) });
    expect((await getDelivery(env, row.id))?.response_body).toContain("redirect_rejected");
  });
});
