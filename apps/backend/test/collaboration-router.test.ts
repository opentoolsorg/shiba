import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCollaborationMember, COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID, collaborationEmployeeOrgId, createCollaborationRoom, ensureCollaborationSchema } from "../src/collaboration-store.js";
import { createCustomAgent, deleteCustomAgent, getCustomAgentBySlug, setCustomAgentArchived } from "../src/custom-agents-store.js";
import { handlePrimaryBot } from "../src/collaboration-primary-bot-routes.js";
import { routeUnaddressedMessage, setWorkspacePrimaryBot } from "../src/collaboration-router.js";
import { resolvePrimary } from "../src/collaboration-router-rank.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import type { Env } from "../src/env.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const authState = vi.hoisted(() => ({ userId: "owner@example.test", authorized: true }));
vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => authState.authorized),
  resolveUserId: vi.fn(async () => authState.userId),
  requireJsonContentType: (request: Request) => {
    const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    return type === "application/json" ? null : Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  },
  requireSameOriginBrowserMutation: (request: Request) => {
    if (request.method === "GET") return null;
    const url = new URL(request.url);
    return request.headers.get("origin") === url.origin ? null : Response.json({ error: "Same-origin request required." }, { status: 403 });
  },
}));

beforeEach(() => {
  authState.userId = "owner@example.test";
  authState.authorized = true;
});

const OWNER = "owner@example.test";

async function roomWithBots() {
  const { database, sqlite } = customAgentD1();
  const env = { AGENT_AUDIT: database } as unknown as Env;
  await ensureCollaborationSchema(env);
  const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: COLLAB_WORKSPACE_ID, userId: OWNER };
  const room = await createCollaborationRoom(env, scope, { roomId: "room_route", title: "QA", visibility: "private", createdAt: 1 });
  const orgId = collaborationEmployeeOrgId(scope);
  const bots = [
    { slug: "shiba", name: "Shiba", instructions: "Routes work to the right bot", toolScopes: ["routing"] },
    { slug: "fixer", name: "Fixer", instructions: "Edits repository files", toolScopes: ["repo edits"] },
    { slug: "reviewer", name: "Reviewer", instructions: "Reviews pull requests", toolScopes: ["pull requests"] },
  ];
  for (const bot of bots) {
    await createCustomAgent(env, orgId, bot.slug, { name: bot.name, instructions: bot.instructions, harness: "opencode", toolScopes: bot.toolScopes });
    expect(await addCollaborationMember(env, scope, room.roomId, {
      userId: OWNER,
      displayName: bot.name,
      actorId: `agent:${bot.slug}`,
      kind: "agent",
      profileVersion: 1,
      createdAt: 2,
    })).toBe(true);
  }
  await setWorkspacePrimaryBot(env, scope, "agent:shiba", 3);
  return { env, sqlite, scope, roomId: room.roomId };
}

describe("collaboration router", () => {
  it("stays silent when the message names an agent", async () => {
    const { env, sqlite, scope, roomId } = await roomWithBots();
    const routed = await routeUnaddressedMessage(env, scope, {
      roomId,
      messageId: "msg_mentioned",
      body: "@agent:fixer please fix the readme typo in the repo",
      now: 10,
    });
    expect(routed).toEqual({ action: "silent", handoffs: [], startedRun: false });
    const decisions = sqlite.prepare("SELECT COUNT(*) AS n FROM collaboration_router_decisions").get() as { n: number };
    expect(decisions.n).toBe(0);
  });

  it("creates one handoff when the margin is confident and does not start a run", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("classify must stay off");
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { env, sqlite, scope, roomId } = await roomWithBots();
      const routed = await routeUnaddressedMessage(env, scope, {
        roomId,
        messageId: "msg_readme",
        body: "please fix the readme typo in the repo",
        now: 20,
      });
      expect(routed.startedRun).toBe(false);
      expect(routed.action).toBe("handoff");
      expect(routed.handoffs).toHaveLength(1);
      expect(routed.handoffs[0]?.runId ?? null).toBeNull();
      const cards = sqlite.prepare("SELECT body, payload_json FROM collaboration_messages WHERE message_kind='handoff'").all() as { body: string; payload_json: string }[];
      expect(cards).toHaveLength(1);
      expect(cards[0]?.body).toContain("Shiba → Fixer");
      expect(cards[0]?.body).toContain("because");
      expect(cards[0]?.body).toContain("repo edits");
      const child = sqlite.prepare("SELECT child_thread_root_id FROM collaboration_handoff_returns WHERE handoff_id=?").get(routed.handoffs[0]?.handoffId ?? "") as { child_thread_root_id: string };
      expect(JSON.parse(cards[0]?.payload_json ?? "{}")).toMatchObject({
        handoffId: routed.handoffs[0]?.handoffId,
        childThreadRootId: child.child_thread_root_id,
      });
      const runs = sqlite.prepare("SELECT COUNT(*) AS n FROM collaboration_handoffs WHERE run_id IS NOT NULL").get() as { n: number };
      expect(runs.n).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("posts one question card with at most four options when it is unsure", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("classify must stay off");
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { env, sqlite, scope, roomId } = await roomWithBots();
      const routed = await routeUnaddressedMessage(env, scope, {
        roomId,
        messageId: "msg_vague",
        body: "hello there",
        now: 30,
      });
      expect(routed.action).toBe("question");
      expect(routed.handoffs).toHaveLength(0);
      expect(routed.startedRun).toBe(false);
      const cards = sqlite.prepare("SELECT body FROM collaboration_messages WHERE message_kind='question_card'").all() as { body: string }[];
      expect(cards).toHaveLength(1);
      const card = cards[0];
      if (!card) throw new Error("missing question card");
      const options = card.body.split("\n").slice(1);
      expect(options.length).toBeLessThanOrEqual(4);
      expect(options).toContain("I'll handle it");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lets workspace admins set the primary bot and refuses members", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    const workspace = await createTeamWorkspace(env, OWNER, { name: "Bots" });
    const fixer = await createCustomAgent(env, collaborationEmployeeOrgId(workspace), "fixer", {
      name: "Fixer", instructions: "Fix repository issues", harness: "opencode",
    });
    sqlite.prepare(
      `INSERT INTO team_workspace_memberships (tenant_id, workspace_id, user_id, role, status, version, joined_at)
       VALUES (?, ?, 'member@example.test', 'member', 'active', 1, 1)`,
    ).run(COLLAB_TENANT_ID, workspace.workspaceId);
    const put = await handlePrimaryBot(new Request(`https://worker.test/api/workspaces/${workspace.workspaceId}/primary-bot`, {
      method: "PUT",
      headers: { origin: "https://worker.test", "content-type": "application/json" },
      body: JSON.stringify({ actorId: "agent:fixer" }),
    }), env);
    expect(put?.status).toBe(200);
    expect(await put?.json()).toMatchObject({ actorId: `agent:${fixer.id}`, source: "saved" });
    authState.userId = "member@example.test";
    const denied = await handlePrimaryBot(new Request(`https://worker.test/api/workspaces/${workspace.workspaceId}/primary-bot`), env);
    expect(denied?.status).toBe(403);
  });

  it("rejects missing, foreign, archived and deleted primary bot profiles without changing the saved bot", async () => {
    const { database, sqlite } = customAgentD1();
    const env = { AGENT_AUDIT: database } as unknown as Env;
    const workspace = await createTeamWorkspace(env, OWNER, { name: "Bots" });
    const orgId = collaborationEmployeeOrgId(workspace);
    const config = { name: "Bot", instructions: "Help with work", harness: "opencode" as const };
    const active = await createCustomAgent(env, orgId, "active", config);
    const archived = await createCustomAgent(env, orgId, "archived", config);
    const deleted = await createCustomAgent(env, orgId, "deleted", config);
    const foreign = await createCustomAgent(env, "team:another-workspace", "foreign", config);
    sqlite.prepare("UPDATE org_custom_agents SET archived_at=1 WHERE id=?").run(archived.id);
    sqlite.prepare("UPDATE org_custom_agents SET deleted_at=1 WHERE id=?").run(deleted.id);
    const put = (actorId: string) => handlePrimaryBot(new Request(`https://worker.test/api/workspaces/${workspace.workspaceId}/primary-bot`, {
      method: "PUT",
      headers: { origin: "https://worker.test", "content-type": "application/json" },
      body: JSON.stringify({ actorId }),
    }), env);
    expect((await put(`agent:${active.id}`))?.status).toBe(200);
    for (const profile of ["missing", foreign.id, foreign.slug, archived.id, archived.slug, deleted.id, deleted.slug]) {
      expect((await put(`agent:${profile}`))?.status).toBe(404);
    }
    const saved = await handlePrimaryBot(new Request(`https://worker.test/api/workspaces/${workspace.workspaceId}/primary-bot`), env);
    expect(await saved?.json()).toMatchObject({ actorId: `agent:${active.id}`, source: "saved" });
  });

  describe("primary bot actor id form", () => {
    const primaryUrl = (workspaceId: string) => `https://worker.test/api/workspaces/${workspaceId}/primary-bot`;
    const readPrimary = async (env: Env, workspaceId: string) => (await handlePrimaryBot(new Request(primaryUrl(workspaceId)), env))?.json();

    async function workspaceWithBot() {
      const { database, sqlite } = customAgentD1();
      const env = { AGENT_AUDIT: database } as unknown as Env;
      const workspace = await createTeamWorkspace(env, OWNER, { name: "Bots" });
      const bot = await createCustomAgent(env, collaborationEmployeeOrgId(workspace), "fixer", { name: "Fixer", instructions: "Fix repository issues", harness: "opencode" });
      await createCustomAgent(env, collaborationEmployeeOrgId(workspace), "reviewer", { name: "Reviewer", instructions: "Review pull requests", harness: "opencode" });
      const scope = { tenantId: COLLAB_TENANT_ID, workspaceId: workspace.workspaceId, userId: OWNER };
      return { env, sqlite, workspace, bot, scope };
    }

    it.each(["slug", "id"] as const)("stores the profile id form when the primary is saved by %s, and reads it back unchanged", async (form) => {
      const { env, sqlite, workspace, bot } = await workspaceWithBot();
      const put = await handlePrimaryBot(new Request(primaryUrl(workspace.workspaceId), {
        method: "PUT",
        headers: { origin: "https://worker.test", "content-type": "application/json" },
        body: JSON.stringify({ actorId: `agent:${form === "slug" ? bot.slug : bot.id}` }),
      }), env);
      expect(put?.status).toBe(200);
      const stored = sqlite.prepare("SELECT actor_id FROM workspace_primary_bot WHERE workspace_id=?").get(workspace.workspaceId) as { actor_id: string };
      expect(stored.actor_id).toBe(`agent:${bot.id}`);
      expect(await readPrimary(env, workspace.workspaceId)).toEqual({ actorId: `agent:${bot.id}`, source: "saved" });
      expect(await readPrimary(env, workspace.workspaceId)).toEqual({ actorId: `agent:${bot.id}`, source: "saved" });
    });

    it("reads a slug-form primary saved earlier as the profile id form, without rewriting the row", async () => {
      const { env, sqlite, workspace, bot, scope } = await workspaceWithBot();
      await setWorkspacePrimaryBot(env, scope, `agent:${bot.slug}`, 1);
      expect(await readPrimary(env, workspace.workspaceId)).toEqual({ actorId: `agent:${bot.id}`, source: "saved" });
      expect((await resolvePrimary(env, scope))?.actorId).toBe(`agent:${bot.id}`);
      const stored = sqlite.prepare("SELECT actor_id FROM workspace_primary_bot WHERE workspace_id=?").get(workspace.workspaceId) as { actor_id: string };
      expect(stored.actor_id).toBe(`agent:${bot.slug}`);
    });

    it("answers with the same form the picker offers for the default primary", async () => {
      const { env, workspace, bot } = await workspaceWithBot();
      expect(await readPrimary(env, workspace.workspaceId)).toEqual({ actorId: `agent:${bot.id}`, source: "default" });
    });

    it.each([
      ["archived", "id"],
      ["archived", "slug"],
      ["deleted", "id"],
      ["deleted", "slug"],
    ] as const)("routes through the active default when the saved primary is %s (%s)", async (lifecycle, form) => {
      const { env, sqlite, workspace, scope, bot } = await workspaceWithBot();
      await ensureCollaborationSchema(env);
      const orgId = collaborationEmployeeOrgId(scope);
      const fallback = await getCustomAgentBySlug(env, orgId, "reviewer");
      if (!fallback) throw new Error("Expected the fallback employee");
      const room = await createCollaborationRoom(env, scope, { roomId: "room_fallback", title: "Fallback", visibility: "private", createdAt: 1 });
      const saved = `agent:${form === "slug" ? bot.slug : bot.id}`;
      const defaultId = `agent:${fallback.id}`;
      for (const actorId of [saved, defaultId]) {
        expect(await addCollaborationMember(env, scope, room.roomId, { userId: OWNER, displayName: actorId, actorId, kind: "agent", profileVersion: 1, createdAt: 2 })).toBe(true);
      }
      await setWorkspacePrimaryBot(env, scope, saved, 3);
      if (lifecycle === "archived") await setCustomAgentArchived(env, orgId, bot.id, true);
      else await deleteCustomAgent(env, orgId, bot.id);

      expect(await readPrimary(env, workspace.workspaceId)).toEqual({ actorId: defaultId, source: "default" });
      const message = { roomId: room.roomId, messageId: "msg_fallback", body: "Hello", now: 10 };
      expect(await routeUnaddressedMessage(env, scope, message)).toEqual({ action: "question", handoffs: [], startedRun: false });
      expect(sqlite.prepare("SELECT actor_id FROM collaboration_reply_claims WHERE trigger_message_id=?").get(message.messageId)).toEqual({ actor_id: defaultId });
      const question = sqlite.prepare("SELECT body FROM collaboration_messages WHERE message_kind='question_card'").get();
      expect(question?.body).toBe("Who should take this?\nI'll handle it");
      expect(sqlite.prepare("SELECT actor_id FROM workspace_primary_bot WHERE workspace_id=?").get(workspace.workspaceId)).toEqual({ actor_id: saved });

      await setCustomAgentArchived(env, orgId, fallback.id, true);
      expect(await readPrimary(env, workspace.workspaceId)).toEqual({ actorId: null, source: "default" });
      expect(await routeUnaddressedMessage(env, scope, { ...message, messageId: "msg_no_primary" })).toEqual({ action: "silent", handoffs: [], startedRun: false });
    });

    it.each([
      ["a slug-form saved primary", (bot: { slug: string; id: string }) => `agent:${bot.slug}`],
      ["an id-form saved primary", (bot: { slug: string; id: string }) => `agent:${bot.id}`],
    ])("still routes an unaddressed message in a room whose member rows use the profile id, with %s", async (_label, saved) => {
      vi.stubGlobal("fetch", vi.fn(() => { throw new Error("classify must stay off"); }));
      try {
        const { env, scope, bot } = await workspaceWithBot();
        await ensureCollaborationSchema(env);
        const room = await createCollaborationRoom(env, scope, { roomId: "room_forms", title: "Forms", visibility: "private", createdAt: 1 });
        const orgId = collaborationEmployeeOrgId(scope);
        const reviewer = await (await import("../src/custom-agents-store.js")).getCustomAgentBySlug(env, orgId, "reviewer");
        for (const member of [bot, reviewer]) {
          expect(await addCollaborationMember(env, scope, room.roomId, { userId: OWNER, displayName: member?.config.name ?? "", actorId: `agent:${member?.id}`, kind: "agent", profileVersion: 1, createdAt: 2 })).toBe(true);
        }
        await setWorkspacePrimaryBot(env, scope, saved(bot), 3);
        const routed = await routeUnaddressedMessage(env, scope, { roomId: room.roomId, messageId: "msg_forms", body: "hello there", now: 10 });
        expect(routed.action).not.toBe("silent");
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
