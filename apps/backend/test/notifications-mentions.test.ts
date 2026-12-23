import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addCollaborationMember,
  createCollaborationRoom,
  ensureCollaborationSchema,
  removeCollaborationMember,
} from "../src/collaboration-store.js";
import { createChannel, ensureCollabV2Migrated } from "../src/collaboration-v2-store.js";
import { handleCollaboration } from "../src/collaboration-routes.js";
import { handleNotifications } from "../src/notifications/notifications-routes.js";
import { handleCollaborationMentions, parseCollaborationMentions } from "../src/collaboration-mentions.js";
import { acceptTeamWorkspaceInvitation, changeTeamWorkspaceMember, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import type { Env } from "../src/env.js";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "../src/collaboration-store.js";
import { applyCollabV2Migrations } from "./fixtures/collab-v2-migrations.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { countD1Trips } from "./fixtures/d1-trips.js";

const authState = vi.hoisted(() => ({ userId: "owner@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  resolveRequestIdentity: async () => ({ authorized: authState.authorized, userId: authState.userId }), isAuthorizedRequest: vi.fn(async () => authState.authorized),
  resolveUserId: vi.fn(async () => authState.userId),
}));

beforeEach(() => {
  authState.userId = "owner@example.test";
  authState.authorized = true;
});

describe("mentions and notifications", () => {
  it("parses user and agent mentions", () => {
    const parsed = parseCollaborationMentions("hi @user:peer@example.test and @agent:planner_bot");
    expect(parsed.users).toEqual(["peer@example.test"]);
    expect(parsed.agents).toEqual(["planner_bot"]);
  });

  it("does not send private mention text to outsiders or removed room members", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    await ensureCollaborationSchema(env);
    applyCollabV2Migrations(sqlite);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: authState.userId };
    const room = await createCollaborationRoom(env, scope, { roomId: `room_${"c".repeat(24)}`, title: "Private", visibility: "private", createdAt: 1 });
    for (const userId of ["active@example.test", "removed@example.test"]) {
      await addCollaborationMember(env, scope, room.roomId, { userId, actorId: `human:${userId}`, displayName: userId, kind: "human", createdAt: 1 });
    }
    await removeCollaborationMember(env, scope, room.roomId, "human:removed@example.test", 2);
    const post = await handleCollaboration(new Request(`https://worker.test/api/collaboration/rooms/${room.roomId}/messages`, {
      method: "POST", headers: { "content-type": "application/json", origin: "https://worker.test" },
      body: JSON.stringify({ body: "Private text @user:active@example.test @user:removed@example.test @user:outsider@example.test" }),
    }), env);
    expect(post?.status).toBe(201);
    const notifications = sqlite.prepare("SELECT user_id FROM workspace_notifications WHERE kind='mention'").all();
    expect(notifications).toEqual([{ user_id: "active@example.test" }]);
  });

  it("does not notify a former workspace member with a retained room membership", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    const workspace = await createTeamWorkspace(env, authState.userId, { name: "Private team" });
    const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, authState.userId, { email: "former@example.test", role: "member" });
    await acceptTeamWorkspaceInvitation(env, "former@example.test", invitation.token);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: workspace.workspaceId, userId: authState.userId };
    const room = await createCollaborationRoom(env, scope, { roomId: `room_${"d".repeat(24)}`, title: "Private", visibility: "private", createdAt: 1 });
    await addCollaborationMember(env, scope, room.roomId, { userId: "former@example.test", actorId: "human:former@example.test", displayName: "Former", kind: "human", createdAt: 1 });
    await changeTeamWorkspaceMember(env, workspace.workspaceId, authState.userId, "former@example.test", { remove: true, expectedVersion: 1 });
    await handleCollaborationMentions(env, scope, { roomId: room.roomId, messageId: "message-private", body: "Private text @user:former@example.test", now: 3 });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM workspace_notifications WHERE user_id='former@example.test'").get()?.count).toBe(0);
  });

  it("creates mention notifications and agent mention handoffs in channels", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    await ensureCollaborationSchema(env);
    applyCollabV2Migrations(sqlite);
    const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: authState.userId };
    const channel = await createChannel(env, scope, { roomId: "chn_mentions", title: "Mentions", createdAt: 1 });
    await addCollaborationMember(env, scope, channel.roomId, {
      userId: "peer@example.test",
      displayName: "peer",
      actorId: "human:peer@example.test",
      kind: "human",
      createdAt: 1,
    });
    await addCollaborationMember(env, scope, channel.roomId, {
      userId: scope.userId,
      displayName: "Planner",
      actorId: "agent:planner_bot",
      kind: "agent",
      profileVersion: 1,
      createdAt: 1,
    });
    const post = await handleCollaboration(
      new Request(`https://worker.test/api/collaboration/rooms/${channel.roomId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://worker.test" },
        body: JSON.stringify({ body: "Please review @user:peer@example.test and @user:peer@example.test with @agent:planner_bot and @agent:planner_bot" }),
      }),
      env,
    );
    expect(post?.status).toBe(201);
    authState.userId = "peer@example.test";
    const listed = await handleNotifications(
      new Request("https://worker.test/api/workspace-notifications"),
      env,
    );
    const body = await listed!.json() as { notifications: Array<{ kind: string }> };
    expect(body.notifications.filter((item) => item.kind === "mention")).toHaveLength(1);
    expect(body.notifications.some((item) => item.kind === "needs_you")).toBe(false);
    const handoffCount = sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_handoffs").get() as { count: number };
    expect(handoffCount.count).toBe(1);
  });

  it("checks the chat tables once per database, and again while they are missing", async () => {
    const env = { AGENT_AUDIT: customAgentD1().database } as unknown as Env;
    const trips = countD1Trips(env);
    const list = () => handleNotifications(new Request("https://worker.test/api/workspace-notifications"), env);
    expect((await list())?.status).toBe(200);
    expect(trips()).toBe(2);
    expect((await list())?.status).toBe(200);
    expect(trips()).toBe(3);

    const { database, sqlite } = customAgentD1({ bare: true });
    const late = { AGENT_AUDIT: database } as unknown as Env;
    await expect(ensureCollabV2Migrated(late)).rejects.toThrow("not migrated");
    sqlite.exec("CREATE TABLE collaboration_task_threads(id TEXT); CREATE TABLE collaboration_room_archives(id TEXT)");
    await expect(ensureCollabV2Migrated(late)).resolves.toBeUndefined();
  });

  it("saves a member's own check-in times and keeps the weekly digest and assumption to owners and admins", async () => {
    const { database } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    const put = (path: string, body: unknown, workspaceId?: string) => handleNotifications(new Request(`https://worker.test/api/workspace-notifications/${path}`, {
      method: "PUT",
      headers: { "content-type": "application/json", origin: "https://worker.test", ...(workspaceId ? { "X-Shiba-Workspace": workspaceId } : {}) },
      body: JSON.stringify(body),
    }), env);
    const saved = await put("checkins", { enabled: true, times: ["15:00", "08:30"], timeZone: "Europe/Berlin", weeklyDigest: true });
    expect(saved?.status).toBe(200);
    expect(await saved?.json()).toMatchObject({ available: false, canEditWorkspace: true, prefs: { enabled: true, times: ["08:30", "15:00"], timeZone: "Europe/Berlin", weeklyDigest: true } });
    expect((await put("checkins", { times: ["09:07"] }))?.status).toBe(400);
    expect(await (await put("checkins/workspace", { minutesSavedPerRun: 40 }))?.json()).toMatchObject({ workspace: { minutesSavedPerRun: 40, isDefault: false } });

    const workspace = await createTeamWorkspace(env, authState.userId, { name: "Check-in team" });
    const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, authState.userId, { email: "member@example.test", role: "member" });
    await acceptTeamWorkspaceInvitation(env, "member@example.test", invitation.token);
    authState.userId = "member@example.test";
    expect((await put("checkins", { enabled: true }, workspace.workspaceId))?.status).toBe(200);
    expect((await put("checkins", { weeklyDigest: true }, workspace.workspaceId))?.status).toBe(403);
    expect((await put("checkins/workspace", { minutesSavedPerRun: 40 }, workspace.workspaceId))?.status).toBe(403);
  });
});
