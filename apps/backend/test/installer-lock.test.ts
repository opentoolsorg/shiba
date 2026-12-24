import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import worker, {
  Automations,
  BrainWriter,
  BrowserSession,
  ChatGptAuth,
  WorkOrchestrator,
  ConversationRoom,
  DataTable,
  DiscordGateway,
  EmailDirectory,
  EmployeeRuntime,
  LocalDispatch,
  Mailbox,
  Memory,
  ModelConfig,
  OpenCodeAgent,
  Sandbox,
  SlackImportWorkflow,
  SlackMediaWorkflow,
  MeetingSummaryWorkflow,
  AutomationRunWorkflow,
  Spaces,
  UserProviderOAuth,
  Waitlist,
  WorkspaceEvents,
} from "../src/installer-lock.js";

vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(),
  routeAgentRequest: vi.fn().mockResolvedValue(null),
}));
vi.mock("../src/agents/orchestrator.js", () => ({ WorkOrchestrator: class {} }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));

it("serves only thin liveness while every other route is locked", async () => {
  const health = await worker.fetch(new Request("https://shiba.example.com/internal/health"));
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual({ ok: true });
  expect(health.headers.get("cache-control")).toBe("no-store");
  expect(health.headers.get("x-shiba-bootstrap-lock")).toBe("1");

  const head = await worker.fetch(new Request("https://shiba.example.com/internal/health", { method: "HEAD" }));
  expect(head.status).toBe(200);

  for (const request of [
    new Request("https://shiba.example.com/app/"),
    new Request("https://shiba.example.com/api/health"),
    new Request("https://shiba.example.com/api/waitlist", { method: "POST" }),
    new Request("https://shiba.example.com/internal/health", { method: "POST" }),
  ]) {
    const response = await worker.fetch(request);
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Shiba deployment bootstrap is locked while access control is created.",
    });
  }
});

it("re-exports the production Durable Object classes required by the locked upload", () => {
  const durableObjects = {
    Automations,
    BrainWriter,
    BrowserSession,
    ChatGptAuth,
    WorkOrchestrator,
    ConversationRoom,
    DataTable,
    DiscordGateway,
    EmailDirectory,
    EmployeeRuntime,
    LocalDispatch,
    Mailbox,
    Memory,
    ModelConfig,
    OpenCodeAgent,
    Sandbox,
    Spaces,
    UserProviderOAuth,
    Waitlist,
    WorkspaceEvents,
  };
  const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const require = createRequire(import.meta.url);
  const wranglerRequire = createRequire(require.resolve("wrangler/package.json"));
  const { parse } = wranglerRequire("jsonc-parser");
  const errors: unknown[] = [];
  const parsed = parse(wrangler, errors, { allowTrailingComma: true }) as { exports?: Record<string, { type?: string; state?: string }> };
  if (errors.length) throw new Error("wrangler.jsonc could not be parsed");
  const live = Object.entries(parsed.exports ?? {})
    .filter(([, entry]) => {
      const durable = entry as { type?: string; state?: string };
      return durable.type === "durable-object" && (durable.state ?? "created") === "created";
    })
    .map(([name]) => name);
  expect(Object.keys(durableObjects).sort()).toEqual(live.sort());
  for (const exportedClass of [...Object.values(durableObjects), SlackImportWorkflow, SlackMediaWorkflow, AutomationRunWorkflow, MeetingSummaryWorkflow]) {
    expect(typeof exportedClass).toBe("function");
  }
});

it("keeps scheduled and email triggers inert while queue delivery is preserved during the short locked install window", async () => {
  const retryAll = vi.fn();
  await worker.queue({ queue: "shiba-ingest", messages: [], retryAll, ackAll: vi.fn() } as unknown as MessageBatch);
  // A throw would use up the tries in seconds, and the job would go to the dead letter queue.
  expect(retryAll).toHaveBeenCalledWith({ delaySeconds: 600 });
  await expect(worker.scheduled()).resolves.toBeUndefined();
  await expect(worker.email()).resolves.toBeUndefined();
});
