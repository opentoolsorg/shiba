import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { collaborationEmployeeOrgId, type CollaborationScope } from "../src/collaboration-store.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import type { Env } from "../src/env.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const state = vi.hoisted(() => ({ userId: "owner@example.test" }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(async () => state.userId),
}));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(async () => ({ fetch: async () => Response.json({ approvals: [], decided: [] }) })) }));

const owner = "owner@example.test";
const member = "member@example.test";
const outsider = "outsider@example.test";

beforeEach(() => { state.userId = owner; });

async function fixture() {
  const { database, sqlite } = customAgentD1();
  sqlite.exec(readFileSync(new URL("../migrations/0069_employee_access.sql", import.meta.url), "utf8"));
  const env = { AGENT_AUDIT: database } as unknown as Env;
  const workspace = await createTeamWorkspace(env, owner, { name: "Product team" });
  const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, owner, { email: member, role: "member" });
  await acceptTeamWorkspaceInvitation(env, member, invitation.token);
  const scope: CollaborationScope = { tenantId: "self-hosted", workspaceId: workspace.workspaceId, userId: owner };
  const employee = await createCustomAgent(env, collaborationEmployeeOrgId(scope), "writer", { name: "Team Writer", instructions: "Draft a reviewed summary.", harness: "opencode" });
  const grant = (level: string) => setEmployeeAccess(env, workspace.workspaceId, employee.id, owner, { principalKind: "everyone", principalId: "*", level });
  const send = (path: string, method = "GET", body?: unknown) => handleCollaboration(new Request(`https://worker.test/api/collaboration${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(method === "GET" ? {} : { Origin: "https://worker.test" }), "X-Shiba-Workspace": workspace.workspaceId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env);
  const createRoom = async () => {
    const response = await send("/rooms", "POST", { title: "Release team", visibility: "shared" });
    return ((await response!.json()) as { room: { roomId: string } }).room.roomId;
  };
  const agentRows = (roomId: string) => sqlite.prepare("SELECT actor_id FROM collaboration_memberships WHERE room_id=? AND actor_kind='agent'").all(roomId);
  const add = (roomId: string) => send(`/rooms/${roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version });
  const listEmployees = async () => {
    const response = await handleCustomAgents(new Request("https://worker.test/api/custom-agents", { headers: { "X-Shiba-Workspace": workspace.workspaceId } }), env);
    return (await response!.json()) as { agents: Array<{ id: string; access?: string }> };
  };
  return { env, workspace, employee, grant, send, createRoom, agentRows, add, listEmployees };
}

describe("adding an employee to a room needs chat access to that employee", () => {
  it.each([["none", 404], ["view", 403]] as const)("refuses a room owner who has only %s access, and adds nothing", async (level, status) => {
    const f = await fixture();
    state.userId = member;
    const roomId = await f.createRoom();
    await f.grant(level);
    const response = await f.add(roomId);
    expect(response?.status).toBe(status);
    expect(f.agentRows(roomId)).toEqual([]);
  });

  it("answers an employee the member cannot see exactly like a profile that does not exist", async () => {
    const f = await fixture();
    state.userId = member;
    const roomId = await f.createRoom();
    await f.grant("none");
    const hidden = await f.add(roomId);
    const missing = await f.send(`/rooms/${roomId}/agents`, "POST", { profileId: "cag-000000000000000000000000", profileVersion: 1 });
    expect(hidden?.status).toBe(404);
    expect(await hidden?.json()).toEqual(await missing?.json());
  });

  it("adds the employee once the member has chat access", async () => {
    const f = await fixture();
    state.userId = member;
    const roomId = await f.createRoom();
    await f.grant("chat");
    expect((await f.add(roomId))?.status).toBe(201);
    expect(f.agentRows(roomId)).toEqual([{ actor_id: `agent:${f.employee.id}` }]);
  });

  it("lets a workspace owner add an employee they have not been granted, and an employee with no grants", async () => {
    const f = await fixture();
    const roomId = await f.createRoom();
    await f.grant("none");
    expect((await f.add(roomId))?.status).toBe(201);
  });

  it("refuses a person outside the workspace before any employee is considered", async () => {
    const f = await fixture();
    const roomId = await f.createRoom();
    await f.grant("manage");
    state.userId = outsider;
    expect([403, 404]).toContain((await f.add(roomId))?.status);
    expect(f.agentRows(roomId)).toEqual([]);
  });

  it("tells the picker the caller's access level for each employee, and omits an employee they cannot see", async () => {
    const f = await fixture();
    state.userId = member;
    await f.grant("none");
    expect((await f.listEmployees()).agents).toEqual([]);
    for (const level of ["view", "chat", "manage"]) {
      await f.grant(level);
      expect((await f.listEmployees()).agents.map((agent) => [agent.id, agent.access])).toEqual([[f.employee.id, level]]);
    }
    state.userId = owner;
    await f.grant("view");
    expect((await f.listEmployees()).agents.map((agent) => agent.access)).toEqual(["manage"]);
  });
});
