import { beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ userId: "owner@example.test" }));

vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => authState.userId),
}));

import type { Env } from "../src/env.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { handleEmployeeTools } from "../src/employee-tool-routes.js";
import { replaceEmployeeToolGrants, requestEmployeeActionApproval } from "../src/employee-tool-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const capabilityId = "mcp:shiba:delegate_agent";
const delegationId = `del_${"a".repeat(24)}`;
const childConversation = `delegation:${"b".repeat(40)}`;
const childMessages = [
  { id: "msg_1", role: "user", content: "Draft the summary.", createdAt: 1 },
  { id: "msg_2", role: "assistant", content: "Summary drafted.", createdAt: 2 },
];
const workspaceA = `ws_${"a".repeat(24)}`;
const workspaceB = `ws_${"b".repeat(24)}`;

async function scoped(userId: string, conversationId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`user:${userId}`));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
  return `u_${hash}_${btoa(conversationId).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
}

async function fixture() {
  const d1 = customAgentD1();
  const db = d1.database;
  for (const [workspace, name] of [[workspaceA, "Team A"], [workspaceB, "Team B"]] as const) {
    await db.prepare(`INSERT INTO team_workspaces(tenant_id,workspace_id,name,version,created_at) VALUES('self-hosted',?,?,1,1)`).bind(workspace, name).run();
  }
  const member = (workspace: string, userId: string, role: string, status = "active") =>
    db.prepare(`INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES('self-hosted',?,?,?,?,1,1)`).bind(workspace, userId, role, status).run();
  await member(workspaceA, "admin@example.test", "admin");
  await member(workspaceA, "owner@example.test", "member");
  await member(workspaceA, "peer@example.test", "member");
  await member(workspaceA, "removed@example.test", "member", "removed");
  await member(workspaceA, "lost@example.test", "member");
  await member(workspaceB, "outsider-admin@example.test", "admin");
  await member(workspaceB, "owner@example.test", "member");

  const orgA = `team:${workspaceA}`;
  const lead = await createCustomAgent({ AGENT_AUDIT: db } as unknown as Env, orgA, "lead", { name: "Lead", instructions: "Coordinate." });
  const writer = await createCustomAgent({ AGENT_AUDIT: db } as unknown as Env, orgA, "writer", { name: "Writer", instructions: "Write." });
  const grant = (employeeId: string, userId: string, level: string) =>
    db.prepare(`INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES('self-hosted',?,?,'user',?,?,?)`).bind(workspaceA, employeeId, userId, userId, level).run();
  await grant(lead.id, "peer@example.test", "view");
  await grant(lead.id, "lost@example.test", "view");
  await grant(writer.id, "lost@example.test", "none");

  const ownerConversation = await scoped("owner@example.test", "client-thread");
  const lostConversation = await scoped("lost@example.test", "client-thread");
  const fetched: string[] = [];
  const namespace = {
    idFromName: (name: string) => ({ name }),
    get: (id: { name: string }) => ({
      fetch: async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        fetched.push(`${id.name}${url.pathname}`);
        const conversationId = url.searchParams.get("conversationId");
        if (url.pathname.endsWith("/delegation/messages")) {
          return Response.json({ messages: id.name.endsWith(`:${writer.id}`) && conversationId === childConversation ? childMessages : [] });
        }
        const owned = [ownerConversation, lostConversation].includes(conversationId ?? "") && url.searchParams.get("delegationId") === delegationId && id.name.endsWith(`:${lead.id}`);
        return owned
          ? Response.json({ delegation: {
            id: delegationId, conversationId, parentExecutionId: "exec_1", childEmployeeId: writer.id, childConversationId: childConversation,
            status: "completed", task: "Draft the summary.", lineage: { hop: 1 }, permissionCeiling: ["read"], result: "Summary drafted.", createdAt: 10, updatedAt: 20,
          } })
          : Response.json({ error: "Not found." }, { status: 404 });
      },
    }),
  };
  const env = { AGENT_AUDIT: db, SHIBA_SANDBOX_PROVIDER: "cloudflare", EmployeeRuntime: namespace } as unknown as Env;

  const as = (userId: string, workspace: string | null): Record<string, string> => {
    authState.userId = userId;
    return workspace ? { "X-Shiba-Workspace": workspace } : {};
  };
  const exchange = async (userId: string, options: { workspace?: string | null; agentId?: string; query?: string } = {}) => {
    const headers = as(userId, options.workspace === undefined ? workspaceA : options.workspace);
    return handleCustomAgents(new Request(
      `https://x/api/custom-agents/${options.agentId ?? lead.id}/runtime/delegation?${options.query ?? `delegationId=${delegationId}&conversationId=client-thread`}`,
      { headers },
    ), env);
  };
  const setLevel = (userId: string, level: string, workspace: string | null = workspaceA, agentId = lead.id) =>
    handleEmployeeTools(new Request(`https://x/api/employee-tools/${agentId}/levels`, {
      method: "PUT", headers: { "content-type": "application/json", ...as(userId, workspace) }, body: JSON.stringify({ capabilityId, level }),
    }), env);
  const storedLevels = () => d1.sqlite.prepare("SELECT org_id, employee_id, level FROM employee_tool_levels WHERE capability_id=?").all(capabilityId);
  return { env, d1, lead, writer, fetched, exchange, setLevel, storedLevels, as, orgA };
}

describe("delegation level and exchange access boundary", () => {
  beforeEach(() => { authState.userId = "owner@example.test"; });

  describe("level routes", () => {
    it("lets a workspace admin set the level for an employee in their workspace", async () => {
      const f = await fixture();
      const response = await f.setLevel("admin@example.test", "ask");
      expect(response?.status).toBe(200);
      expect(f.storedLevels()).toEqual([{ org_id: f.orgA, employee_id: f.lead.id, level: "ask" }]);
    });

    it("refuses a member without manage access on the employee and writes nothing", async () => {
      const f = await fixture();
      for (const userId of ["peer@example.test", "lost@example.test"]) {
        const response = await f.setLevel(userId, "off");
        expect([403, 404]).toContain(response?.status);
      }
      const undo = await handleEmployeeTools(new Request(`https://x/api/employee-tools/${f.lead.id}/levels/undo`, {
        method: "POST", headers: { "content-type": "application/json", ...f.as("peer@example.test", workspaceA) },
        body: JSON.stringify({ capabilityId, undoToken: "u".repeat(32) }),
      }), f.env);
      expect([403, 404]).toContain(undo?.status);
      expect(f.storedLevels()).toEqual([]);
    });

    it("lets only a manager use Always approve on a tool with no stored level", async () => {
      const f = await fixture();
      f.env.DASHBOARD_APPROVERS = "admin@example.test,owner@example.test";
      f.d1.sqlite.prepare("INSERT INTO employee_access(tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES('self-hosted',?,?,'user','owner@example.test','Owner','chat')").run(workspaceA, f.lead.id);
      const browserOpen = "mcp:shiba:browser_open", connectionId = `shiba:${f.lead.id}:${browserOpen}`;
      await replaceEmployeeToolGrants(f.env, { orgId: f.orgA, employeeId: f.lead.id, employeeVersion: f.lead.version, actorId: "agent-a", role: "member",
        capabilityIds: [browserOpen], resourcesByCapability: { [browserOpen]: [f.lead.id] },
        resourceConnectionsByCapability: { [browserOpen]: { [f.lead.id]: connectionId } }, resourcePolicyVersionsByCapability: { [browserOpen]: { [f.lead.id]: "v1" } } });
      const { approvalId } = await requestEmployeeActionApproval(f.env, { orgId: f.orgA, employeeId: f.lead.id, employeeVersion: f.lead.version, actorId: "agent-a",
        connectionId, connectionGeneration: 1, capability: { kind: "mcp", id: browserOpen }, action: "browser_open", resourceId: f.lead.id,
        argumentDigest: "a".repeat(64), payload: { url: "https://example.com/" }, policyVersion: "v1", expiresAt: Date.now() + 60_000 });
      const alwaysApprove = (userId: string) => handleEmployeeTools(new Request(`https://x/api/employee-tools/approvals/${approvalId}`, {
        method: "POST", headers: { "content-type": "application/json", ...f.as(userId, workspaceA) },
        body: JSON.stringify({ employeeId: f.lead.id, approved: true, alwaysApprove: true }),
      }), f.env);
      const saved = () => f.d1.sqlite.prepare("SELECT (SELECT status FROM employee_tool_approvals) AS status, (SELECT level FROM employee_tool_levels) AS level").get();
      expect((await alwaysApprove("owner@example.test"))?.status).toBe(403);
      expect(saved()).toEqual({ status: "pending", level: null });
      expect((await alwaysApprove("admin@example.test"))?.status).toBe(200);
      expect(saved()).toEqual({ status: "approved", level: "auto" });
    });

    it("refuses an admin of another workspace, whether or not they name the employee's workspace", async () => {
      const f = await fixture();
      const ownWorkspace = await f.setLevel("outsider-admin@example.test", "off", workspaceB);
      const namedWorkspace = await f.setLevel("outsider-admin@example.test", "off", workspaceA);
      const noWorkspace = await f.setLevel("outsider-admin@example.test", "off", null);
      expect(ownWorkspace?.status).toBe(404);
      expect(namedWorkspace?.status).toBe(404);
      expect(noWorkspace?.status).not.toBe(200);
      expect(f.storedLevels()).toEqual([]);
    });

    it("refuses a removed member", async () => {
      const f = await fixture();
      const response = await f.setLevel("removed@example.test", "off");
      expect(response?.status).toBe(404);
      expect(f.storedLevels()).toEqual([]);
    });

    it("refuses a request that carries an unrecognized API credential", async () => {
      const f = await fixture();
      const response = await handleEmployeeTools(new Request(`https://x/api/employee-tools/${f.lead.id}/levels`, {
        method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer not-a-real-key" }, body: JSON.stringify({ capabilityId, level: "off" }),
      }), f.env);
      expect(response?.status).not.toBe(200);
      expect(f.storedLevels()).toEqual([]);
    });
  });

  describe("exchange route", () => {
    it("serves the conversation owner who can still view both employees", async () => {
      const f = await fixture();
      const response = await f.exchange("owner@example.test");
      expect(response?.status).toBe(200);
      expect(await response?.json()).toMatchObject({ delegation: { id: delegationId, target: { employeeId: f.writer.id } }, messages: childMessages });
    });

    it("answers a workspace manager who does not own the parent conversation with the same 404 as a missing delegation", async () => {
      const f = await fixture();
      const manager = await f.exchange("admin@example.test");
      const missing = await f.exchange("owner@example.test", { query: `delegationId=del_${"0".repeat(24)}&conversationId=client-thread` });
      expect(manager?.status).toBe(404);
      expect(missing?.status).toBe(404);
      expect(await manager?.json()).toEqual(await missing?.json());
      expect(f.fetched.filter((entry) => entry.endsWith("/delegation/messages"))).toEqual([]);
    });

    it("answers another member, a non-member of the workspace, a cross-workspace owner and a caller with no workspace 404", async () => {
      const f = await fixture();
      const baseline = await (await f.exchange("owner@example.test", { query: `delegationId=del_${"0".repeat(24)}&conversationId=client-thread` }))?.text();
      const callers = [
        await f.exchange("peer@example.test"),
        await f.exchange("outsider-admin@example.test", { workspace: workspaceB }),
        await f.exchange("outsider-admin@example.test", { workspace: workspaceA }),
        await f.exchange("owner@example.test", { workspace: workspaceB }),
      ];
      for (const response of callers) expect(response?.status).toBe(404);
      expect(await callers[0]?.text()).toBe(baseline);
      expect(await callers[3]?.text()).toBe(baseline);
      expect((await f.exchange("owner@example.test", { workspace: null }))?.status).toBe(404);
      expect(f.fetched.filter((entry) => entry.endsWith("/delegation/messages"))).toEqual([]);
    });

    it("answers a removed member 404 even for their own earlier conversation", async () => {
      const f = await fixture();
      const response = await f.exchange("removed@example.test");
      expect(response?.status).toBe(404);
      expect(f.fetched).toEqual([]);
    });

    it("answers a member who lost view access to the child employee 404 and never reads the child's messages", async () => {
      const f = await fixture();
      const response = await f.exchange("lost@example.test");
      expect(response?.status).toBe(404);
      expect(f.fetched.filter((entry) => entry.endsWith("/delegation/messages"))).toEqual([]);
    });

    it("answers a member who lost view access to the asking employee 404 before reading anything", async () => {
      const f = await fixture();
      await f.d1.database.prepare(`UPDATE employee_access SET level='none' WHERE employee_id=? AND principal_id='lost@example.test'`).bind(f.lead.id).run();
      const response = await f.exchange("lost@example.test");
      expect(response?.status).toBe(404);
      expect(f.fetched).toEqual([]);
    });

    it("answers a non-existent delegation, employee or malformed id with one body", async () => {
      const f = await fixture();
      const responses = [
        await f.exchange("owner@example.test", { query: `delegationId=del_${"1".repeat(24)}&conversationId=client-thread` }),
        await f.exchange("owner@example.test", { query: `delegationId=${delegationId}&conversationId=another-thread` }),
        await f.exchange("owner@example.test", { query: "delegationId=x" }),
        await f.exchange("owner@example.test", { agentId: "agent_missing" }),
      ];
      for (const response of responses) expect(response?.status).toBe(404);
      expect(new Set(await Promise.all(responses.map((response) => response?.text()))).size).toBe(1);
    });
  });
});
