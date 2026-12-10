import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { governanceD1Fixture } from "./fixtures/governance-d1.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation, TeamWorkspaceError } from "../src/team-workspaces-store.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { filterEmployeesByAccess, resolveEmployeeAccess, setEmployeeAccess } from "../src/governance/employee-access.js";
import { enforceEmployeeRouteAccess } from "../src/governance/employee-route-auth.js";
import { resolveOrgForApiRequest } from "../src/org-request-auth.js";
import { resolveUserId } from "../src/request-auth.js";

vi.mock("../src/org-request-auth.js", () => ({ resolveOrgForApiRequest: vi.fn() }));
vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(), isAuthorizedRequest: vi.fn(async () => true), resolveUserId: vi.fn() }));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn() }));

const owner = "alice@example.test";
const member = "bob@example.test";

async function fixture() {
  const { env, sqlite, database } = await governanceD1Fixture();
  sqlite.exec(readFileSync(new URL("../migrations/0069_employee_access.sql", import.meta.url), "utf8"));
  const workspace = await createTeamWorkspace(env, owner, { name: "Team" });
  const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, owner, { email: member, role: "member" });
  const joined = await acceptTeamWorkspaceInvitation(env, member, invitation.token);
  const employee = await createCustomAgent({ AGENT_AUDIT: database }, `team:${workspace.workspaceId}`, "finance", { name: "Finance", instructions: "Finance tasks", harness: "opencode" });
  await setEmployeeAccess(env, workspace.workspaceId, employee.id, owner, { principalKind: "everyone", principalId: "*", level: "manage" });
  const asPrincipal = (principal: string) => {
    vi.mocked(resolveUserId).mockResolvedValue(null);
    vi.mocked(resolveOrgForApiRequest).mockResolvedValue({ orgId: employee.orgId, principal: { principal, orgId: employee.orgId, scopes: ["api:read", "api:write"] } });
  };
  const asMember = () => {
    vi.mocked(resolveUserId).mockResolvedValue(member);
    vi.mocked(resolveOrgForApiRequest).mockResolvedValue({ orgId: employee.orgId, principal: null, workspace: joined.membership });
  };
  const check = (method: string, path: string) => enforceEmployeeRouteAccess(new Request(`https://app.test${path}`, { method }), env);
  return { env, workspaceId: workspace.workspaceId, employee, asPrincipal, asMember, check };
}

describe("a principal that is not an email address on a team workspace", () => {
  it.each(["automation:key", "svc-account", "not an email"])("is refused as having no access, never a thrown error (%j)", async (principal) => {
    const f = await fixture();
    f.asPrincipal(principal);
    expect(await resolveEmployeeAccess(f.env, f.workspaceId, f.employee.id, principal)).toBe("none");
    expect(await filterEmployeesByAccess(f.env, { workspaceId: f.workspaceId, userId: principal }, [f.employee], "view", (item) => item.id)).toEqual([]);
    for (const [method, path] of [
      ["GET", `/api/custom-agents/${f.employee.id}`],
      ["PATCH", `/api/custom-agents/${f.employee.id}`],
      ["POST", `/api/custom-agents/${f.employee.id}/restore`],
      ["DELETE", `/api/custom-agents/${f.employee.id}`],
      ["GET", `/api/v1/employees/${f.employee.id}`],
      ["POST", `/api/v1/employees/${f.employee.id}/archive`],
      ["GET", `/api/v1/org-agents/${f.employee.id}/runtime/state`],
      ["POST", `/api/v1/org-agents/${f.employee.id}/runtime/recover`],
    ] as const) {
      const response = await f.check(method, path);
      expect(response?.status, `${method} ${path}`).toBe(404);
      expect(await response?.json()).toEqual({ error: "Not found." });
    }
  });

  it("does not change what a real member or the workspace owner can do", async () => {
    const f = await fixture();
    f.asMember();
    expect(await f.check("POST", `/api/custom-agents/${f.employee.id}/restore`)).toBeNull();
    expect(await resolveEmployeeAccess(f.env, f.workspaceId, f.employee.id, owner)).toBe("manage");
    expect(await resolveEmployeeAccess(f.env, f.workspaceId, f.employee.id, member)).toBe("manage");
  });

  it("does not turn a storage failure into a membership denial", async () => {
    const f = await fixture();
    const failure = new TeamWorkspaceError("Workspace storage is unavailable.", 503);
    vi.spyOn(f.env.AGENT_AUDIT, "prepare").mockImplementationOnce(() => { throw failure; });
    await expect(resolveEmployeeAccess(f.env, f.workspaceId, f.employee.id, member)).rejects.toBe(failure);
  });
});
