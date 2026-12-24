import { describe, expect, it, vi } from "vitest";
import { dispatchQueueBatch, registerQueueHandler } from "../src/platform/queues.js";
import type { Env } from "../src/env.js";

describe("queue dispatch", () => {
  it("acks messages when no handlers are registered", async () => {
    const ack = vi.fn();
    const batch = {
      queue: "shiba-ingest-dogfood",
      messages: [{ ack, retry: vi.fn(), body: {} }],
    } as unknown as MessageBatch<unknown>;
    await dispatchQueueBatch(batch, {} as Env, {} as ExecutionContext);
    expect(ack).toHaveBeenCalledTimes(1);
  });

  it("invokes a registered handler", async () => {
    const handler = vi.fn(async () => {});
    registerQueueHandler("shiba-email-dogfood", handler);
    const ack = vi.fn();
    const batch = {
      queue: "shiba-email-dogfood",
      messages: [{ ack, retry: vi.fn(), body: { hello: true } }],
    } as unknown as MessageBatch<unknown>;
    await dispatchQueueBatch(batch, {} as Env, {} as ExecutionContext);
    expect(handler).toHaveBeenCalled();
    expect(ack).toHaveBeenCalled();
  });

  it("dispatches configured queues on a custom Alchemy stage without consuming unrelated dead letters", async () => {
    const handler = vi.fn(async () => {});
    registerQueueHandler("shiba-ingest", handler);
    for (const queue of ["shiba-ingest-staging", "shiba-ingest-pr-12"]) {
      const ack = vi.fn();
      await dispatchQueueBatch({ queue, messages: [{ ack, retry: vi.fn(), body: {} }] } as unknown as MessageBatch<unknown>, {} as Env, {} as ExecutionContext);
      expect(ack).toHaveBeenCalledTimes(1);
    }
    expect(handler).toHaveBeenCalledTimes(2);
    await dispatchQueueBatch({ queue: "shiba-ingest-dlq-staging", messages: [{ ack: vi.fn(), retry: vi.fn(), body: {} }] } as unknown as MessageBatch<unknown>, {} as Env, {} as ExecutionContext);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("runs the base queue's handler for a preview stage's queue", async () => {
    const handler = vi.fn(async () => {});
    registerQueueHandler("shiba-base", handler);
    const batch = {
      queue: "shiba-base-pr-12",
      messages: [{ ack: vi.fn(), retry: vi.fn(), body: {} }],
    } as unknown as MessageBatch<unknown>;
    await dispatchQueueBatch(batch, {} as Env, {} as ExecutionContext);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});