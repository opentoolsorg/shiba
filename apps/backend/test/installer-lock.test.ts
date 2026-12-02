import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import worker, {
  Automations,
  BrowserSession,
  ChatGptAuth,
  CodingOrchestrator,
  ConversationRoom,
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
vi.mock("../src/agents/orchestrator.js", () => ({ CodingOrchestrator: class {} }));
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

it("re-exports the production migration classes required by the locked upload", () => {
  const durableObjects = {
    Automations,
    BrowserSession,
    ChatGptAuth,
    CodingOrchestrator,
    ConversationRoom,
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
  const introduced = [...wrangler.matchAll(/"new_sqlite_classes"\s*:\s*\[([^\]]+)\]/g)]
    .flatMap(([, list]) => [...(list ?? "").matchAll(/"([^"]+)"/g)].map(([, name]) => name));
  const deleted = [...wrangler.matchAll(/"deleted_classes"\s*:\s*\[([^\]]+)\]/g)]
    .flatMap(([, list]) => [...(list ?? "").matchAll(/"([^"]+)"/g)].map(([, name]) => name));
  expect(Object.keys(durableObjects).sort()).toEqual(introduced.filter((name) => !deleted.includes(name)).sort());
  for (const exportedClass of [...Object.values(durableObjects), SlackImportWorkflow, SlackMediaWorkflow, AutomationRunWorkflow, MeetingSummaryWorkflow]) {
    expect(typeof exportedClass).toBe("function");
  }
});

it("keeps scheduled and email triggers inert while queue delivery is preserved during the short locked install window", async () => {
  await expect(worker.queue()).rejects.toThrow(/preserved for retry/);
  await expect(worker.scheduled()).resolves.toBeUndefined();
  await expect(worker.email()).resolves.toBeUndefined();
});
