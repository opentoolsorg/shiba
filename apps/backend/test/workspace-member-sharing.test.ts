import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleGovernance } from "../src/governance-routes.js";
import { handleV1 } from "../src/v1-routes.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const actor = vi.hoisted(() => ({ email: "owner@example.test" }));
vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true, resolveUserId: async () => actor.email,
}));
beforeEach(() => { actor.email = "owner@example.test"; });

async function fixture() {
  const db = customAgentD1();
  const env = { AGENT_AUDIT: db.database, BETTER_AUTH_SECRET: "s".repeat(32) } as unknown as Env;
  const workspace = await createTeamWorkspace(env, actor.email, { name: "Team A" });
  const other = await createTeamWorkspace(env, "other-owner@example.test", { name: "Team B" });
  for (const [email, role] of [["member@example.test", "member"], ["admin@example.test", "admin"]] as const) {
    const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, actor.email, { email, role });
    await acceptTeamWorkspaceInvitation(env, email, invite.token);
  }
  const request = (path: string, method = "GET", body?: unknown, workspaceId = workspace.workspaceId) => new Request(`https://shiba.test${path}`, {
    method, headers: { Origin: "https://shiba.test", "Content-Type": "application/json", "X-Shiba-Workspace": workspaceId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const policy = (method = "GET", body?: unknown, workspaceId = workspace.workspaceId) =>
    handleGovernance(request(`/api/governance/${workspaceId}/policy`, method, body, workspaceId), env);
  const seedSkill = (ownerId: string, scope: "personal" | "workspace") => {
    const id = `skill-${ownerId.split("@")[0]}-${scope}`;
    db.sqlite.prepare(`INSERT INTO org_extension_skills (id, org_id, owner_id, workspace_id, scope, name, description, instructions, enabled, version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'Seeded', 'Summary', 'Instructions', 0, 1, 1, 1)`).run(id, `team:${workspace.workspaceId}`, ownerId, `team:${workspace.workspaceId}`, scope);
    return id;
  };
  const rows = () => db.sqlite.prepare("SELECT id, owner_id, scope FROM org_extension_skills ORDER BY id").all();
  return { ...db, env, request, policy, seedSkill, rows, workspaceId: workspace.workspaceId, otherId: other.workspaceId };
}

async function turnOff(f: Awaited<ReturnType<typeof fixture>>) {
  const current = await (await f.policy())!.json() as { policy: { version: number } };
  const response = await f.policy("PATCH", { expectedVersion: current.policy.version, membersCanShare: false });
  expect(response?.status).toBe(200);
}

describe("members can share policy", () => {
  it("defaults on, lets only owners and admins change it, and reports who can manage", async () => {
    const f = await fixture();
    const initial = await (await f.policy())!.json() as { policy: { membersCanShare: boolean; version: number }; canManage: boolean };
    expect(initial).toMatchObject({ policy: { membersCanShare: true }, canManage: true });

    actor.email = "member@example.test";
    expect(await (await f.policy())!.json()).toMatchObject({ policy: { membersCanShare: true }, canManage: false });
    const denied = await f.policy("PATCH", { expectedVersion: initial.policy.version, membersCanShare: false });
    expect(denied?.status).toBe(403);

    actor.email = "admin@example.test";
    const changed = await f.policy("PATCH", { expectedVersion: initial.policy.version, membersCanShare: false });
    expect(await changed!.json()).toMatchObject({ policy: { membersCanShare: false, publicLinksAllowed: true, guestInvitesAllowed: true }, canManage: true });

    actor.email = "member@example.test";
    expect(await (await f.policy())!.json()).toMatchObject({ policy: { membersCanShare: false }, canManage: false });
  });

  it("denies reading or changing another workspace's policy", async () => {
    const f = await fixture();
    expect((await f.policy("GET", undefined, f.otherId))?.status).toBe(404);
    expect((await f.policy("PATCH", { expectedVersion: 0, membersCanShare: false }, f.otherId))?.status).toBe(403);
    actor.email = "other-owner@example.test";
    expect(await (await f.policy("GET", undefined, f.otherId))!.json()).toMatchObject({ policy: { membersCanShare: true } });
  });

  it("refuses a member's workspace share when off and writes nothing", async () => {
    const f = await fixture();
    await turnOff(f);
    const own = f.seedSkill("member@example.test", "personal");
    const before = f.rows();
    actor.email = "member@example.test";
    const moved = await handleV1(f.request(`/api/v1/extensions/skills/${own}/scope`, "POST", { to: "workspace" }), f.env);
    expect(moved?.status).toBe(403);
    const created = await handleV1(f.request("/api/v1/extensions/skills", "POST", { name: "Shared", description: "Summary", instructions: "Body", scope: "workspace" }), f.env);
    expect(created?.status).toBe(403);
    expect(f.rows()).toEqual(before);
  });

  it("keeps owners and admins able to share when members cannot", async () => {
    const f = await fixture();
    await turnOff(f);
    const own = f.seedSkill("admin@example.test", "personal");
    actor.email = "admin@example.test";
    const moved = await handleV1(f.request(`/api/v1/extensions/skills/${own}/scope`, "POST", { to: "workspace" }), f.env);
    expect(moved?.status).toBe(200);
    const created = await handleV1(f.request("/api/v1/extensions/skills", "POST", { name: "Shared", description: "Summary", instructions: "Body", scope: "workspace" }), f.env);
    expect(created?.status).toBe(201);
    expect(f.rows()).toEqual(expect.arrayContaining([expect.objectContaining({ id: own, scope: "workspace" })]));
  });
});
