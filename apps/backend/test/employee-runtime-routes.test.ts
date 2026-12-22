import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { handleEmployeeRuntimeRequest } from "../src/employee-runtime-routes.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { EMPLOYEE_DELEGATION_MAX_HOPS } from "../src/employee-delegation.js";
import { createApiKey } from "../src/agent-tokens.js";
import { authorizeV1Request } from "../src/v1-auth.js";
import type { V1Context } from "../src/v1/context.js";
import { handleMobileV1 } from "../src/v1/mobile.js";
import { handleOpenAiCompatible } from "../src/v1/openai-compatible.js";
import { handleOrgAgents } from "../src/v1/org-agents.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const authState = vi.hoisted(() => ({ dashboard: false, userId: "owner@example.test" }));

vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => authState.dashboard),
  resolveUserId: vi.fn(async () => authState.dashboard ? authState.userId : null),
}));

function runtimeEnv(calls: Array<{ url: string; init?: RequestInit }>): Env {
  const namespace = {
    idFromName: (name: string) => ({ name }),
    get: () => ({
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        const body = init?.body ? JSON.parse(String(init.body)) as { conversationId?: string } : {};
        const conversationId = body.conversationId ?? new URL(String(input)).searchParams.get("conversationId") ?? undefined;
        return Response.json({ ok: true, ...(conversationId ? { conversationId } : {}) }, { headers: { "x-runtime-stub": "1" } });
      },
    }),
  };
  return {
    AGENT_AUDIT: customAgentD1().database,
    SHIBA_SANDBOX_PROVIDER: "cloudflare",
    Sandbox: {} as unknown,
    AGENT_HARNESS: "opencode",
    EmployeeRuntime: namespace as unknown as DurableObjectNamespace,
  } as unknown as Env;
}

function post(path: string, body: unknown): Request {
  return new Request(`https://x/api/custom-agents${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://x" },
    body: JSON.stringify(body),
  });
}

describe("employee runtime routes", () => {
  beforeEach(() => {
    authState.dashboard = true;
    authState.userId = "owner@example.test";
  });

  it("forwards a server-owned frozen employee profile without harness authority", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "scout", {
      name: "Scout", instructions: "Answer carefully.", harness: "opencode", codingModel: "harness-model", model: "@cf/test/employee-model",
    });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/chat`, {
      conversationId: "default", message: "hello", profile: { name: "caller-forged" },
    }), env);

    expect(response?.status).toBe(200);
    expect(response?.headers.get("x-runtime-stub")).toBe("1");
    expect(calls[0]?.url).toBe("https://internal/internal/employee-runtime/chat");
    const forwarded = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(forwarded).not.toHaveProperty("profile.name", "caller-forged");
    expect(forwarded.profile).toMatchObject({
      orgId: "self-hosted", employeeId: agent.id, employeeVersion: 1,
      name: "Scout", instructions: "Answer carefully.",
    });
    expect(forwarded.profile).toMatchObject({ model: "@cf/test/employee-model" });
    expect(forwarded.profile).not.toHaveProperty("harness");
    expect(forwarded.profile).not.toHaveProperty("codingModel");
    expect(forwarded.conversationId).toMatch(/^u_[a-f0-9]{32}_[A-Za-z0-9_-]+$/);
    expect(forwarded.conversationId).not.toBe("default");
    expect(forwarded.toolActorId).toBe("owner@example.test");
  });


  it("marks inference-only runtime turns and withholds automatic tool actor authority", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "inference-scout", { name: "Scout", instructions: "Answer carefully." });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/chat`, {
      conversationId: "default", message: "hello", inferenceOnly: true,
    }), env);
    expect(response?.status).toBe(200);
    const forwarded = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(forwarded.inferenceOnly).toBe(true);
    expect(forwarded.toolActorId).toBeUndefined();
  });

  it("does not give write-only API keys employee connector tool authority", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "api-scout", { name: "Scout", instructions: "Answer carefully." });
    const auth = {
      orgId: "self-hosted",
      principal: {
        principal: "owner@example.test", orgId: "self-hosted", scopes: ["api:write"],
        apiKey: { kind: "api_key", keyId: "key-write-only", principal: "owner@example.test", orgId: "self-hosted", scopes: ["api:write"], created: 1, revoked: false },
      },
    } as never;
    const response = await handleEmployeeRuntimeRequest(post(`/${agent.id}/runtime/chat`, { conversationId: "default", message: "hello" }), env, auth, agent.id, "chat");
    expect(response.status).toBe(200);
    const forwarded = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(forwarded.toolActorId).toBeUndefined();
  });

  it("gives different authenticated actors different private conversation namespaces", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "private-scout", { name: "Scout", instructions: "Answer carefully." });
    await handleCustomAgents(post(`/${agent.id}/runtime/chat`, { conversationId: "default", message: "hello" }), env);
    authState.userId = "teammate@example.test";
    await handleCustomAgents(post(`/${agent.id}/runtime/chat`, { conversationId: "default", message: "hello" }), env);
    const first = JSON.parse(String(calls[0]?.init?.body)) as { conversationId: string };
    const second = JSON.parse(String(calls[1]?.init?.body)) as { conversationId: string };
    expect(first.conversationId).not.toBe(second.conversationId);
  });

  it("rejects invalid chat input before touching the runtime object", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "scout", { name: "Scout", instructions: "Answer carefully.", harness: "opencode" });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/chat`, { message: "" }), env);
    expect(response?.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("keeps runtime access scoped to the employee organization", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const foreign = await createCustomAgent(env, "org-a", "scout", { name: "Scout", instructions: "Answer carefully.", harness: "opencode" });
    const response = await handleCustomAgents(post(`/${foreign.id}/runtime/chat`, { message: "hello" }), env);
    expect(response?.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it("rejects unknown runtime suffixes instead of falling through to profile mutation", async () => {
    const env = runtimeEnv([]);
    const agent = await createCustomAgent(env, "self-hosted", "scout", { name: "Scout", instructions: "Answer carefully.", harness: "opencode" });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/unknown`, { message: "hello" }), env);
    expect(response?.status).toBe(404);
  });
  describe("in a team workspace", () => {
    const workspaceId = `ws_${"a".repeat(24)}`, orgId = `team:${workspaceId}`, userId = "owner@example.test";
    async function team(calls: Array<{ url: string; init?: RequestInit }> = []) {
      const env = runtimeEnv(calls);
      const records = new Map<string, string>();
      env.AGENT_TOKENS = { get: async (key: string) => records.get(key) ?? null, put: async (key: string, value: string) => void records.set(key, value) } as unknown as KVNamespace;
      await env.AGENT_AUDIT.prepare("INSERT INTO team_workspaces(tenant_id,workspace_id,name,version,created_at) VALUES('self-hosted',?,'Team',1,1)").bind(workspaceId).run();
      await env.AGENT_AUDIT.prepare("INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES('self-hosted',?,?,'member','active',1,1)").bind(workspaceId, userId).run();
      const agent = await createCustomAgent(env, orgId, "scout", { name: "Scout", instructions: "Answer carefully." });
      const allow = (level: string) => env.AGENT_AUDIT.prepare("INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES('self-hosted',?,?,'user',?,?,?)").bind(workspaceId, agent.id, userId, userId, level).run();
      const act = (path: string, body: unknown) => handleCustomAgents(post(`/${agent.id}/runtime/${path}`, body), env,
        { orgId, principal: null, workspace: { workspaceId, userId, role: "member", version: 1, joinedAt: 1 } });
      return { env, agent, allow, act };
    }

    it("opens chat and stream for a signed-in member", async () => {
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const { act } = await team(calls);
      for (const path of ["chat", "chat/stream"]) expect((await act(path, { message: "hello" }))?.status).toBe(200);
      expect(calls.map((call) => call.url)).toEqual(["https://internal/internal/employee-runtime/chat", "https://internal/internal/employee-runtime/chat/stream"]);
      expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({ profile: { orgId }, toolActorId: userId });
    });

    it("refuses a member who may only view the employee, and refuses routines in plain words", async () => {
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const viewer = await team(calls);
      await viewer.allow("view");
      expect((await viewer.act("chat", { message: "hello" }))?.status).toBe(403);
      const manager = await team(calls);
      await manager.allow("manage");
      const routine = await manager.act("routines", { conversationId: "default", name: "Daily", prompt: "Report", intervalSeconds: 3600 });
      expect(routine?.status).toBe(403);
      expect(await routine?.json()).toMatchObject({ error: "Routines for AI employees are not available in team workspaces yet." });
      expect(calls).toEqual([]);
    });

    it("refuses an API key of the team on every address of the chat", async () => {
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const { env, agent, allow } = await team(calls);
      await allow("manage");
      const { token } = await createApiKey(env, { label: "CI", principal: userId, orgId, scopes: ["api:read", "api:write"] });
      const ask = async (path: string, body: unknown): Promise<Response | null> => {
        const request = new Request(`https://x${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
        const principal = await authorizeV1Request(request, env);
        expect(principal).toMatchObject({ orgId });
        const context = { request, env, url: new URL(request.url), forward: vi.fn(), principal } as unknown as V1Context;
        return await handleOpenAiCompatible(context) ?? await handleOrgAgents(context) ?? await handleMobileV1(context) ?? await handleCustomAgents(request, env);
      };
      const paths = ["/api/custom-agents", "/api/v1/org-agents", "/api/v1/employees"].flatMap((base) => ["chat", "chat/stream", "recover"].map((action) => `${base}/${agent.id}/runtime/${action}`));
      for (const path of paths) {
        const refused = await ask(path, { conversationId: "default", message: "hello" });
        expect(refused?.status, path).toBe(403);
        expect(JSON.stringify(await refused?.json()), path).toContain("API keys cannot chat");
      }
      for (const stream of [false, true]) {
        const refused = await ask("/api/v1/chat/completions", { model: agent.id, stream, messages: [{ role: "user", content: "hello" }] });
        expect(refused?.status).toBe(403);
        expect(JSON.stringify(await refused?.json())).toContain("API keys cannot chat");
      }
      expect(calls).toEqual([]);
    });
  });
  it("returns client conversation ids while storing actor-scoped ids internally", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "stateful-scout", { name: "Scout", instructions: "Answer carefully." });
    const response = await handleEmployeeRuntimeRequest(
      new Request(`https://x/api/custom-agents/${agent.id}/runtime/state?conversationId=client-thread`),
      env,
      { orgId: "self-hosted", principal: null },
      agent.id,
      "state",
    );
    expect(await response.json()).toMatchObject({ conversationId: "client-thread", permissions: { canRecover: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).not.toBe("https://internal/internal/employee-runtime/recover");
    expect(new URL(calls[0]!.url).searchParams.get("conversationId")).toMatch(/^u_[a-f0-9]{32}_[A-Za-z0-9_-]+$/);
  });

  it("does not trigger recovery inference when reading archived or active state", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "archived-state-scout", { name: "Scout", instructions: "Answer carefully." });
    await env.AGENT_AUDIT.prepare(`UPDATE org_custom_agents SET archived_at=? WHERE org_id=? AND id=?`).bind(1, "self-hosted", agent.id).run();
    const response = await handleEmployeeRuntimeRequest(
      new Request(`https://x/api/custom-agents/${agent.id}/runtime/state?conversationId=client-thread`),
      env,
      { orgId: "self-hosted", principal: null },
      agent.id,
      "state",
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ permissions: { canRecover: false } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).not.toBe("https://internal/internal/employee-runtime/recover");
    expect(new URL(calls[0]!.url).searchParams.get("conversationId")).toMatch(/^u_[a-f0-9]{32}_[A-Za-z0-9_-]+$/);
  });

  it("separates conversations for distinctly issued API keys with the same principal", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "keyed-scout", { name: "Scout", instructions: "Answer carefully." });
    for (const keyId of ["key-one", "key-two"]) {
      await handleEmployeeRuntimeRequest(post(`/${agent.id}/runtime/chat`, { conversationId: "default", message: "hello" }), env, {
        orgId: "self-hosted",
        principal: { principal: "owner@example.test", orgId: "self-hosted", scopes: ["api:write"], apiKey: { principal: "owner@example.test", scopes: ["api:write"], created: 1, revoked: false, keyId } },
      }, agent.id, "chat");
    }
    const first = JSON.parse(String(calls[0]?.init?.body)) as { conversationId: string };
    const second = JSON.parse(String(calls[1]?.init?.body)) as { conversationId: string };
    expect(first.conversationId).not.toBe(second.conversationId);
  });
  it("accepts maximum-length client conversation ids", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "long-thread", { name: "Scout", instructions: "Answer carefully." });
    const conversationId = "x".repeat(128);
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/chat`, { conversationId, message: "hello" }), env);
    expect(response?.status).toBe(200);
    expect(calls).toHaveLength(1);
  });
  it("forwards streaming chat to the streaming runtime endpoint", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "stream-scout", { name: "Scout", instructions: "Answer carefully." });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/chat/stream`, { conversationId: "private-thread", message: "stream hello" }), env);
    expect(response?.status).toBe(200);
    expect(calls[0]?.url).toBe("https://internal/internal/employee-runtime/chat/stream");
  });

  it("scopes conversation clearing before forwarding it", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "clear-scout", { name: "Scout", instructions: "Answer carefully." });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/clear`, { conversationId: "private-thread" }), env);
    expect(response?.status).toBe(200);
    expect(calls[0]?.url).toBe("https://internal/internal/employee-runtime/clear");
    const forwarded = JSON.parse(String(calls[0]?.init?.body)) as { conversationId: string };
    expect(forwarded.conversationId).toMatch(/^u_[a-f0-9]{32}_[A-Za-z0-9_-]+$/);
    expect(forwarded.conversationId).not.toBe("private-thread");
  });

  it("scopes manager recovery to the requested client conversation", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "recover-scout", { name: "Scout", instructions: "Answer carefully." });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/recover`, { conversationId: "private-thread" }), env);
    expect(response?.status).toBe(200);
    expect(calls[0]?.url).toBe("https://internal/internal/employee-runtime/recover");
    const forwarded = JSON.parse(String(calls[0]?.init?.body)) as { conversationId: string };
    expect(forwarded.conversationId).toMatch(/^u_[a-f0-9]{32}_[A-Za-z0-9_-]+$/);
    expect(forwarded.conversationId).not.toBe("private-thread");
  });

  it("rejects malformed recovery scopes instead of recovering every thread", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "recover-scope-scout", { name: "Scout", instructions: "Answer carefully." });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/recover`, { conversationId: 42 }), env);
    expect(response?.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("allows clearing runtime history for an archived employee", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "archived-clear-scout", { name: "Scout", instructions: "Answer carefully." });
    await env.AGENT_AUDIT.prepare(`UPDATE org_custom_agents SET archived_at=? WHERE org_id=? AND id=?`).bind(1, "self-hosted", agent.id).run();
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/clear`, { conversationId: "private-thread" }), env);
    expect(response?.status).toBe(200);
    expect(calls[0]?.url).toBe("https://internal/internal/employee-runtime/clear");
  });

  it("scopes routine creation and listing to the actor conversation", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "routine-scout", { name: "Scout", instructions: "Answer carefully." });
    const created = await handleCustomAgents(post(`/${agent.id}/runtime/routines`, {
      conversationId: "private-thread", name: "Morning check", prompt: "Summarize the plan", intervalSeconds: 300,
    }), env);
    expect(created?.status).toBe(200);
    expect(calls[0]?.url).toBe("https://internal/internal/employee-runtime/routines");
    const forwarded = JSON.parse(String(calls[0]?.init?.body)) as { conversationId: string; profile?: unknown };
    expect(forwarded.conversationId).toMatch(/^u_[a-f0-9]{32}_[A-Za-z0-9_-]+$/);
    expect(forwarded.conversationId).not.toBe("private-thread");
    expect(forwarded.profile).toMatchObject({ employeeId: agent.id, name: "Scout" });
    const listed = await handleCustomAgents(new Request(`https://x/api/custom-agents/${agent.id}/runtime/routines?conversationId=private-thread`), env);
    expect(listed?.status).toBe(200);
    expect(new URL(calls[1]!.url).searchParams.get("conversationId")).toBe(forwarded.conversationId);
  });

  it("scopes thread memory mutations before forwarding them", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const agent = await createCustomAgent(env, "self-hosted", "memory-scout", { name: "Scout", instructions: "Answer carefully." });
    const response = await handleCustomAgents(post(`/${agent.id}/runtime/memory/update`, {
      memoryId: "mem_1", conversationId: "private-thread", content: "Updated fact",
    }), env);
    expect(response?.status).toBe(200);
    expect(calls[0]?.url).toBe("https://internal/internal/employee-runtime/memory/update");
    const forwarded = JSON.parse(String(calls[0]?.init?.body)) as { conversationId: string };
    expect(forwarded.conversationId).toMatch(/^u_[a-f0-9]{32}_[A-Za-z0-9_-]+$/);
    expect(forwarded.conversationId).not.toBe("private-thread");
  });

  it("enforces employee view access before exposing runtime state or memory history", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const env = runtimeEnv(calls);
    const workspaceId = `ws_${"b".repeat(24)}`;
    const orgId = `team:${workspaceId}`;
    await env.AGENT_AUDIT.prepare(`INSERT INTO team_workspaces(tenant_id,workspace_id,name,version,created_at) VALUES('self-hosted',?,?,1,1)`).bind(workspaceId, "Team").run();
    for (const userId of ["restricted@example.test", "viewer@example.test"]) {
      await env.AGENT_AUDIT.prepare(`INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES('self-hosted',?,?,'member','active',1,1)`).bind(workspaceId, userId).run();
    }
    const agent = await createCustomAgent(env, orgId, "access-scout", { name: "Scout", instructions: "Answer carefully." });
    await env.AGENT_AUDIT.prepare(`INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES('self-hosted',?,?,'user','restricted@example.test','Restricted','none')`).bind(workspaceId, agent.id).run();
    await env.AGENT_AUDIT.prepare(`INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES('self-hosted',?,?,'user','viewer@example.test','Viewer','view')`).bind(workspaceId, agent.id).run();
    const authFor = (userId: string) => ({ orgId, principal: null, workspace: { workspaceId, userId, role: "member" as const, version: 1, joinedAt: 1 } });
    const stateUrl = `https://x/api/custom-agents/${agent.id}/runtime/state?conversationId=client-thread`;

    const denied = await handleEmployeeRuntimeRequest(new Request(stateUrl), env, authFor("restricted@example.test"), agent.id, "state");
    expect(denied.status).toBe(404);
    expect(calls).toEqual([]);

    const allowed = await handleEmployeeRuntimeRequest(new Request(stateUrl), env, authFor("viewer@example.test"), agent.id, "state");
    expect(allowed.status).toBe(200);
    expect(calls).toHaveLength(1);
  });


  describe("delegation exchange", () => {
    const delegationId = `del_${"a".repeat(24)}`;
    const childMessages = [
      { id: "msg_1", role: "user", content: "Draft the summary.", createdAt: 1 },
      { id: "msg_2", role: "assistant", content: "Summary drafted.", createdAt: 2 },
    ];

    async function scoped(userId: string, conversationId: string): Promise<string> {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`user:${userId}`));
      const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
      return `u_${hash}_${btoa(conversationId).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
    }

    async function fixture() {
      const base = runtimeEnv([]);
      const workspaceId = `ws_${"c".repeat(24)}`;
      const orgId = `team:${workspaceId}`;
      const db = base.AGENT_AUDIT;
      await db.prepare(`INSERT INTO team_workspaces(tenant_id,workspace_id,name,version,created_at) VALUES('self-hosted',?,?,1,1)`).bind(workspaceId, "Team").run();
      for (const userId of ["owner@example.test", "other@example.test", "lost@example.test"]) {
        await db.prepare(`INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES('self-hosted',?,?,'member','active',1,1)`).bind(workspaceId, userId).run();
      }
      const parent = await createCustomAgent(base, orgId, "lead", { name: "Lead", instructions: "Coordinate." });
      const child = await createCustomAgent(base, orgId, "writer", { name: "Writer", instructions: "Write." });
      await db.prepare(`INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES('self-hosted',?,?,'user','lost@example.test','Lost','none')`).bind(workspaceId, child.id).run();
      const ownerConversation = await scoped("owner@example.test", "client-thread");
      const lostConversation = await scoped("lost@example.test", "client-thread");
      const childConversation = `delegation:${"b".repeat(40)}`;
      const delegationFor = (conversationId: string) => ({
        id: delegationId, conversationId, parentExecutionId: "exec_1", childEmployeeId: child.id, childConversationId: childConversation,
        status: "completed", task: "Draft the summary.", lineage: { hop: 1, rootExecutionId: "exec_1", path: [parent.id, child.id] },
        permissionCeiling: ["read"], result: "Summary drafted.", createdAt: 10, updatedAt: 20,
      });
      const fetched: string[] = [];
      const namespace = {
        idFromName: (name: string) => ({ name }),
        get: (id: { name: string }) => ({
          fetch: async (input: RequestInfo | URL) => {
            const url = new URL(String(input));
            fetched.push(`${id.name}${url.pathname}`);
            const conversationId = url.searchParams.get("conversationId");
            if (url.pathname.endsWith("/delegation/messages")) {
              return id.name.endsWith(`:${child.id}`) && conversationId === childConversation ? Response.json({ messages: childMessages }) : Response.json({ messages: [] });
            }
            const record = [ownerConversation, lostConversation].includes(conversationId ?? "") && url.searchParams.get("delegationId") === delegationId && id.name.endsWith(`:${parent.id}`)
              ? delegationFor(conversationId ?? "")
              : null;
            return record ? Response.json({ delegation: record }) : Response.json({ error: "Not found." }, { status: 404 });
          },
        }),
      };
      const env = { ...base, EmployeeRuntime: namespace } as unknown as Env;
      const authFor = (userId: string, auth: { workspaceId: string; orgId: string } = { workspaceId, orgId }) => ({
        orgId: auth.orgId, principal: null, workspace: { workspaceId: auth.workspaceId, userId, role: "member" as const, version: 1, joinedAt: 1 },
      });
      const read = (userId: string, query = `delegationId=${delegationId}&conversationId=client-thread`, agentId = parent.id) =>
        handleEmployeeRuntimeRequest(new Request(`https://x/api/custom-agents/${agentId}/runtime/delegation?${query}`), env, authFor(userId), agentId, "delegation");
      return { env, parent, child, read, fetched, authFor, orgId };
    }

    it("returns the delegation and only its child messages to the owner of the parent conversation", async () => {
      const { read, parent, child } = await fixture();
      const response = await read("owner@example.test");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        delegation: {
          id: delegationId, status: "completed", hop: 1, maxHops: EMPLOYEE_DELEGATION_MAX_HOPS, task: "Draft the summary.", permissionCeiling: ["read"],
          result: "Summary drafted.", createdAt: 10, updatedAt: 20,
          asker: { employeeId: parent.id, name: "Lead" },
          target: { employeeId: child.id, name: "Writer", archived: false },
        },
        messages: childMessages,
      });
    });

    it("refuses the owner once they lose view access to the child employee, with the not-found body", async () => {
      const { read } = await fixture();
      const refused = await read("lost@example.test");
      const missing = await read("lost@example.test", `delegationId=del_${"f".repeat(24)}&conversationId=client-thread`);
      expect(refused.status).toBe(404);
      expect(await refused.json()).toEqual(await missing.json());
    });

    it("answers another workspace member 404 with the same body as a missing delegation", async () => {
      const { read, fetched } = await fixture();
      const other = await read("other@example.test");
      const missing = await read("owner@example.test", `delegationId=del_${"f".repeat(24)}&conversationId=client-thread`);
      expect(other.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(await other.json()).toEqual(await missing.json());
      expect(fetched.filter((entry) => entry.endsWith("/delegation/messages"))).toEqual([]);
    });

    it("answers a caller from another workspace 404 without reaching either runtime object", async () => {
      const { env, parent, fetched } = await fixture();
      const foreignWorkspace = `ws_${"d".repeat(24)}`;
      await env.AGENT_AUDIT.prepare(`INSERT INTO team_workspaces(tenant_id,workspace_id,name,version,created_at) VALUES('self-hosted',?,?,1,1)`).bind(foreignWorkspace, "Elsewhere").run();
      await env.AGENT_AUDIT.prepare(`INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES('self-hosted',?,?,'member','active',1,1)`).bind(foreignWorkspace, "owner@example.test").run();
      const response = await handleEmployeeRuntimeRequest(
        new Request(`https://x/api/custom-agents/${parent.id}/runtime/delegation?delegationId=${delegationId}&conversationId=client-thread`),
        env,
        { orgId: `team:${foreignWorkspace}`, principal: null, workspace: { workspaceId: foreignWorkspace, userId: "owner@example.test", role: "member", version: 1, joinedAt: 1 } },
        parent.id,
        "delegation",
      );
      expect(response.status).toBe(404);
      expect(fetched).toEqual([]);
    });

    it("answers a non-existent delegation, employee, or malformed id with one 404 body", async () => {
      const { read } = await fixture();
      const bodies = await Promise.all([
        read("owner@example.test", `delegationId=del_${"0".repeat(24)}&conversationId=client-thread`),
        read("owner@example.test", `delegationId=not-an-id&conversationId=client-thread`),
        read("owner@example.test", `conversationId=client-thread`),
        read("owner@example.test", undefined, "agent_missing"),
      ]);
      for (const response of bodies) expect(response.status).toBe(404);
      const texts = await Promise.all(bodies.map((response) => response.text()));
      expect(new Set(texts).size).toBe(1);
    });

    it("rejects writes and is reachable only through GET", async () => {
      const { env, parent, authFor } = await fixture();
      const response = await handleEmployeeRuntimeRequest(
        new Request(`https://x/api/custom-agents/${parent.id}/runtime/delegation?delegationId=${delegationId}`, { method: "POST" }),
        env, authFor("owner@example.test"), parent.id, "delegation",
      );
      expect(response.status).toBe(405);
    });
  });

});
