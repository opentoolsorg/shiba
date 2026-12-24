import { APP_NAV_DESTINATIONS, pathForView } from "../../frontend/src/app-navigation.js";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import worker from "../src/index.js";
import { getDashboardViews } from "../src/app-host-routing.js";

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
vi.mock("../src/agents/orchestrator.js", () => ({ WorkOrchestrator: class {} }));

// ASSETS echoes the path it was asked for, so a test sees which file the worker served.
const env = {
  ASSETS: { fetch: (request: Request) => Promise.resolve(new Response(new URL(request.url).pathname)) },
} as unknown as Env;

const get = (path: string) => worker.fetch(new Request(`https://app.tryshiba.dev${path}`), env);

describe("app host routing", () => {
  it.each(["/api/whoami", "/api/missing", "/api/auth/get-session"])("times API denials at %s", async path => {
    const response = await get(path);
    expect(response.status).toBe(401);
    expect(response.headers.get("Server-Timing")).toMatch(/total;dur=\d+, auth;dur=\d+, db;dur=\d+;desc="n=0"/);
  });

  it("times an auth endpoint's early response", async () => {
    const response = await worker.fetch(new Request("https://app.tryshiba.dev/api/auth/social-providers"), {
      ...env, BETTER_AUTH_SECRET: "x".repeat(32),
    } as Env);
    expect(response.status).toBe(200);
    expect(response.headers.get("Server-Timing")).toContain("auth;dur=");
  });

  it("times caught API errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...env };
    Object.defineProperty(broken, "ACCESS_AUD", { get() { throw new Error("timing fixture"); } });
    try {
      const response = await worker.fetch(new Request("https://app.tryshiba.dev/api/whoami"), broken);
      expect(response.status).toBe(500);
      expect(response.headers.get("Server-Timing")).toContain("total;dur=");
      expect(response.headers.get("Server-Timing")).toContain("auth;dur=");
    } finally {
      log.mockRestore();
    }
  });

  it("serves the dashboard shell for root view paths, signed out", async () => {
    for (const path of ["/", "/home", "/home/", "/work", "/work/", "/threads/", "/memory/", "/custom-agents/", "/settings/", "/quick-panel/"]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(await res.text(), path).toBe("/app/");
    }
  });

  it.each([[200, "public, max-age=31536000, immutable"], [404, "no-store"]])("serves a build file with status %i as %s", async (status, cacheControl) => {
    // The `_headers` rule for build files covers every status.
    const assets = { fetch: async () => new Response("body", { status, headers: { "cache-control": "public, max-age=31536000, immutable" } }) };
    const response = await worker.fetch(new Request("https://app.tryshiba.dev/assets/build/app-abc123.js"), { ...env, ASSETS: assets } as unknown as Env);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe(cacheControl);
    expect(await response.text()).toBe("body");
  });

  it.each(["/signin", "/signin/", "/login", "/login/"])("serves the static sign-in shell at %s without API authentication", async (path) => {
    const assets = { fetch: vi.fn(async () => new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } })) };
    for (const method of ["GET", "HEAD"]) {
      const response = await worker.fetch(new Request(`https://app.tryshiba.dev${path}`, { method, headers: { accept: "text/html" } }), { ...env, ASSETS: assets } as unknown as Env);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html");
    }
  });

  it.each(["/api/employee-tools", "/api/employee-tools/unknown", "/api/custom-agents", "/api/custom-agents/id/unknown", "/api/spaces/unknown", "/api/skills/library/unknown", "/api/org/model-keys/unknown", "/api/reason-network/unknown"])("requires authentication before resolving org path %s", async (path) => {
    const response = await worker.fetch(new Request(`https://app.tryshiba.dev${path}`), { ...env, ACCESS_REQUIRED: "1", AGENT_AUDIT: {} } as unknown as Env);
    expect(response.status).toBe(401);
  });

  it.each(["/api/employee-tools", "/api/employee-tools/unknown", "/api/custom-agents", "/api/custom-agents/id/unknown", "/api/spaces", "/api/spaces/unknown", "/api/org/model-keys", "/api/org/model-keys/unknown", "/api/reason-network", "/api/reason-network/unknown"])("requires authentication even with missing bindings at %s", async (path) => {
    const response = await worker.fetch(new Request(`https://app.tryshiba.dev${path}`), { ...env, ACCESS_REQUIRED: "1" } as unknown as Env);
    expect(response.status).toBe(401);
  });

  it.each(["/api/github/webhook", "/api/sentry/webhook", "/api/slack/events", "/api/slack/command", "/api/slack/interact"])("keeps unset webhook secrets private at %s", async (path) => {
    const response = await worker.fetch(new Request(`https://app.tryshiba.dev${path}`, { method: "POST", body: "{}" }), env);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Webhook is disabled." });
  });

  it("never decodes encoded path traversal into a dashboard route", async () => {
    const response = await get("/api/employee-tools/..%2fsignin");
    expect(await response.text()).not.toBe("/app/");
  });

  it("rejects guessed internal headers without touching storage", async () => {
    const bindings = { ...env, INTERNAL_SIGNING_KEY: "a".repeat(32) } as Env;
    Object.defineProperty(bindings, "AGENT_AUDIT", { get: () => { throw new Error("unauthorized storage access"); } });
    const response = await worker.fetch(new Request("https://app.tryshiba.dev/internal/founder-automatic-read/permit", { method: "POST", headers: { "content-type": "application/json", "x-internal-secret": "guessed", authorization: "Bearer guessed" }, body: JSON.stringify({ stage: "dispatch", capability: "forged.signature", requestDigest: "a".repeat(64) }) }), bindings);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden." });
  });

  it.each([
    ["/dashboard/", "/home/"],
    ["/chief-of-staff/", "/home/?tab=chief-of-staff"],
    ["/operations/", "/home/?tab=operations"],
    ["/approvals/", "/home/?tab=approvals"],
    ["/tasks/", "/work/?tab=tasks"],
    ["/diff/", "/work/?tab=diff"],
    ["/swarm/", "/work/?tab=swarm"],
    ["/automations/", "/work/?tab=automations"],
    ["/outputs/", "/work/?tab=outputs"],
    ["/collaboration/", "/threads/?tab=collaboration"],
    ["/team/", "/custom-agents/?tab=team"],
    ["/employee-tools/", "/custom-agents/?tab=employee-tools"],
    ["/skills/", "/memory/?tab=skills"],
    ["/files/", "/memory/?tab=files"],
    ["/notes/", "/memory/?tab=notes"],
    ["/projects/", "/memory/?tab=projects"],
    ["/spaces/", "/memory/?tab=spaces"],
    ["/activity/", "/settings/?tab=activity"],
    ["/analytics/", "/settings/?tab=analytics"],
    ["/providers/", "/settings/?tab=providers"],
    ["/agents/", "/settings/?tab=agents"],
    ["/inbox/", "/settings/?tab=inbox"],
    ["/integrations/", "/settings/?tab=integrations"],
    ["/remote/", "/settings/?tab=remote"],
  ])("redirects retired dashboard path %s to its canonical surface", async (path, target) => {
    const res = await get(path);
    expect(res.status).toBe(308);
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe(target);
  });

  it.each([`/custom-agents/cag-${"1".repeat(24)}`, `/custom-agents/cag-${"1".repeat(24)}/`])("opens the employee at %s", async (path) => {
    const res = await get(path);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname + location.search).toBe(`/custom-agents/?employee=cag-${"1".repeat(24)}&workspace=current`);
  });

  it("preserves deep-link query keys when redirecting a retired path", async () => {
    const res = await get("/employee-tools/?employee=agent-1&tab=should-not-win");
    expect(res.status).toBe(308);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/custom-agents/");
    expect(location.searchParams.get("tab")).toBe("employee-tools");
    expect(location.searchParams.get("employee")).toBe("agent-1");
  });

  it("preserves an integrations sub-tab without losing the surface selector", async () => {
    const res = await get("/integrations/?tab=mcp#fragment-is-not-sent");
    expect(res.status).toBe(308);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/settings/");
    expect(location.searchParams.get("tab")).toBe("integrations");
    expect(location.searchParams.get("integration")).toBe("mcp");
  });

  it.each([
    ["/run-registry/", "analytics"],
    ["/orchestrator/", "activity"],
    ["/mailbox/", "inbox"],
  ])("redirects legacy selector path %s", async (path, surface) => {
    const res = await get(path);
    expect(res.status).toBe(308);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/settings/");
    expect(location.searchParams.get("tab")).toBe(surface);
  });

  it("sends marketing paths to tryshiba.dev", async () => {
    const res = await get("/docs/overview/?q=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://tryshiba.dev/docs/overview/?q=1");
  });

  it("keeps deeper /agents/* paths off the shell", async () => {
    const res = await get("/agents/work-orchestrator/x");
    expect(await res.text()).not.toBe("/app/");
  });

  it("has a canonical server path for every primary rail destination", () => {
    expect(APP_NAV_DESTINATIONS.map((item) => item.label)).toEqual([
      "Agents",
      "Chats",
      "All tasks",
      "Library",
      "Apps",
      "Automations",
      "Settings",
      "Files",
    ]);
    // Library, Files, Apps and Automations still live as tabs under an older container URL, so each
    // destination's emitted path must land on a container the shell serves.
    const dashboardViews = getDashboardViews();
    for (const { id } of APP_NAV_DESTINATIONS) {
      const path = pathForView(id);
      const container = path.split("?")[0]?.split("/")[1] ?? "";
      expect(dashboardViews.has(container), `${id} -> ${path}`).toBe(true);
    }
  });
});
