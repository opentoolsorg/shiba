import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleTeamsSync } from "../src/teams-sync-routes.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const tenantId = "self-hosted";
const workspaceId = "ws_0123456789abcdef01234567";
const now = 1_700_000_000_000;
const member = {
  workspaceId,
  userId: "owner@example.com",
  accountId: "native-owner",
  version: 1,
  role: "owner" as const,
};

vi.mock("../src/org-request-auth.js", () => ({
  resolveOrgForApiRequest: async () => ({
    orgId: `team:${workspaceId}`,
    principal: null,
    workspace: member,
  }),
}));
vi.mock("../src/workspace-native-authority.js", async (original) => ({
  ...(await original<typeof import("../src/workspace-native-authority.js")>()),
  resolveWorkspaceNativeMember: async () => member,
}));
vi.mock("../src/workspace-integrations-store.js", async (original) => ({
  ...(await original<typeof import("../src/workspace-integrations-store.js")>()),
  assertWorkspaceMemberCurrent: async () => {},
}));

function fixture() {
  const { database, sqlite } = customAgentD1();
  sqlite
    .prepare(
      "INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private) VALUES (?,?,?,?,?,?,?,?,0)",
    )
    .run("room1", tenantId, workspaceId, "General", "shared", member.userId, now, "channel");
  sqlite
    .prepare(
      "INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at) VALUES (?,?,?,?,?,?, 'human','owner','active','[]',NULL,?)",
    )
    .run(tenantId, workspaceId, "room1", member.userId, "Owner", `human:${member.userId}`, now);
  const env = {
    AGENT_AUDIT: database,
    TEAMS_APP_ID: "00000000-0000-0000-0000-000000000001",
    TEAMS_APP_PASSWORD: "secret",
    TEAMS_APP_TENANT_ID: "00000000-0000-0000-0000-000000000002",
    TEAMS_WORKSPACE_ID: workspaceId,
  } as Env;
  const post = (path: string, body: unknown) =>
    handleTeamsSync(
      new Request(`https://shiba.test${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://shiba.test",
          "X-Shiba-Workspace": workspaceId,
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  return { env, sqlite, post };
}

describe("teams sync connection routes", () => {
  it("uses a non-null auto-link default and preserves a configured setting on reconnect", async () => {
    const f = fixture();
    const first = await f.post("/api/teams/sync/connect", { requestId: "connect1" });
    expect(first?.status).toBe(200);
    expect(f.sqlite.prepare("SELECT auto_link FROM sync_connections").get()!.auto_link).toBe(0);
    expect((await f.post("/api/teams/sync/settings", { autoLink: true }))?.status).toBe(200);
    const reconnect = await f.post("/api/teams/sync/connect", { requestId: "connect2" });
    expect(reconnect?.status).toBe(200);
    expect(f.sqlite.prepare("SELECT auto_link FROM sync_connections").get()!.auto_link).toBe(1);
  });

  it("requires the Microsoft team id and uses it in the Graph subscription resource", async () => {
    const f = fixture();
    expect((await f.post("/api/teams/sync/connect", { requestId: "connect1" }))?.status).toBe(200);
    const missing = await f.post("/api/teams/sync/links", {
      roomId: "room1",
      channelId: "19:channel@thread.tacv2",
      history: false,
    });
    expect(missing?.status).toBe(400);
    expect(await missing?.json()).toMatchObject({ error: "teams_sync_request_invalid" });

    const subscriptionResources: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("login.microsoftonline.com"))
          return Response.json({ access_token: "app-token" });
        if (url === "https://graph.microsoft.com/v1.0/subscriptions") {
          subscriptionResources.push(
            String((JSON.parse(String(init?.body)) as { resource?: string }).resource),
          );
          return Response.json({
            id: "sub1",
            expirationDateTime: new Date(now + 3_000_000).toISOString(),
          });
        }
        if (url.includes("/messages?")) return Response.json({ value: [] });
        return Response.json({ error: "unexpected" }, { status: 404 });
      }),
    );
    try {
      const linked = await f.post("/api/teams/sync/links", {
        roomId: "room1",
        teamId: "00000000-0000-0000-0000-000000000099",
        channelId: "19:channel@thread.tacv2",
        history: false,
      });
      expect(linked?.status).toBe(201);
      expect(
        f.sqlite.prepare("SELECT external_team_id FROM sync_channel_links").get()!.external_team_id,
      ).toBe("00000000-0000-0000-0000-000000000099");
      expect(subscriptionResources).toEqual([
        "/teams/00000000-0000-0000-0000-000000000099/channels/19:channel@thread.tacv2/messages",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects native workspaces outside the configured Teams workspace binding", async () => {
    const f = fixture();
    (f.env as { TEAMS_WORKSPACE_ID?: string }).TEAMS_WORKSPACE_ID = "ws_abcdef0123456789abcdef01";
    const response = await f.post("/api/teams/sync/connect", { requestId: "connect1" });
    expect(response?.status).toBe(403);
    expect(await response?.json()).toMatchObject({
      error: "teams_sync_workspace_binding_mismatch",
    });
  });
});
