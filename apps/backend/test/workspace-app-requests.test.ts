import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceAppRequest } from "@shiba/shared";
import { workspaceAppRequestResponseSchema, workspaceAppRequestsResponseSchema } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { getIntegrationProvider } from "../src/integrations/runtime.js";
import { listWorkspaceNotifications } from "../src/notifications/notifications-store.js";
import { COLLAB_TENANT_ID } from "../src/collaboration-store.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { handleWorkspaceIntegrations } from "../src/workspace-integrations-routes.js";
import { createWorkspaceAppRequest } from "../src/workspace-app-requests-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { countD1Trips } from "./fixtures/d1-trips.js";

const actor = vi.hoisted(() => ({ email: "", accounts: {} as Record<string, string> }));
vi.mock("@shiba/auth/better-auth", async (original) => ({ ...await original<typeof import("@shiba/auth/better-auth")>(),
  resolveBetterAuthSessionAccount: async () => actor.accounts[actor.email]
    ? { policy: { accountId: actor.accounts[actor.email], email: actor.email, kind: "invited", createdAt: 1 }, emailVerified: true } : null,
}));
vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true, resolveUserId: async () => actor.email,
}));
const OWNER = "owner@example.test", ADMIN = "admin@example.test", MEMBER = "member@example.test", PEER = "peer@example.test", OTHER = "other-owner@example.test";
beforeEach(() => { actor.email = OWNER; actor.accounts = {}; });
afterEach(() => { vi.restoreAllMocks(); });

async function fixture() {
  const db = customAgentD1();
  for (const email of [OWNER, ADMIN, MEMBER, PEER, OTHER]) {
    const accountId = crypto.randomUUID(); actor.accounts[email] = accountId;
    db.sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(accountId, email);
    db.sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(accountId, email);
  }
  const env = { AGENT_AUDIT: db.database, CONNECTOR_PROVIDER: "composio", COMPOSIO_API_KEY: "fixture-key" } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Workspace A" });
  const other = await createTeamWorkspace(env, OTHER, { name: "Workspace B" });
  for (const [email, role] of [[ADMIN, "admin"], [MEMBER, "member"], [PEER, "member"]] as const) {
    const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email, role });
    await acceptTeamWorkspaceInvitation(env, email, invitation.token);
  }
  const call = async (email: string, path: string, body?: unknown, space = workspace.workspaceId) => {
    actor.email = email;
    const response = (await handleWorkspaceIntegrations(new Request(`https://shiba.test/api/workspace-integrations${path}`, {
      method: body === undefined ? "GET" : "POST", headers: { Origin: "https://shiba.test", "Content-Type": "application/json", "X-Shiba-Workspace": space },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env))!;
    return { status: response.status, body: await response.json() as Record<string, unknown> & { request: WorkspaceAppRequest; requests: WorkspaceAppRequest[] } };
  };
  const ask = (email: string, input: Record<string, unknown> = {}) => call(email, "/requests", { providerKey: "linear", name: "Linear", reason: "Track issues", ...input });
  const inbox = async (email: string) => (await listWorkspaceNotifications(env, { tenantId: COLLAB_TENANT_ID, workspaceId: workspace.workspaceId, userId: email }))
    .filter((item) => item.kind.startsWith("app_request"));
  const count = (table: string, where = "1=1") => Number((db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n);
  /** Fake connector account; no connector service is contacted. */
  const connect = async (providerKey = "linear") => {
    const provider = getIntegrationProvider(env), authorizationFingerprint = "a".repeat(64);
    vi.spyOn(provider, "listCatalog").mockResolvedValue({ items: [{ id: providerKey, providerKey, name: providerKey, description: "", isConnected: false, source: "composio", connectable: true }], nextCursor: null, hasMore: false });
    vi.spyOn(provider, "beginConnect").mockResolvedValue({ ok: true, provider: "composio", redirectUrl: "https://oauth.vendor.example/authorize", authorizationFingerprint });
    vi.spyOn(provider, "listConnections").mockResolvedValue([{ id: "cmp_fixture", providerKey, provider: "composio", authorizationFingerprint, executionReady: true }]);
    const started = await call(OWNER, "/connect", { providerKey, audienceConsent: "workspace-members" });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const connection = started.body.connection as { id: string; version: number };
    const reconcile = () => call(OWNER, `/connections/${connection.id}/reconcile`, { expectedVersion: connection.version, pendingId: started.body.pendingId, authorizationFingerprint });
    return { reconcile, result: await reconcile() };
  };
  return { ...db, env, workspace, other, call, ask, inbox, count, connect };
}

describe("workspace app requests with real routes and SQLite", { timeout: 20_000 }, () => {
  it("creates once, joins the same app and keeps the first name and reason", async () => {
    const f = await fixture();
    const created = await f.ask(MEMBER, { name: " Lin\u0007ear ", reason: "Track\u0000 issues\u202E" });
    expect(created.status).toBe(201);
    expect(workspaceAppRequestResponseSchema.parse(created.body).request).toMatchObject({ name: "Lin ear", reason: "Track  issues", status: "open", version: 1, voteCount: 1, requestedByMe: true, requesters: null });
    const joined = await f.ask(PEER, { providerKey: "LINEAR", name: "Other name", reason: "Other reason" });
    expect(joined.status).toBe(200);
    expect(joined.body.request).toMatchObject({ id: created.body.request.id, name: "Lin ear", reason: "Track  issues", voteCount: 2 });
    expect((await f.ask(PEER)).body.request.voteCount).toBe(2);
    for (const blank of ["\u0007", "\u200B", "\u3164"]) expect((await f.ask(MEMBER, { name: blank })).status).toBe(400);
  });
  it("keeps one open request for an app with two catalog keys", async () => {
    const f = await fixture(), first = await f.ask(MEMBER, { providerKey: "meta", name: "Meta Ads" });
    const second = await f.ask(PEER, { providerKey: "metaads", name: "Meta Ads" });
    expect([second.status, second.body.request.id, second.body.request.voteCount]).toEqual([200, first.body.request.id, 2]);
  });
  it("counts and names current members only", async () => {
    const f = await fixture(), { id } = (await f.ask(MEMBER)).body.request;
    await f.ask(PEER);
    const remove = (email: string) => f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, email);
    remove(MEMBER);
    expect((await f.call(OWNER, "/requests")).body.requests).toMatchObject([{ id, voteCount: 1, requesters: [PEER] }]);
    expect((await f.call(PEER, `/requests/${id}/withdraw`, {})).body.request.status).toBe("withdrawn");
    await f.ask(PEER, { providerKey: "asana", name: "Asana" });
    remove(PEER);
    expect((await f.call(OWNER, "/requests")).body.requests.filter((item) => item.status === "open")).toEqual([]);
  });
  it("matches apps outside the catalog by normalised name", async () => {
    const f = await fixture();
    const created = await f.ask(MEMBER, { providerKey: null, name: "Acme  CRM" });
    const joined = await f.ask(PEER, { providerKey: null, name: "ａｃｍｅ crm" });
    expect([created.status, joined.status]).toEqual([201, 200]);
    expect(joined.body.request.id).toBe(created.body.request.id);
  });
  it("lists open requests first by votes and hides old closed ones, with emails for managers only", async () => {
    const f = await fixture();
    const old = (await f.ask(MEMBER, { providerKey: "old", name: "Old" })).body.request;
    const recent = (await f.ask(MEMBER, { providerKey: "recent", name: "Recent" })).body.request;
    for (const item of [old, recent]) await f.call(OWNER, `/requests/${item.id}/decision`, { expectedVersion: 1, status: "declined" });
    f.sqlite.prepare("UPDATE workspace_app_requests SET updated_at=? WHERE id=?").run(Date.now() - 31 * 86_400_000, old.id);
    await f.ask(MEMBER); await f.ask(PEER);
    await f.ask(PEER, { providerKey: "asana", name: "Asana" });
    const member = workspaceAppRequestsResponseSchema.parse((await f.call(MEMBER, "/requests")).body);
    expect(member.canManage).toBe(false);
    expect(member.requests.map((item) => [item.name, item.requestedByMe, item.requesters])).toEqual([["Linear", true, null], ["Asana", false, null], ["Recent", true, null]]);
    expect(JSON.stringify(member)).not.toContain("@example.test");
    const manager = await f.call(ADMIN, "/requests");
    expect(manager.body).toMatchObject({ canManage: true });
    expect(manager.body.requests[0]!.requesters).toEqual([MEMBER, PEER]);
  });
  it("reads the list beside the membership check, then checks the member once more", async () => {
    const f = await fixture();
    await f.ask(MEMBER);
    const trips = countD1Trips(f.env);
    for (const [email, requesters] of [[OWNER, [MEMBER]], [MEMBER, null]] as const) {
      const before = trips();
      expect((await f.call(email, "/requests")).body.requests).toMatchObject([{ voteCount: 1, requesters }]);
      // The membership beside the list with its own check, then the membership beside the account.
      expect(trips() - before).toBe(4);
    }
  });
  it.each([["removed", "status='removed'"], ["demoted", "role='member'"]])("returns no list to a manager %s while the list is read", async (_what, change) => {
    const f = await fixture();
    await f.ask(MEMBER);
    const batch = f.env.AGENT_AUDIT.batch.bind(f.env.AGENT_AUDIT);
    vi.spyOn(f.env.AGENT_AUDIT, "batch").mockImplementationOnce((statements) => {
      f.sqlite.exec(`UPDATE team_workspace_memberships SET ${change},version=version+1 WHERE user_id='${ADMIN}'`);
      return batch(statements);
    });
    const refused = await f.call(ADMIN, "/requests");
    expect([refused.status, refused.body.error, refused.body.requests]).toEqual([403, "workspace_authority_changed", undefined]);
  });
  it.each([["removed", "status='removed'"], ["demoted", "role='member'"]])("returns no list to a manager %s after the list was read", async (_what, change) => {
    const f = await fixture();
    await f.ask(MEMBER);
    const batch = f.env.AGENT_AUDIT.batch.bind(f.env.AGENT_AUDIT);
    vi.spyOn(f.env.AGENT_AUDIT, "batch").mockImplementationOnce(async (statements) => {
      const list = await batch(statements);
      // The membership check beside the list ends first, so both saw a manager.
      await new Promise((resolve) => setTimeout(resolve, 0));
      f.sqlite.exec(`UPDATE team_workspace_memberships SET ${change},version=version+1 WHERE user_id='${ADMIN}'`);
      return list as never;
    });
    const refused = await f.call(ADMIN, "/requests");
    expect([403, 404]).toContain(refused.status);
    expect(refused.body.requests).toBeUndefined();
  });
  it("answers from the ordinary checks when the early read fails", async () => {
    const f = await fixture();
    await f.ask(MEMBER);
    vi.spyOn(f.env.AGENT_AUDIT, "batch").mockRejectedValueOnce(new Error("D1 is busy"));
    expect((await f.call(OWNER, "/requests")).body.requests).toMatchObject([{ requesters: [MEMBER] }]);
    f.sqlite.prepare(`UPDATE "user" SET emailVerified=0 WHERE email=?`).run(MEMBER);
    expect((await f.call(MEMBER, "/requests")).body.error).toBe("workspace_native_session_required");
  });
  it("keeps the request until the last vote is withdrawn, then lets the app be asked for again", async () => {
    const f = await fixture(), { id } = (await f.ask(MEMBER)).body.request;
    await f.ask(PEER);
    expect((await f.call(MEMBER, `/requests/${id}/withdraw`, {})).body.request).toMatchObject({ status: "open", voteCount: 1, requestedByMe: false });
    expect((await f.call(MEMBER, `/requests/${id}/withdraw`, {})).body.request.status).toBe("open");
    expect((await f.call(PEER, `/requests/${id}/withdraw`, {})).body.request).toMatchObject({ status: "withdrawn", voteCount: 0, version: 2 });
    expect((await f.ask(MEMBER)).status).toBe(201);
  });
  it("lets only a current manager decide, once, against the version they saw", async () => {
    const f = await fixture(), { id } = (await f.ask(MEMBER)).body.request, path = `/requests/${id}/decision`;
    const refused = await f.call(MEMBER, path, { expectedVersion: 1, status: "declined" });
    expect([refused.status, refused.body.error]).toEqual([403, "workspace_manager_required"]);
    const stale = await f.call(ADMIN, path, { expectedVersion: 2, status: "declined" });
    expect([stale.status, stale.body.error]).toEqual([409, "workspace_app_request_changed"]);
    expect((await f.call(ADMIN, path, { expectedVersion: 1, status: "declined", note: "Use Jira" })).body.request).toMatchObject({ status: "declined", note: "Use Jira", version: 2 });
    expect(f.count("workspace_app_requests", `decided_by='${ADMIN}'`)).toBe(1);
    for (const [again, body] of [[path, { expectedVersion: 2, status: "added" }], [`/requests/${id}/withdraw`, {}]] as const) {
      const closed = await f.call(ADMIN, again, body);
      expect([closed.status, closed.body.error]).toEqual([409, "workspace_app_request_closed"]);
    }
  });
  it("keeps two workspaces apart", async () => {
    const f = await fixture(), { id } = (await f.ask(MEMBER)).body.request, space = f.other.workspaceId;
    expect((await f.call(OTHER, "/requests", undefined, space)).body.requests).toEqual([]);
    for (const [path, body] of [["decision", { expectedVersion: 1, status: "added" }], ["withdraw", {}]] as const) {
      const result = await f.call(OTHER, `/requests/${id}/${path}`, body, space);
      expect([result.status, result.body.error]).toEqual([404, "workspace_app_request_not_found"]);
    }
    const own = await f.call(OTHER, "/requests", { providerKey: "linear", name: "Linear" }, space);
    expect(own.status).toBe(201);
    expect(own.body.request.id).not.toBe(id);
    expect((await f.call(OTHER, "/requests", { providerKey: "linear", name: "Linear", workspaceId: f.workspace.workspaceId }, space)).status).toBe(400);
    expect((await f.call(MEMBER, "/requests")).body.requests).toMatchObject([{ id, voteCount: 1, status: "open" }]);
  });
  it("refuses a removed member inside the write", async () => {
    const f = await fixture();
    const membership = f.sqlite.prepare("SELECT version FROM team_workspace_memberships WHERE workspace_id=? AND user_id=?").get(f.workspace.workspaceId, MEMBER) as { version: number };
    const member = { workspaceId: f.workspace.workspaceId, userId: MEMBER, role: "member" as const, version: membership.version, joinedAt: 0, accountId: actor.accounts[MEMBER]! };
    const remove = () => f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed',version=version+1 WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, MEMBER);
    const batch = f.env.AGENT_AUDIT.batch.bind(f.env.AGENT_AUDIT);
    // Removed after every read and before the write.
    vi.spyOn(f.env.AGENT_AUDIT, "batch").mockImplementationOnce((statements) => { remove(); return batch(statements); });
    await expect(createWorkspaceAppRequest(f.env, member, { providerKey: "linear", name: "Linear" })).rejects.toMatchObject({ code: "workspace_authority_changed", status: 403 });
    expect(f.count("workspace_app_requests")).toBe(0);
    expect((await f.ask(MEMBER)).status).toBe(404);
  });
  it("refuses a manager demoted, and a voter removed, between the read and the write", async () => {
    const f = await fixture(), { id } = (await f.ask(MEMBER)).body.request, db = f.env.AGENT_AUDIT, prepare = db.prepare.bind(db);
    /** Runs `change` just before the first statement that starts with `sql`. */
    const before = (sql: string, change: () => void) => { let done = false; vi.spyOn(db, "prepare").mockImplementation((text) => { if (!done && text.startsWith(sql)) { done = true; change(); } return prepare(text); }); };
    const set = (email: string, values: string) => f.sqlite.exec(`UPDATE team_workspace_memberships SET ${values},version=version+1 WHERE user_id='${email}' AND workspace_id='${f.workspace.workspaceId}'`);
    before("UPDATE workspace_app_requests", () => set(ADMIN, "role='member'"));
    expect((await f.call(ADMIN, `/requests/${id}/decision`, { expectedVersion: 1, status: "added" })).status).toBe(403);
    before("DELETE FROM workspace_app_request_votes", () => set(MEMBER, "status='removed'"));
    expect((await f.call(MEMBER, `/requests/${id}/withdraw`, {})).status).toBe(403);
    vi.restoreAllMocks();
    expect(f.count("workspace_app_requests", "status='open'")).toBe(1);
    expect(f.count("workspace_app_request_votes")).toBe(1);
  });
  it("limits open votes and daily creates per member", async () => {
    const f = await fixture();
    const ids: string[] = [];
    for (let index = 0; index < 20; index += 1) ids.push((await f.ask(MEMBER, { providerKey: `app${index}`, name: `App ${index}` })).body.request.id);
    await f.ask(PEER);
    const full = await f.ask(MEMBER);
    expect([full.status, full.body.error]).toEqual([429, "workspace_app_request_limit"]);
    expect((await f.ask(MEMBER, { providerKey: "app0", name: "App 0" })).status).toBe(200);
    // Withdrawing frees a vote, but not a create.
    await f.call(MEMBER, `/requests/${ids[0]}/withdraw`, {});
    expect((await f.ask(MEMBER, { providerKey: "app0", name: "App 0" })).body.error).toBe("workspace_app_request_limit");
    expect((await f.ask(MEMBER)).status).toBe(200);
  });
  it("turns two simultaneous creates into one request with two votes", async () => {
    const f = await fixture();
    const member = (email: string) => {
      const row = f.sqlite.prepare("SELECT version FROM team_workspace_memberships WHERE workspace_id=? AND user_id=?").get(f.workspace.workspaceId, email) as { version: number };
      return { workspaceId: f.workspace.workspaceId, userId: email, role: "member" as const, version: row.version, joinedAt: 0, accountId: actor.accounts[email]! };
    };
    const results = await Promise.all([MEMBER, PEER].map((email) => createWorkspaceAppRequest(f.env, member(email), { providerKey: "linear", name: "Linear" })));
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(f.count("workspace_app_requests")).toBe(1);
    expect(f.count("workspace_app_request_votes")).toBe(2);
    expect(await f.inbox(OWNER)).toHaveLength(1);
  });
  it("closes the request when the app is connected, once, and refuses a new one", async () => {
    const f = await fixture();
    await f.ask(MEMBER, { providerKey: "meta", name: "Meta Ads" });
    await f.call(OTHER, "/requests", { providerKey: "metaads", name: "Meta Ads" }, f.other.workspaceId);
    const { reconcile, result } = await f.connect("metaads");
    expect(result.status).toBe(200);
    // Another workspace asked for the same app. Its request stays open.
    expect((await f.call(OTHER, "/requests", undefined, f.other.workspaceId)).body.requests).toMatchObject([{ status: "open", version: 1 }]);
    expect((await f.call(MEMBER, "/requests")).body.requests).toMatchObject([{ status: "added", version: 2 }]);
    expect((await reconcile()).status).toBe(200);
    expect(await f.inbox(MEMBER)).toMatchObject([{ kind: "app_request_update", title: "Meta Ads was added" }]);
    const again = await f.ask(PEER, { providerKey: "metaads", name: "Meta Ads" });
    expect([again.status, again.body.error]).toEqual([409, "workspace_app_already_connected"]);
  });
  it("connects even when closing the request fails", async () => {
    const f = await fixture();
    await f.ask(MEMBER);
    f.sqlite.exec("CREATE TRIGGER fail_close BEFORE UPDATE ON workspace_app_requests BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = await f.connect();
    expect(result.status).toBe(200);
    expect(result.body.connection).toMatchObject({ state: "active" });
    expect(logged).toHaveBeenCalledOnce();
  });
  it("tells managers about a new request and current voters about the decision", async () => {
    const f = await fixture(), { id } = (await f.ask(ADMIN)).body.request;
    await f.ask(MEMBER); await f.ask(PEER); await f.ask(OWNER);
    expect(await f.inbox(OWNER)).toMatchObject([{ kind: "app_request", title: "App request: Linear", body: `${ADMIN} asked to connect Linear. Reason: Track issues`, metadata: { requestId: id, providerKey: "linear" } }]);
    for (const email of [ADMIN, MEMBER, PEER]) expect(await f.inbox(email), email).toEqual([]);
    f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, PEER);
    await f.call(OWNER, `/requests/${id}/decision`, { expectedVersion: 1, status: "added", note: "Set up over MCP" });
    for (const email of [ADMIN, MEMBER]) expect((await f.inbox(email))[0], email).toMatchObject({ kind: "app_request_update", title: "Linear was added", body: expect.stringContaining("Note: Set up over MCP") });
    expect(await f.inbox(OWNER)).toHaveLength(1);
    expect(await f.inbox(PEER)).toEqual([]);
  });
  it("keeps the request when notifications cannot be stored", async () => {
    const f = await fixture();
    f.sqlite.exec("CREATE TRIGGER fail_notify BEFORE INSERT ON workspace_notifications BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
    expect((await f.ask(MEMBER)).status).toBe(201);
  });
});
