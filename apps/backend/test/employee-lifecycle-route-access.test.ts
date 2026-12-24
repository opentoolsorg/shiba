import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { governanceD1Fixture } from "./fixtures/governance-d1.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { createCustomAgent, getCustomAgentById, setCustomAgentArchived } from "../src/custom-agents-store.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import { enforceEmployeeRouteAccess } from "../src/governance/employee-route-auth.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { handleOrgAgents } from "../src/v1/org-agents.js";
import { resolveOrgForApiRequest } from "../src/org-request-auth.js";
import { resolveUserId } from "../src/request-auth.js";

vi.mock("../src/org-request-auth.js", () => ({ resolveOrgForApiRequest: vi.fn() }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => true),
  resolveUserId: vi.fn(),
  requireSameOriginBrowserMutation: () => null,
}));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn() }));

const owner = "alice@example.test";
const member = "bob@example.test";
const outsider = "mallory@example.test";

async function fixture() {
  const { env, sqlite } = await governanceD1Fixture();
  sqlite.exec(readFileSync(new URL("../migrations/0069_employee_access.sql", import.meta.url), "utf8"));
  const workspace = await createTeamWorkspace(env, owner, { name: "Team" });
  const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, owner, { email: member, role: "member" });
  const joined = await acceptTeamWorkspaceInvitation(env, member, invitation.token);
  const orgId = `team:${workspace.workspaceId}`;
  const employee = await createCustomAgent({ AGENT_AUDIT: env.AGENT_AUDIT! }, orgId, "finance", { name: "Finance", instructions: "Finance tasks", harness: "opencode" });
  const grant = (level: string) => setEmployeeAccess(env, workspace.workspaceId, employee.id, owner, { principalKind: "everyone", principalId: "*", level });
  const as = (actor: string) => {
    vi.mocked(resolveUserId).mockResolvedValue(actor);
    vi.mocked(resolveOrgForApiRequest).mockResolvedValue({ orgId, principal: null, workspace: actor === owner ? workspace.membership : joined.membership } as never);
  };
  const dispatch = async (method: string, path: string, body?: unknown) => {
    const build = () => new Request(`https://app.test${path}`, {
      method,
      headers: { "X-Shiba-Workspace": workspace.workspaceId, origin: "https://app.test", "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const request = build();
    const denied = await enforceEmployeeRouteAccess(build(), env);
    if (denied) return denied;
    if (path.startsWith("/api/v1/org-agents")) {
      return (await handleOrgAgents({ request, env, url: new URL(request.url), principal: { apiKey: false } as never, forward: async () => new Response(null) }))!;
    }
    return (await handleCustomAgents(request, env))!;
  };
  const stored = () => getCustomAgentById(env, orgId, employee.id, { includeArchived: true });
  return { env, employee, grant, as, dispatch, stored, orgId };
}

const prefixes = ["/api/custom-agents", "/api/v1/org-agents"] as const;

describe("employee lifecycle routes require manage access", () => {
  it.each(prefixes)("%s: archive, restore, edit and delete are refused below manage and change nothing", async (prefix) => {
    const { env, employee, grant, as, dispatch, stored, orgId } = await fixture();
    const config = { name: "Renamed", instructions: "Finance tasks", harness: "opencode" };
    for (const [level, status] of [["none", 404], ["view", 403], ["chat", 403]] as const) {
      await grant(level);
      as(member);
      expect((await dispatch("POST", `${prefix}/${employee.id}/archive`)).status).toBe(status);
      expect((await stored())?.archivedAt).toBeUndefined();
      await setCustomAgentArchived(env, orgId, employee.id, true);
      expect((await dispatch("POST", `${prefix}/${employee.id}/restore`)).status).toBe(status);
      expect((await stored())?.archivedAt).toBeDefined();
      await setCustomAgentArchived(env, orgId, employee.id, false);
      expect((await dispatch("PATCH", `${prefix}/${employee.id}`, { config, expectedVersion: 1 })).status).toBe(status);
      expect((await dispatch("DELETE", `${prefix}/${employee.id}`)).status).toBe(status);
      expect(await stored()).toMatchObject({ version: 1, config: { name: "Finance" } });
    }
  });

  it.each([...prefixes, "/api/v1/employees"])("%s: earlier versions are refused below manage", async (prefix) => {
    const { env, employee, grant, as } = await fixture();
    as(member);
    const read = () => enforceEmployeeRouteAccess(new Request(`https://app.test${prefix}/${employee.id}/versions`), env);
    for (const [level, status] of [["none", 404], ["view", 403], ["chat", 403], ["manage", undefined]] as const) {
      await grant(level);
      expect((await read())?.status).toBe(status);
    }
  });

  it.each(prefixes)("%s: a person outside the workspace is refused as if the employee did not exist", async (prefix) => {
    const { env, employee, grant, as, dispatch, stored, orgId } = await fixture();
    await grant("manage");
    await setCustomAgentArchived(env, orgId, employee.id, true);
    as(outsider);
    for (const [method, path] of [["POST", "restore"], ["POST", "archive"], ["DELETE", ""]] as const) {
      expect((await dispatch(method, `${prefix}/${employee.id}${path ? `/${path}` : ""}`)).status).toBe(404);
    }
    expect((await stored())?.archivedAt).toBeDefined();
  });

  it.each(prefixes)("%s: a member with manage access can archive and restore, and the workspace owner always can", async (prefix) => {
    const { employee, grant, as, dispatch, stored } = await fixture();
    await grant("manage");
    as(member);
    expect((await dispatch("POST", `${prefix}/${employee.id}/archive`)).status).toBe(200);
    expect((await stored())?.archivedAt).toBeDefined();
    expect((await dispatch("POST", `${prefix}/${employee.id}/restore`)).status).toBe(200);
    expect((await stored())?.archivedAt).toBeUndefined();
    await grant("view");
    as(owner);
    expect((await dispatch("POST", `${prefix}/${employee.id}/archive`)).status).toBe(200);
    expect((await dispatch("POST", `${prefix}/${employee.id}/restore`)).status).toBe(200);
  });

  it("covers the mobile employee alias the same way", async () => {
    const { employee, grant, as, dispatch } = await fixture();
    as(member);
    for (const [level, status] of [["none", 404], ["view", 403], ["chat", 403]] as const) {
      await grant(level);
      for (const [method, suffix] of [["POST", "/restore"], ["POST", "/archive"], ["DELETE", ""]] as const) {
        expect((await dispatch(method, `/api/v1/employees/${employee.id}${suffix}`)).status).toBe(status);
      }
    }
  });
});
