import { afterEach, describe, expect, it, vi } from "vitest";
import { createCustomAgent, setCustomAgentArchived } from "../src/custom-agents-store.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import type { Env } from "../src/env.js";
import { archiveExtensionSkill, createExtensionSkill } from "../src/extension-skills-store.js";
import { listArchivedCenter } from "../src/governance/archived-center.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import { handleGovernance } from "../src/governance-routes.js";
import { archiveTeamWorkTask, createTeamWorkTask } from "../src/team-work-tasks-store.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { handleV1 } from "../src/v1-routes.js";
import { governanceD1Fixture } from "./fixtures/governance-d1.js";

const actor = vi.hoisted(() => ({ email: "" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => actor.email,
}));
afterEach(() => vi.restoreAllMocks());

describe("archived center migration schema", () => {
  it("lists archived agents and tasks from the member's workspace using the migrated table", async () => {
    const { env, sqlite } = await governanceD1Fixture();
    try {
      const owner = "owner@example.test";
      const workspace = await createTeamWorkspace(env, owner, { name: "Design" }, 1);
      const insert = sqlite.prepare(`INSERT INTO org_custom_agents
        (id,org_id,slug,version,config_json,created_at,updated_at,archived_at,deleted_at)
        VALUES (?,?,?,1,?,1,1,?,?)`);
      const config = JSON.stringify({ name: "Researcher", instructions: "Research", harness: "codex" });
      insert.run("archived", `team:${workspace.workspaceId}`, "archived", config, 20, null);
      insert.run("active", `team:${workspace.workspaceId}`, "active", config, null, null);
      insert.run("deleted", `team:${workspace.workspaceId}`, "deleted", config, 30, 40);
      insert.run("other", "team:ws_aaaaaaaaaaaaaaaaaaaaaaaa", "other", config, 50, null);

      const kept = await createTeamWorkTask(env, workspace.workspaceId, owner, "Old task", 5);
      await archiveTeamWorkTask(env, workspace.workspaceId, kept.taskId, owner, 10);
      await createTeamWorkTask(env, workspace.workspaceId, owner, "Open task", 6);
      const proposal = await createTeamWorkTask(env, workspace.workspaceId, "agent:writer", "Dismissed idea", 7, "proposed", { reason: "Maybe" });
      await archiveTeamWorkTask(env, workspace.workspaceId, proposal.taskId, owner, 11);

      await expect(listArchivedCenter(env, workspace.workspaceId, owner)).resolves.toEqual({
        incomplete: false,
        items: [
          { resourceKind: "custom_agent", resourceId: "archived", title: "Researcher", archivedAt: 20, restoreSupported: true },
          { resourceKind: "task", resourceId: kept.taskId, title: "Old task", archivedAt: 10, restoreSupported: false },
        ],
      });
    } finally {
      sqlite.close();
    }
  });
});

describe("archived page of a team", () => {
  const OWNER = "owner@example.test", ADMIN = "admin@example.test", MEMBER = "member@example.test";
  type ArchivedList = { items: { title: string; restoreSupported: boolean }[]; incomplete: boolean };

  async function team() {
    const { env, sqlite } = await governanceD1Fixture();
    const { workspaceId, membership } = await createTeamWorkspace(env, OWNER, { name: "Design" }, 1);
    const orgId = `team:${workspaceId}`;
    const join = async (email: string, role: "admin" | "member") => {
      const invitation = await createTeamWorkspaceInvitation(env, workspaceId, OWNER, { email, role });
      return (await acceptTeamWorkspaceInvitation(env, email, invitation.token)).membership;
    };
    const admin = await join(ADMIN, "admin");
    await join(MEMBER, "member");
    const send = (path: string, init: RequestInit = {}) => new Request(`https://x${path}`, {
      ...init, headers: { origin: "https://x", "X-Shiba-Workspace": workspaceId, ...init.headers },
    });
    const list = async (email: string) => {
      actor.email = email;
      const response = await handleGovernance(send(`/api/governance/${workspaceId}/archived`), env);
      expect(response?.status).toBe(200);
      return await response!.json() as ArchivedList;
    };
    const archivedSkill = async (role: "owner" | "admin", name: string, scope: "personal" | "workspace") => {
      const userId = role === "owner" ? OWNER : ADMIN;
      const teamGrant = { workspaceId, userId, role, version: (role === "owner" ? membership : admin).version };
      const id = await createExtensionSkill(env, orgId, userId, { name, description: "How", instructions: "Steps", workspaceId: orgId, scope }, 1, { teamGrant });
      expect(await archiveExtensionSkill(env, orgId, userId, id, 5, { teamGrant })).toEqual({ ok: true });
      return id;
    };
    return { env: env as Env & { AGENT_AUDIT: D1Database }, sqlite, workspaceId, orgId, send, list, archivedSkill };
  }
  const shown = ({ items }: ArchivedList) => items.map(({ title, restoreSupported }) => [title, restoreSupported]);

  it("shows shared skills to everyone and a personal skill only to its owner, and restores one", async () => {
    const { env, send, list, archivedSkill } = await team();
    const shared = await archivedSkill("owner", "Shared", "workspace");
    await archivedSkill("admin", "Private to admin", "personal");

    expect(shown(await list(OWNER))).toEqual([["Shared", true]]);
    expect(shown(await list(ADMIN)).sort()).toEqual([["Private to admin", true], ["Shared", true]]);
    // Only an owner or admin can change the skills of a team.
    expect(shown(await list(MEMBER))).toEqual([["Shared", false]]);

    actor.email = OWNER;
    expect((await handleV1(send(`/api/v1/extensions/skills/${shared}/restore`, { method: "POST" }), env))?.status).toBe(200);
    expect(shown(await list(OWNER))).toEqual([]);
  });

  it("hides an employee without access and offers a restore only to a person who manages it", async () => {
    const { env, workspaceId, orgId, send, list } = await team();
    const { id } = await createCustomAgent(env, orgId, "finance", { name: "Finance", instructions: "Count." });
    const seenWith = async (level: string) => {
      await setCustomAgentArchived(env, orgId, id, false);
      await setEmployeeAccess(env, workspaceId, id, OWNER, { principalKind: "everyone", level });
      await setCustomAgentArchived(env, orgId, id, true);
      return shown(await list(MEMBER));
    };
    expect(await seenWith("none")).toEqual([]);
    expect(await seenWith("chat")).toEqual([["Finance", false]]);
    expect(await seenWith("manage")).toEqual([["Finance", true]]);
    expect(shown(await list(OWNER))).toEqual([["Finance", true]]);

    const restored = await handleCustomAgents(send(`/api/custom-agents/${id}/restore`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), env);
    expect(restored?.status).toBe(200);
    expect(shown(await list(OWNER))).toEqual([]);
  });

  it("says that the list is not complete, and logs the source, when one source fails", async () => {
    const { env, sqlite, orgId, list } = await team();
    const { id } = await createCustomAgent(env, orgId, "finance", { name: "Finance", instructions: "Count." });
    await setCustomAgentArchived(env, orgId, id, true);
    sqlite.exec("DROP TABLE org_extension_skills");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await list(OWNER);

    expect(result.incomplete).toBe(true);
    expect(shown(result)).toEqual([["Finance", true]]);
    expect(logged).toHaveBeenCalledExactlyOnceWith("Archived skills could not be read", expect.stringContaining("org_extension_skills"));
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/owner@example|Finance/);
  });
});
