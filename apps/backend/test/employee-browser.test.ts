import type { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { BrowserSession } from "../src/tools/browser-session-do.js";
import { registerAgentMediaMcpTools, registerEmployeeBrowserTools } from "../src/tools/register-mcp.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const { acquire, connect, who } = vi.hoisted(() => ({ acquire: vi.fn(), connect: vi.fn(), who: { user: "owner@example.test" as string | null } }));
vi.mock("@cloudflare/puppeteer", () => ({ default: { acquire, connect } }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => who.user !== null),
  resolveUserId: vi.fn(async () => who.user),
  resolveRequestIdentity: vi.fn(async () => ({ userId: who.user, authorized: who.user !== null })),
}));
vi.mock("../src/v1-auth.js", async (original) => ({
  ...await original<typeof import("../src/v1-auth.js")>(),
  authorizeV1Request: vi.fn(async () => ({ principal: "api", orgId: "self-hosted", scopes: ["api:read", "api:write"] })),
}));

const site = "https://accounts.example.test";
const actorId = "mcp-actor";

function setup() {
  const { database, sqlite: db } = customAgentD1();
  const objects = new Map<string, BrowserSession>();
  const env = {
    AGENT_AUDIT: database,
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    VAULT_WRITE_V2: "1",
    BROWSER: {},
    BrowserSession: {
      idFromName: (id: string) => id,
      get: (id: string) => {
        if (!objects.has(id)) {
          const table = new Map<string, unknown>();
          objects.set(id, new BrowserSession({ storage: {
            get: async (key: string) => structuredClone(table.get(key)),
            put: async (key: string, value: unknown) => { table.set(key, structuredClone(value)); },
            delete: async (key: string) => table.delete(key),
            setAlarm: vi.fn(),
          } } as never, env));
        }
        return { fetch: (url: string, init: RequestInit) => objects.get(id)!.fetch(new Request(url, init)) };
      },
    },
  } as unknown as Env;
  const page = {
    url: () => `${site}/`, title: () => "Sign in", frames: () => [], mainFrame: () => null, viewport: () => ({ width: 1000, height: 700 }),
    target: () => ({ createCDPSession: async () => ({ send: async () => ({ targetInfo: { targetId: "t1" } }), detach: async () => {} }) }),
    goto: vi.fn(async () => {}), setViewport: vi.fn(async () => {}),
    evaluate: vi.fn(async (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => {
      const source = fn.toString();
      if (source.includes("browserPageMetadataInPage") && (args[0] as { mode?: string } | undefined)?.mode === "snapshot") return { title: "Sign in", text: "Sign in", elements: [], person: { title: "Sign in", text: "Sign in", challenge: false, signIn: false } };
      if (source.includes("reject all") || source.includes("elementFromPoint")) return source.includes("reject all") ? false : null;
      return source.includes("getClientRects") ? true : "";
    }),
    cookies: vi.fn(async () => []), setCookie: vi.fn(async () => {}), waitForNetworkIdle: vi.fn(async () => {}),
    screenshot: vi.fn(async () => "ZmFrZS1wbmc="), createCDPSession: vi.fn(async () => ({ send: vi.fn(async () => ({})), detach: vi.fn(async () => {}) })),
    setBypassServiceWorker: vi.fn(async () => {}), setRequestInterception: vi.fn(async () => {}), on: vi.fn(), off: vi.fn(),
    mouse: { click: vi.fn(), move: vi.fn(), wheel: vi.fn() }, keyboard: { press: vi.fn(), sendCharacter: vi.fn() },
  };
  acquire.mockResolvedValue({ sessionId: "remote-1" });
  connect.mockResolvedValue({ pages: async () => [page], waitForTarget: async () => ({ ...page.target(), type: () => "page", page: async () => page }), disconnect: async () => {}, close: async () => {} });
  return { env, db, objects, page };
}

const call = (env: Env, id: string, init: { method?: string; body?: unknown; workspace?: string; origin?: string; bearer?: boolean } = {}) =>
  handleCustomAgents(new Request(`https://x/api/custom-agents/${id}/browser`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", origin: init.origin ?? "https://x", ...(init.workspace ? { "X-Shiba-Workspace": init.workspace } : {}), ...(init.bearer ? { authorization: "Bearer k" } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  }), env) as Promise<Response>;

const member = (db: DatabaseSync, orgId: string, employeeId: string, version = 1) =>
  db.prepare("INSERT INTO employee_tool_memberships (org_id, employee_id, actor_id, role, employee_version, updated_at, updated_by) VALUES (?, ?, ?, 'owner', ?, 1, 'x')").run(orgId, employeeId, actorId, version);

function tools(env: Env) {
  const handlers = new Map<string, (args: unknown, ctx: unknown) => Promise<{ structuredContent: { ok: boolean; message?: string } }>>();
  const registry = { registerTool: (name: string, _scope: string, handler: never) => handlers.set(name, handler) } as never;
  registerAgentMediaMcpTools(registry, env);
  registerEmployeeBrowserTools(registry, env);
  return handlers;
}

beforeEach(() => { who.user = "owner@example.test"; vi.clearAllMocks(); });

describe("the browser of an employee", () => {
  it("a person watches, takes over, clicks, hands back and stops the browser an employee opened", async () => {
    const { env, db, objects, page } = setup();
    const agent = await createCustomAgent(env, "self-hosted", "scout", { name: "Scout", instructions: "x" } as never);
    expect(await (await call(env, agent.id)).json()).toEqual({ state: "none" });
    expect((await call(env, agent.id, { method: "POST", body: { action: "takeover" } })).status).toBe(409);
    member(db, "self-hosted", agent.id);
    expect(await (await call(env, agent.id)).json()).toEqual({ state: "none" });

    const ctx = { principal: { kind: "agent", principal: actorId, orgId: "self-hosted" }, employeeContext: { orgId: "self-hosted", employeeId: agent.id } };
    const handlers = tools(env);
    const opened = await handlers.get("browser_open")!({ url: site, runId: "some-run" }, ctx);
    expect(opened.structuredContent, JSON.stringify(opened)).toMatchObject({ ok: true });
    expect(objects.size).toBe(1);
    const live = await (await call(env, agent.id)).json() as Record<string, unknown>;
    expect(live).toMatchObject({ state: "live", url: `${site}/` });
    expect(live.image).toBeTruthy();

    expect(await (await call(env, agent.id, { method: "POST", body: { action: "takeover" } })).json()).toMatchObject({ state: "paused", controlling: true });
    expect((await handlers.get("browser_read")!({}, ctx)).structuredContent.ok).toBe(false);
    expect((await call(env, agent.id, { method: "POST", body: { action: "input", input: { kind: "click", x: 10, y: 20 } } })).status).toBe(200);
    expect(page.mouse.click).toHaveBeenCalledWith(10, 20);

    who.user = "second@example.test";
    expect((await call(env, agent.id, { method: "POST", body: { action: "input", input: { kind: "click", x: 1, y: 1 } } })).status).toBe(409);
    who.user = "owner@example.test";

    for (const action of ["record-start", "record-stop"]) expect((await call(env, agent.id, { method: "POST", body: { action } })).status).toBe(400);
    expect((await call(env, agent.id, { method: "POST", body: { action: "handback" }, origin: "https://evil.example" })).status).toBe(403);
    expect((await call(env, agent.id, { bearer: true })).status).toBe(401);
    expect(await (await call(env, agent.id, { method: "POST", body: { action: "handback" } })).json()).toMatchObject({ state: "live" });
    expect(await (await call(env, agent.id, { method: "POST", body: { action: "stop" } })).json()).toMatchObject({ state: "closed" });
    expect(db.prepare("SELECT tool, detail FROM audit_log WHERE tool LIKE 'browser_%'").all()).toHaveLength(2);
  });

  it("belongs to the conversation that opened it, until it closes", async () => {
    const { env, db, objects, page } = setup();
    const agent = await createCustomAgent(env, "self-hosted", "scout", { name: "Scout", instructions: "x" } as never);
    member(db, "self-hosted", agent.id);
    const use = async (tool: string, conversationId: string, args: object = {}) => (await tools(env).get(tool)!(args, {
      principal: { kind: "agent", principal: actorId, orgId: "self-hosted" }, employeeContext: { orgId: "self-hosted", employeeId: agent.id, conversationId },
    })).structuredContent;
    expect(await use("browser_open", "chat-a", { url: site })).toMatchObject({ ok: true });
    // The model cannot claim the browser with an argument.
    const other = env.BrowserSession!.get([...objects.keys()][0] as never).fetch("https://browser-session.internal/command", { method: "POST", body: JSON.stringify({ kind: "close", owner: "chat-b" }) });
    expect(await (await other).json()).toMatchObject({ error: expect.stringContaining("in use by another conversation") });
    for (const [tool, args] of [["browser_open", { url: site, runId: "chat-a" }], ["browser_read", {}], ["browser_click", { selector: "a" }]] as const) {
      expect(await use(tool, "chat-b", args)).toMatchObject({ ok: false, message: expect.stringContaining("in use by another conversation") });
    }
    expect(page.goto).toHaveBeenCalledTimes(1);
    expect(await use("browser_read", "chat-a")).toMatchObject({ ok: true });
    expect(await (await call(env, agent.id, { method: "POST", body: { action: "stop" } })).json()).toMatchObject({ state: "closed" });
    expect(await use("browser_open", "chat-b", { url: site })).toMatchObject({ ok: true });
  });

  it("lets only its owner close it, also when a direct call without a conversation opened it", async () => {
    const { env, db } = setup();
    const agent = await createCustomAgent(env, "self-hosted", "scout", { name: "Scout", instructions: "x" } as never);
    member(db, "self-hosted", agent.id);
    const use = async (tool: string, conversationId?: string, args: object = {}) => (await tools(env).get(tool)!(args, {
      principal: { kind: "agent", principal: actorId, orgId: "self-hosted" }, employeeContext: { orgId: "self-hosted", employeeId: agent.id, ...(conversationId ? { conversationId } : {}) },
    })).structuredContent;
    const inUse = { ok: false, message: expect.stringContaining("in use by another conversation") };
    expect(await use("browser_open", undefined, { url: site })).toMatchObject({ ok: true });
    for (const tool of ["browser_close", "browser_snapshot", "browser_read"]) expect(await use(tool, "chat-a")).toMatchObject(inUse);
    expect(await use("browser_snapshot")).toMatchObject({ ok: true, snapshot: { title: "Sign in" } });
    expect(await use("browser_close")).toEqual({ ok: true, closed: true });
    expect(await use("browser_open", "chat-a", { url: site })).toMatchObject({ ok: true });
    expect(await use("browser_close")).toMatchObject(inUse);
    await call(env, agent.id, { method: "POST", body: { action: "takeover" } });
    expect(await use("browser_close", "chat-a")).toMatchObject({ ok: false, message: expect.stringContaining("person") });
    await call(env, agent.id, { method: "POST", body: { action: "handback" } });
    expect(await use("browser_close", "chat-a")).toEqual({ ok: true, closed: true });
  });

  it("in a team workspace only a person who manages the employee gets through", async () => {
    const { env, db } = setup();
    const { workspaceId } = await createTeamWorkspace(env as never, "owner@example.test", { name: "Team" });
    db.prepare(`INSERT INTO team_workspace_memberships (tenant_id, workspace_id, user_id, role, status, version, joined_at)
      SELECT tenant_id, workspace_id, 'member@example.test', 'member', 'active', 1, 1 FROM team_workspace_memberships WHERE workspace_id = ?`).run(workspaceId);
    const agent = await createCustomAgent(env, `team:${workspaceId}`, "scout", { name: "Scout", instructions: "x" } as never);
    member(db, `team:${workspaceId}`, agent.id);
    expect((await call(env, agent.id, { workspace: workspaceId })).status).toBe(200);
    who.user = "member@example.test";
    expect((await call(env, agent.id, { workspace: workspaceId })).status).toBe(403);
    expect((await call(env, agent.id, { workspace: workspaceId, method: "POST", body: { action: "takeover" } })).status).toBe(403);
    who.user = "stranger@example.test";
    expect((await call(env, agent.id, { workspace: workspaceId })).status).toBe(404);
    who.user = "owner@example.test";
    expect((await call(env, agent.id)).status).toBe(404);
  });

  it.each([
    ["app.tryshiba.dev", "https://app.tryshiba.dev"],
    ["http://localhost:8788", undefined],
  ])("gives the employee a link when a page needs a person, on %s", async (host, base) => {
    const { env, db, page } = setup();
    Object.assign(env, { WORKER_HOSTNAME: host });
    const agent = await createCustomAgent(env, "self-hosted", "scout", { name: "Scout", instructions: "x" } as never);
    member(db, "self-hosted", agent.id);
    const principal = { kind: "agent", principal: actorId, orgId: "self-hosted" };
    const employee = { principal, employeeContext: { orgId: "self-hosted", employeeId: agent.id } };
    const open = async (ctx: unknown) => (await tools(env).get("browser_open")!({ url: site }, ctx)).structuredContent as unknown as { ok: boolean; needsPerson?: { link: string; reason: string } };
    expect(await open(employee)).toMatchObject({ ok: true });
    expect((await open(employee)).needsPerson).toBeUndefined();
    const before = page.evaluate.getMockImplementation()!;
    page.evaluate.mockImplementation(async (fn, ...args) => (args[0] as { mode?: string } | undefined)?.mode === "snapshot"
      ? { title: "Check", text: "Complete the CAPTCHA", elements: [], person: { title: "Check", text: "Complete the CAPTCHA", challenge: false, signIn: false } } as never : before(fn, ...args));
    const asked = await open(employee);
    expect(asked.ok).toBe(true);
    expect(asked.needsPerson?.link).toBe(base && `${base}/custom-agents/?employee=${agent.id}&workspace=personal&section=browser`);
    if (base) expect(asked.needsPerson?.reason).toBe("human check");
    expect((await open({ principal })).needsPerson).toBeUndefined();
  });
});
