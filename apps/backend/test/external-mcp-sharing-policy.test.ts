import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleMcp } from "../src/v1/mcp.js";
import type { V1Context } from "../src/v1/context.js";
import type { V1Principal } from "../src/v1-auth.js";
import { updateWorkspaceSharingPolicy } from "../src/governance/governance-store.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test", ADMIN = "admin@example.test", MEMBER = "member@example.test";
const endpoint = "https://mcp.example.com/mcp";
afterEach(() => vi.unstubAllGlobals());

async function fixture() {
  const db = customAgentD1();
  const env = { AGENT_AUDIT: db.database, MCP_TRUSTED_HOSTS: "mcp.example.com" } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Team A" });
  const other = await createTeamWorkspace(env, OWNER, { name: "Team B" });
  for (const [email, role] of [[MEMBER, "member"], [ADMIN, "admin"]] as const) {
    const invite = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email, role });
    await acceptTeamWorkspaceInvitation(env, email, invite.token);
  }
  const as = (principal: string, workspaceId = workspace.workspaceId): V1Principal => ({ principal, orgId: `team:${workspaceId}`, scopes: ["api:read", "api:write"] });
  const api = async (who: V1Principal, path: string, method = "GET", value?: unknown) => {
    const url = new URL(`https://shiba.test/api/v1/mcp/servers${path}`);
    const request = new Request(url, { method, headers: { "content-type": "application/json" }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
    const response = (await handleMcp({ request, env, url, principal: who, forward: async () => new Response() } as V1Context))!;
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const create = (who: V1Principal, visibility?: "private" | "workspace") =>
    api(who, "", "POST", { name: "Fixture", transport: "streamable_http", url: endpoint, credentialRef: null, ...(visibility ? { visibility } : {}) });
  const setPolicy = async (membersCanShare: boolean, workspaceId = workspace.workspaceId) => {
    const current = db.sqlite.prepare("SELECT version FROM workspace_sharing_policy WHERE workspace_id=?").get(workspaceId) as { version: number } | undefined;
    await updateWorkspaceSharingPolicy(env, workspaceId, OWNER, { membersCanShare, expectedVersion: current?.version ?? 0 });
  };
  const servers = () => db.sqlite.prepare("SELECT owner_id, visibility, scope, org_id FROM external_mcp_servers ORDER BY created_at").all();
  return { env, as, api, create, setPolicy, servers, workspaceId: workspace.workspaceId, otherId: other.workspaceId };
}

describe("MCP server sharing follows the workspace policy", () => {
  it("lets a member share by default while the policy is on", async () => {
    const f = await fixture();
    expect(await f.create(f.as(MEMBER))).toMatchObject({ status: 201, body: { server: { visibility: "workspace" } } });
    expect(await f.create(f.as("key-agent"), "workspace")).toMatchObject({ status: 201, body: { server: { visibility: "workspace" } } });
    const own = (await f.create(f.as(MEMBER), "private")).body.server as { id: string };
    expect(await f.api(f.as(MEMBER), `/${own.id}`, "PATCH", { visibility: "workspace" })).toMatchObject({ status: 200, body: { server: { visibility: "workspace" } } });
  });

  it("makes a member's new server private and refuses an explicit workspace request while the policy is off", async () => {
    const f = await fixture();
    await f.setPolicy(false);
    expect(await f.create(f.as(MEMBER))).toMatchObject({ status: 201, body: { server: { visibility: "private" } } });
    const before = f.servers();
    for (const who of [f.as(MEMBER), f.as("key-agent")]) {
      expect(await f.create(who, "workspace")).toEqual({ status: 403, body: { ok: false, error: "workspace_sharing_restricted" } });
    }
    expect(f.servers()).toEqual(before);
  });

  it("refuses a member's change to workspace while off, and keeps items already shared", async () => {
    const f = await fixture();
    const shared = (await f.create(f.as(MEMBER))).body.server as { id: string };
    const own = (await f.create(f.as(MEMBER), "private")).body.server as { id: string };
    await f.setPolicy(false);
    expect(await f.api(f.as(MEMBER), `/${own.id}`, "PATCH", { visibility: "workspace" })).toEqual({ status: 403, body: { ok: false, error: "workspace_sharing_restricted" } });
    expect((await f.api(f.as(MEMBER), `/${own.id}`)).body.server).toMatchObject({ visibility: "private" });
    const listed = (await f.api(f.as(ADMIN), "")).body.servers as Array<{ id: string; visibility: string }>;
    expect(listed).toEqual([expect.objectContaining({ id: shared.id, visibility: "workspace" })]);
    expect(await f.api(f.as(MEMBER), `/${shared.id}`, "PATCH", { visibility: "private" })).toMatchObject({ status: 200, body: { server: { visibility: "private" } } });
  });

  it("leaves owners and admins unaffected, including their default", async () => {
    const f = await fixture();
    await f.setPolicy(false);
    expect(await f.create(f.as(OWNER))).toMatchObject({ status: 201, body: { server: { visibility: "workspace" } } });
    const own = (await f.create(f.as(ADMIN), "private")).body.server as { id: string };
    expect(await f.api(f.as(ADMIN), `/${own.id}`, "PATCH", { visibility: "workspace" })).toMatchObject({ status: 200, body: { server: { visibility: "workspace" } } });
  });

  it("applies only the caller's own workspace policy", async () => {
    const f = await fixture();
    await f.setPolicy(false, f.otherId);
    expect(await f.create(f.as(MEMBER))).toMatchObject({ status: 201, body: { server: { visibility: "workspace" } } });
    await f.setPolicy(false);
    const own = (await f.create(f.as(MEMBER), "private")).body.server as { id: string };
    expect((await f.api(f.as(MEMBER, f.otherId), `/${own.id}`, "PATCH", { visibility: "workspace" })).status).toBe(404);
  });

  it("scopes a verified dashboard workspace selector to that organization", async () => {
    const f = await fixture();
    Object.assign(f.env, { REQUIRE_ACCESS: "1" });
    const dashboard: V1Principal = { principal: "dashboard", orgId: "self-hosted", scopes: ["api:read", "api:write"] };
    const selected = async (email: string, workspaceId: string, method = "GET", value?: unknown) => {
      const url = new URL("https://shiba.test/api/v1/mcp/servers");
      const request = new Request(url, {
        method,
        headers: {
          "content-type": "application/json",
          "CF-Access-Authenticated-User-Email": email,
          "X-Shiba-Workspace": workspaceId,
        },
        ...(value === undefined ? {} : { body: JSON.stringify(value) }),
      });
      const response = (await handleMcp({ request, env: f.env, url, principal: dashboard, forward: async () => new Response() } as V1Context))!;
      return { status: response.status, body: await response.json() as Record<string, unknown> };
    };

    const created = await selected(OWNER, f.workspaceId, "POST", {
      name: "Selected workspace", transport: "streamable_http", url: endpoint, credentialRef: null, visibility: "workspace",
    });
    expect(created.status).toBe(201);
    expect(f.servers()).toEqual([expect.objectContaining({ owner_id: OWNER, visibility: "workspace", scope: "workspace", org_id: `team:${f.workspaceId}` })]);
    const memberRead = await selected(MEMBER, f.workspaceId);
    expect(memberRead.status).toBe(200);
    expect(memberRead.body.servers).toEqual([expect.objectContaining({ canManage: false, visibility: "workspace" })]);
    expect((await selected(MEMBER, f.workspaceId, "POST", {
      name: "Member write", transport: "streamable_http", url: endpoint, credentialRef: null,
    })).status).toBe(403);
    expect((await selected("outsider@example.test", f.workspaceId)).status).toBe(404);
    expect((await selected(MEMBER, f.otherId)).status).toBe(404);
  });
});
