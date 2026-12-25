import { applyAllMigrations } from "./fixtures/all-migrations.js";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const emailOutboxMigration = readFileSync(new URL("../migrations/0040_email_outbox.sql", import.meta.url), "utf8");
import { handleBetterAuth, resolveBetterAuthUserId } from "../src/better-auth.js";
import type { Env } from "../src/env.js";
import { handleOperationalInbox } from "../src/operational-inbox-routes.js";
import { handleSearch } from "../src/search-routes.js";
import { handleOrgModelKeys } from "../src/org-model-keys-routes.js";
import { sendNativeEnrollmentVerification } from "../src/native-enrollment-email.js";
import { enforceTeamMemberApiPolicy, isRestrictedTeamMember, isTeamDeploymentOperator } from "../src/team-member-auth.js";
import { handleTeamWorkspaces } from "../src/team-workspaces-routes.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation, revokeTeamWorkspaceInvitation, validatePendingTeamInvitation } from "../src/team-workspaces-store.js";

/** Every orchestrator answers with the deployment owner's own work, as the one shared object does without SHIBA_SCOPED_DO. */
vi.mock("agents/routing", () => ({
  getAgentByName: async () => ({
    fetch: async (input: Request | string) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      if (path === "/api/approvals") return Response.json({ approvals: [{ approvalId: "appr_owner", task: "Owner approval", createdAt: 1 }], decided: [] });
      if (path === "/internal/operational-state") return Response.json({
        runs: [{ runId: "run_owner", task: "Owner run", status: "unknown", createdAt: 1, updatedAt: 2, sandboxId: "sb_owner" }],
        processes: [{ sandboxId: "sb_owner", leakedAt: 3 }],
      });
      return Response.json({ sessions: [] });
    },
  }),
  routeAgentRequest: async () => null,
}));

const BASE = "https://team.example.test";
const owner = "owner@example.test", member = "member@example.test";
function fixture(through = Infinity) {
  const sqlite = new DatabaseSync(":memory:"); applyAllMigrations(sqlite, through);
  sqlite.exec(emailOutboxMigration);
  const bindValue = (value: unknown): never => (value instanceof Date ? value.getTime() : typeof value === "boolean" ? Number(value) : value ?? null) as never;
  const prepared = (sql: string, params: unknown[] = []) => ({
    bind: (...args: unknown[]) => prepared(sql, args),
    now() { const results = sqlite.prepare(sql).all(...params.map(bindValue)); return { results, meta: { changes: Number((sqlite.prepare("SELECT changes() AS c").get() as { c: number }).c) } }; },
    async all() { return this.now(); },
    async run() { return this.now(); },
    async first() { return sqlite.prepare(sql).get(...params.map(bindValue)) ?? null; },
  });
  const database = { prepare: (sql: string) => prepared(sql), exec: (sql: string) => sqlite.exec(sql),
    // No await inside: D1 runs a batch alone, also when two requests come at the same time.
    async batch(statements: ReturnType<typeof prepared>[]) { sqlite.exec("BEGIN IMMEDIATE"); try { const result = statements.map((statement) => statement.now()); sqlite.exec("COMMIT"); return result; } catch (error) { sqlite.exec("ROLLBACK"); throw error; } } } as unknown as D1Database;
  const send = vi.fn(async (_mail: unknown) => {});
  const env = { AGENT_AUDIT: database, BETTER_AUTH_SECRET: "e".repeat(32), BETTER_AUTH_URL: BASE,
    BETTER_AUTH_BOOTSTRAP_TOKEN: "local-fixture-bootstrap", BETTER_AUTH_VERIFICATION_FROM: "auth@example.test",
    SEND_EMAIL: { send } } as unknown as Env;
  return { sqlite, env, send };
}
const request = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => new Request(`${BASE}${path}`, {
  method, headers: { origin: BASE, "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const native = (req: Request, env: Env) => handleBetterAuth(req, env, { teamMemberPolicyEnabled: true });
const ownerAuth = (req: Request, env: Env) => handleBetterAuth(req, env);
function cookies(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}
async function bootstrap(f: ReturnType<typeof fixture>) {
  const response = (await ownerAuth(request("/api/auth/sign-up/email", "POST", { name: "Owner", email: owner, password: "password-123" }, { "x-shiba-bootstrap-token": "local-fixture-bootstrap" }), f.env))!;
  expect(response.status).toBe(200);
  expect(f.send).not.toHaveBeenCalled();
  return cookies(response);
}
async function invited(f: ReturnType<typeof fixture>, email = member) {
  await bootstrap(f);
  const workspace = await createTeamWorkspace(f.env, owner, { name: "Product" });
  const invitation = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, { email, role: "member" });
  const response = (await native(request("/api/auth/sign-up/email", "POST", { name: "Member", email, password: "password-456", callbackURL: "/app/?email_verified=1" }, { "x-shiba-workspace-invitation": invitation.token }), f.env))!;
  expect(response.status).toBe(200);
  const mail = f.send.mock.calls[0]![0] as { text: string };
  const url = mail.text.match(/https:\/\/\S+/)![0];
  return { workspace, invitation, response, cookie: cookies(response), verificationUrl: url };
}
async function verify(f: ReturnType<typeof fixture>, url: string) {
  const response = (await native(new Request(url), f.env))!;
  expect(response.status).toBe(302);
}

describe("invitation-only verified native enrollment", () => {
  it("preserves only the bootstrap owner and denies a raw invite's unverified email identity", async () => {
    const f = fixture();
    const setup = await invited(f);
    expect(await resolveBetterAuthUserId(request("/api/whoami", "GET", undefined, { cookie: setup.cookie }), f.env)).toBeNull();
    expect(f.sqlite.prepare(`SELECT kind FROM shiba_auth_account_policy WHERE email=?`).get(member)?.kind).toBe("invited");
    expect(await isTeamDeploymentOperator(request("/api/whoami", "GET", undefined, { cookie: setup.cookie }), f.env)).toBe(false);
    expect(f.sqlite.prepare(`SELECT emailVerified FROM "user" WHERE email=?`).get(member)?.emailVerified).toBe(0);
    await verify(f, setup.verificationUrl);
    const signedIn = (await native(request("/api/auth/sign-in/email", "POST", { email: member, password: "password-456" }), f.env))!;
    expect(signedIn.status).toBe(200);
    const memberCookie = cookies(signedIn);
    const sessionRequest = request("/api/whoami", "GET", undefined, { cookie: memberCookie });
    expect(await resolveBetterAuthUserId(sessionRequest, f.env)).toBe(member);
    expect(await isRestrictedTeamMember(sessionRequest, f.env)).toBe(true);
    // The same signed cached cookie must not override fresh verification revocation.
    f.sqlite.prepare(`UPDATE "user" SET emailVerified=0 WHERE email=?`).run(member);
    expect(await resolveBetterAuthUserId(new Request(sessionRequest), f.env)).toBeNull();
    f.sqlite.prepare(`UPDATE "user" SET emailVerified=1 WHERE email=?`).run(member);
    f.sqlite.prepare(`DELETE FROM "session" WHERE userId=(SELECT id FROM "user" WHERE email=?)`).run(member);
    expect(await resolveBetterAuthUserId(new Request(sessionRequest), f.env)).toBeNull();
  });

  it("requires exact recipient and current invitation, and does not consume it during enrollment", async () => {
    const f = fixture(); await bootstrap(f);
    const workspace = await createTeamWorkspace(f.env, owner, { name: "Team" });
    const invitation = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, { email: member, role: "member" });
    expect(await validatePendingTeamInvitation(f.env, invitation.token, "other@example.test")).toBeNull();
    const wrong = await native(request("/api/auth/sign-up/email", "POST", { name: "Wrong", email: "victim@example.test", password: "password-456", emailVerified: true }, { "x-shiba-workspace-invitation": invitation.token }), f.env);
    expect(wrong?.status).toBe(403);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.sqlite.prepare(`SELECT COUNT(*) AS c FROM "user"`).get()?.c).toBe(1);
    expect((await validatePendingTeamInvitation(f.env, invitation.token, member))?.workspaceId).toBe(workspace.workspaceId);
    expect(f.sqlite.prepare("SELECT status FROM team_workspace_invitations").get()?.status).toBe("pending");
    await revokeTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, invitation.invitation.invitationId);
    expect(await validatePendingTeamInvitation(f.env, invitation.token, member)).toBeNull();
  });

  it("rejects verification after invitation revocation and never grants workspace membership during signup", async () => {
    const f = fixture(), setup = await invited(f);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS c FROM team_workspace_memberships WHERE user_id=?").get(member)?.c).toBe(0);
    await revokeTeamWorkspaceInvitation(f.env, setup.workspace.workspaceId, owner, setup.invitation.invitation.invitationId);
    // The link was in an email, so the refusal opens the app and not a page of JSON.
    const response = (await native(new Request(setup.verificationUrl), f.env))!;
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${BASE}/app/?email_verified=1&error=INVITATION_ENDED`);
    const bare = new URL(setup.verificationUrl); bare.searchParams.delete("callbackURL");
    expect((await native(new Request(bare), f.env))?.status).toBe(403);
    expect(f.sqlite.prepare(`SELECT emailVerified FROM "user" WHERE email=?`).get(member)?.emailVerified).toBe(0);
  });

  describe("a new invitation after an account that was never confirmed", () => {
    const signUp = async (f: ReturnType<typeof fixture>, token: string, form: { email?: string; name?: string; password?: string } = {}) => {
      const response = (await native(request("/api/auth/sign-up/email", "POST", { name: "New name", email: member, password: "new-password", callbackURL: "/app/?email_verified=1", ...form },
        { "x-shiba-workspace-invitation": token }), f.env))!;
      return { status: response.status, body: await response.json() as { code?: string } };
    };
    const signIn = async (f: ReturnType<typeof fixture>, password: string, email = member) =>
      (await native(request("/api/auth/sign-in/email", "POST", { email, password }), f.env))!;
    const invite = (f: ReturnType<typeof fixture>, workspaceId: string, email = member) =>
      createTeamWorkspaceInvitation(f.env, workspaceId, owner, { email, role: "member" });
    const lastLink = (f: ReturnType<typeof fixture>) => (f.send.mock.calls.at(-1)![0] as { text: string }).text.match(/https:\/\/\S+/)![0];
    const endInvitations = (f: ReturnType<typeof fixture>) =>
      f.sqlite.prepare("UPDATE team_workspace_invitations SET created_at=created_at-90000000, expires_at=expires_at-90000000").run();
    /** All that an account is made of. */
    const accounts = (f: ReturnType<typeof fixture>) => ["user", "account", "session", "shiba_auth_account_policy"].map((table) => f.sqlite.prepare(`SELECT * FROM "${table}" ORDER BY 1`).all());

    it.each(["ended", "was replaced"])("lets the person in when the first invitation %s", async (how) => {
      const f = fixture(), { workspace, invitation } = await invited(f);
      if (how === "ended") endInvitations(f);
      else await revokeTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, invitation.invitation.invitationId);
      const second = await invite(f, workspace.workspaceId);
      const mails = f.send.mock.calls.length;
      expect((await signUp(f, second.token)).status).toBe(200);
      expect(f.send).toHaveBeenCalledTimes(mails + 1);
      // A new account, so the address must be confirmed again before anybody can use it.
      expect((await signIn(f, "new-password")).status).toBe(403);
      await native(request("/api/auth/send-verification-email", "POST", { email: member, callbackURL: "/app/?email_verified=1" }), f.env);
      expect(f.send).toHaveBeenCalledTimes(mails + 2);
      await verify(f, lastLink(f));
      const signedIn = await signIn(f, "new-password");
      expect(signedIn.status).toBe(200);
      const joined = (await handleTeamWorkspaces(request("/api/workspaces/invitations/enrolled", "POST", {}, { cookie: cookies(signedIn) }), f.env))!;
      expect(await joined.json()).toMatchObject({ workspace: { workspaceId: workspace.workspaceId, membership: { userId: member } } });
    });

    it("keeps nothing of the old account: not its password, session, confirmation link or reset link", async () => {
      const f = fixture(), { workspace, verificationUrl } = await invited(f);
      const old = f.sqlite.prepare(`SELECT id FROM "user" WHERE email=?`).get(member) as { id: string };
      f.sqlite.prepare(`INSERT INTO "session"(id,expiresAt,token,createdAt,updatedAt,userId) VALUES('old',?,'old-token',1,1,?)`).run(Date.now() + 3600_000, old.id);
      await native(request("/api/auth/request-password-reset", "POST", { email: member, redirectTo: "/auth/reset" }), f.env);
      const resetToken = new URL(lastLink(f)).searchParams.get("token");
      expect(resetToken).toBeTruthy();
      endInvitations(f);
      const second = await invite(f, workspace.workspaceId);
      expect((await signUp(f, second.token)).status).toBe(200);
      const newLink = lastLink(f);

      expect(f.sqlite.prepare(`SELECT id FROM "session" WHERE id='old'`).get()).toBeUndefined();
      const oldLink = (await native(new Request(verificationUrl), f.env))!;
      expect(oldLink.headers.get("location")).toContain("error=INVALID_TOKEN");
      expect(f.sqlite.prepare(`SELECT emailVerified FROM "user" WHERE email=?`).get(member)?.emailVerified).toBe(0);
      expect((await native(request("/api/auth/reset-password", "POST", { newPassword: "password-456", token: resetToken }), f.env))?.ok).toBe(false);
      await verify(f, newLink);
      expect((await signIn(f, "password-456")).status).toBe(401);
      expect((await signIn(f, "new-password")).status).toBe(200);
      expect(f.sqlite.prepare(`SELECT u.name, p.invitation_id FROM "user" u JOIN shiba_auth_account_policy p ON p.account_id=u.id WHERE u.email=?`).all(member))
        .toEqual([{ name: "New name", invitation_id: second.invitation.invitationId }]);
      expect(f.sqlite.prepare("SELECT COUNT(*) AS c FROM shiba_auth_account_policy WHERE email=?").get(member)?.c).toBe(1);
    });

    it("never changes a confirmed account, the deployment owner or an account of unknown origin", async () => {
      const f = fixture(), { workspace, verificationUrl } = await invited(f);
      await verify(f, verificationUrl);
      endInvitations(f);
      // The deployment owner did not confirm an address either, but no invitation opened that account.
      expect(f.sqlite.prepare(`SELECT emailVerified FROM "user" WHERE email=?`).get(owner)?.emailVerified).toBe(0);
      f.sqlite.prepare(`INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES('unmarked','Unknown','unmarked@example.test',0,1,1)`).run();
      const before = accounts(f);
      for (const email of [member, owner, "unmarked@example.test"]) {
        const { token } = await invite(f, workspace.workspaceId, email);
        expect(await signUp(f, token, { email }), email).toMatchObject({ status: 422, body: { code: "USER_ALREADY_EXISTS" } });
      }
      expect(accounts(f)).toEqual(before);
      expect((await signIn(f, "password-456")).status).toBe(200);
    });

    it("refuses an ended, revoked or used link and a link for another address, and says nothing about the account", async () => {
      const f = fixture(), { workspace, invitation: ended } = await invited(f);
      endInvitations(f);
      const revoked = await invite(f, workspace.workspaceId), used = await invite(f, workspace.workspaceId);
      await revokeTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, revoked.invitation.invitationId);
      f.sqlite.prepare("UPDATE team_workspace_invitations SET status='accepted' WHERE invitation_id=?").run(used.invitation.invitationId);
      const other = await invite(f, workspace.workspaceId, "other@example.test");
      const before = accounts(f), mails = f.send.mock.calls.length;
      const stranger = await signUp(f, "0".repeat(64), { email: "nobody@example.test" });
      expect(stranger).toMatchObject({ status: 403, body: { code: "INVITATION_UNAVAILABLE" } });
      for (const { token } of [ended, revoked, used, other, { token: "0".repeat(64) }, { token: "" }]) expect(await signUp(f, token)).toEqual(stranger);
      expect(accounts(f)).toEqual(before);
      expect(f.send).toHaveBeenCalledTimes(mails);
    });

    it("uses a link for one account only, and leaves an account alone while its own invitation is open", async () => {
      const f = fixture(), { workspace } = await invited(f);
      endInvitations(f);
      const second = await invite(f, workspace.workspaceId);
      expect((await signUp(f, second.token)).status).toBe(200);
      const before = accounts(f), third = await invite(f, workspace.workspaceId);
      for (const { token } of [second, third]) expect((await signUp(f, token, { password: "other-password" })).status).toBe(422);
      expect(accounts(f)).toEqual(before);
    });

    it("makes one whole account from two sign-ups at the same time", async () => {
      const f = fixture(), { workspace } = await invited(f);
      endInvitations(f);
      const forms = await Promise.all(["one", "two"].map(async (name) => ({ name, password: `password-${name}`, invitation: await invite(f, workspace.workspaceId) })));
      await Promise.all(forms.map(({ name, password, invitation }) => signUp(f, invitation.token, { name, password })));
      const rows = f.sqlite.prepare(`SELECT u.name, p.invitation_id FROM "user" u JOIN "account" a ON a.userId=u.id JOIN shiba_auth_account_policy p ON p.account_id=u.id WHERE u.email=?`).all(member);
      expect(rows).toHaveLength(1);
      const winner = forms.find((form) => form.name === rows[0]!.name)!;
      expect(rows[0]!.invitation_id).toBe(winner.invitation.invitation.invitationId);
      // 403 is the right password with an address that is not confirmed. 401 is a wrong password.
      for (const form of forms) expect((await signIn(f, form.password)).status, form.name).toBe(form === winner ? 403 : 401);
    });
  });

  it("fails closed without a configured sender or mounted team member policy, without sending", async () => {
    const f = fixture(); await bootstrap(f);
    const disabled = await handleBetterAuth(request("/api/auth/invitation-policy"), f.env);
    expect(await disabled?.json()).toMatchObject({ enabled: false });
    const unavailableEnv = { ...f.env, SEND_EMAIL: undefined } as Env;
    const unavailable = await native(request("/api/auth/invitation-policy"), unavailableEnv);
    expect(await unavailable?.json()).toMatchObject({ enabled: false, reason: "You cannot create an account yet, because this Shiba cannot send the email that confirms your address. Ask the person who invited you to set up email. If you already have an account, sign in to join." });
    expect(f.send).not.toHaveBeenCalled();
    await expect(sendNativeEnrollmentVerification(f.env, { email: member, url: "https://evil.example/api/auth/verify-email?token=fixture", invitationId: null })).rejects.toThrow("destination");
    expect(f.send).not.toHaveBeenCalled();
  });

  it("does not promote an existing unmarked second account, even if its email is verified", async () => {
    const f = fixture(); const cookie = await bootstrap(f);
    expect(await resolveBetterAuthUserId(request("/api/whoami", "GET", undefined, { cookie }), f.env)).toBe(owner);
    f.sqlite.prepare(`INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES('unmarked','Unexpected',?,1,?,?)`).run(member, Date.now(), Date.now());
    applyAllMigrations(f.sqlite);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS c FROM shiba_auth_account_policy WHERE account_id='unmarked'").get()?.c).toBe(0);
  });

  it("seeds the exact preexisting bootstrap once and refuses to guess in a multi-user legacy database", async () => {
    for (const count of [1, 2]) {
      const f = fixture(60);
      for (let i = 0; i < count; i++) f.sqlite.prepare(`INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,0,?,?)`)
        .run(`legacy-${i}`, "Legacy", `legacy-${i}@example.test`, Date.now(), Date.now());
      applyAllMigrations(f.sqlite);
      expect(f.sqlite.prepare("SELECT account_id FROM shiba_auth_account_policy").all()).toEqual(count === 1 ? [{ account_id: "legacy-0" }] : []);
      f.sqlite.prepare(`INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES('later','Later','later@example.test',1,?,?)`).run(Date.now(), Date.now());
      applyAllMigrations(f.sqlite);
      expect(f.sqlite.prepare("SELECT COUNT(*) AS c FROM shiba_auth_account_policy").get()?.c).toBe(count === 1 ? 1 : 0);
    }
  });

  it("does not enroll or send mail for an expired invitation", async () => {
    const f = fixture(); await bootstrap(f);
    const workspace = await createTeamWorkspace(f.env, owner, { name: "Team" });
    const invitation = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, { email: member, role: "member" }, 1);
    expect(await validatePendingTeamInvitation(f.env, invitation.token, member)).toBeNull();
    const response = await native(request("/api/auth/sign-up/email", "POST", { name: "Expired", email: member, password: "password-456" },
      { "x-shiba-workspace-invitation": invitation.token }), f.env);
    expect(response?.status).toBe(403); expect(f.send).not.toHaveBeenCalled();
    expect(f.sqlite.prepare(`SELECT COUNT(*) AS c FROM "user"`).get()?.c).toBe(1);
  });

  it("keeps sign-up available when verification delivery fails and leaves the invite unverified", async () => {
    const f = fixture(); await bootstrap(f);
    const workspace = await createTeamWorkspace(f.env, owner, { name: "Team" });
    const invitation = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, owner, { email: member, role: "member" });
    f.send.mockRejectedValueOnce(new Error("fixture transport unavailable"));
    const response = await native(request("/api/auth/sign-up/email", "POST", { name: "Member", email: member, password: "password-456" },
      { "x-shiba-workspace-invitation": invitation.token }), f.env);
    expect(response?.status).toBe(200);
    expect(f.sqlite.prepare("SELECT status FROM email_outbox LIMIT 1").get()?.status).toBe("failed");
    const signedIn = (await native(request("/api/auth/sign-in/email", "POST", { email: member, password: "password-456" }), f.env))!;
    expect(signedIn.status).toBe(403);
    expect(await resolveBetterAuthUserId(request("/api/whoami", "GET", undefined, { cookie: cookies(signedIn) }), f.env)).toBeNull();
    expect(f.sqlite.prepare("SELECT COUNT(*) AS c FROM team_workspace_memberships WHERE user_id=?").get(member)?.c).toBe(0);
  });

  it("keeps deployment administration denied even after verified membership and workspace owner promotion", async () => {
    const f = fixture(), setup = await invited(f);
    await verify(f, setup.verificationUrl);
    await acceptTeamWorkspaceInvitation(f.env, member, setup.invitation.token);
    const signedIn = (await native(request("/api/auth/sign-in/email", "POST", { email: member, password: "password-456" }), f.env))!;
    const req = (path: string, headers: Record<string, string> = {}) => request(path, "GET", undefined, { cookie: cookies(signedIn), ...headers });
    for (const path of ["/api/api-keys", "/api/agents", "/api/org/model-keys", "/api/org/sandbox", "/api/setup/fix", "/api/unknown-admin", "/oauth/authorize", "/mcp", "/api/approvals", "/api/spine", "/api/runs", "/api/sessions", "/api/employee-tools"]) {
      expect((await enforceTeamMemberApiPolicy(req(path), f.env))?.status).toBe(403);
    }
    expect(await enforceTeamMemberApiPolicy(req("/api/memory/facts"), f.env)).toBeNull();
    expect(await enforceTeamMemberApiPolicy(req("/api/providers"), f.env)).toBeNull();
    expect((await enforceTeamMemberApiPolicy(request("/api/providers/codex/connect", "POST", { mode: "api-key" }, { cookie: cookies(signedIn) }), f.env))?.status).toBe(403);
    expect((await enforceTeamMemberApiPolicy(req("/api/custom-agents"), f.env))?.status).toBe(403);
    expect(await enforceTeamMemberApiPolicy(req("/api/custom-agents", { "X-Shiba-Workspace": setup.workspace.workspaceId }), f.env)).toBeNull();
    expect(await enforceTeamMemberApiPolicy(req("/api/teams/sync", { "X-Shiba-Workspace": setup.workspace.workspaceId }), f.env)).toBeNull();
    expect(await enforceTeamMemberApiPolicy(req("/api/teams/sync/member/begin", { "X-Shiba-Workspace": setup.workspace.workspaceId }), f.env)).toBeNull();
    expect((await enforceTeamMemberApiPolicy(req("/api/teams/sync/notifications"), f.env))?.status).toBe(403);
    expect((await enforceTeamMemberApiPolicy(req("/api/teams/sync/member/callback"), f.env))?.status).toBe(403);
    const workspaceId = setup.workspace.workspaceId, roomPath = `/api/collaboration/rooms/room_${"a".repeat(24)}`;
    expect(await enforceTeamMemberApiPolicy(req(`${roomPath}/realtime?workspaceId=${workspaceId}`, { Upgrade: "websocket" }), f.env)).toBeNull();
    expect(await enforceTeamMemberApiPolicy(req(`${roomPath}/handoffs/handoff1/artifacts/0?workspaceId=${workspaceId}`), f.env)).toBeNull();
    expect((await enforceTeamMemberApiPolicy(req(`/api/custom-agents?workspaceId=${workspaceId}`), f.env))?.status).toBe(403);
    expect((await enforceTeamMemberApiPolicy(req(`${roomPath}/realtime?workspaceId=${workspaceId}&workspaceId=${workspaceId}`, { Upgrade: "websocket" }), f.env))?.status).toBe(403);
    expect((await enforceTeamMemberApiPolicy(req(`${roomPath}/realtime?workspaceId=${workspaceId}`, { Upgrade: "websocket", "X-Shiba-Workspace": `ws_${"f".repeat(24)}` }), f.env))?.status).toBe(403);
    f.sqlite.prepare("UPDATE team_workspace_memberships SET role='owner' WHERE user_id=?").run(member);
    expect(await isTeamDeploymentOperator(req("/api/api-keys"), f.env)).toBe(false);
    f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE user_id=?").run(member);
    expect((await enforceTeamMemberApiPolicy(req("/api/custom-agents", { "X-Shiba-Workspace": setup.workspace.workspaceId }), f.env))?.status).toBe(404);
  });

  it("joins the invited workspace after sign-up without a second visit to the invitation link", async () => {
    const f = fixture(), setup = await invited(f);
    await verify(f, setup.verificationUrl);
    const signIn = (email: string, password: string) => request("/api/auth/sign-in/email", "POST", { email, password });
    const cookie = cookies((await native(signIn(member, "password-456"), f.env))!);
    const join = async (session: string) => (await handleTeamWorkspaces(request("/api/workspaces/invitations/enrolled", "POST", {}, { cookie: session }), f.env))!;
    // An account that did not sign up with an invitation has nothing to join.
    expect(await (await join(cookies((await ownerAuth(signIn(owner, "password-123"), f.env))!))).json()).toEqual({ workspace: null });
    expect(await (await join(cookie)).json()).toMatchObject({ workspace: { workspaceId: setup.workspace.workspaceId, membership: { userId: member, role: "member" } } });
    f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE user_id=?").run(member);
    expect(await (await join(cookie)).json()).toEqual({ workspace: null });
    expect(f.sqlite.prepare("SELECT status FROM team_workspace_memberships WHERE user_id=?").get(member)?.status).toBe("removed");
  });

  it("opens company AI and billing to an invited person only inside their own workspace", async () => {
    const f = fixture(), setup = await invited(f);
    await verify(f, setup.verificationUrl);
    await acceptTeamWorkspaceInvitation(f.env, member, setup.invitation.token);
    const cookie = cookies((await native(request("/api/auth/sign-in/email", "POST", { email: member, password: "password-456" }), f.env))!);
    const { workspaceId } = setup.workspace, other = await createTeamWorkspace(f.env, owner, { name: "Other" });
    const policy = async (path: string, method = "POST", workspace: string | null = workspaceId) => (await enforceTeamMemberApiPolicy(
      request(path, method, undefined, { cookie, ...(workspace ? { "X-Shiba-Workspace": workspace } : {}) }), f.env))?.status ?? "allowed";
    const open = ["/api/org/model-keys", "/api/org/model-keys/settings", "/api/org/model-keys/test", "/api/org/model-keys/openrouter", "/api/org/model-keys/opencode",
      "/api/billing", "/api/billing/checkout", "/api/billing/portal", "/api/billing/plan/trial", "/api/billing/plan/checkout"];
    for (const path of open) {
      expect(await policy(path), path).toBe("allowed");
      expect(await policy(path, "POST", null), path).toBe(403);
      expect(await policy(path, "POST", other.workspaceId), path).toBe(404);
    }
    for (const path of ["/api/billing/stripe/webhook", "/api/billing/unknown", "/api/org/model-keys/unknown", "/api/org/model-keys-export", "/api/org/sandbox"])
      expect(await policy(path), path).toBe(403);
    // `?workspace=` may only repeat the checked workspace, never name personal or other billing.
    expect(await policy(`/api/billing/plan/trial?workspace=${workspaceId}`)).toBe("allowed");
    for (const named of ["workspace-1", other.workspaceId]) expect(await policy(`/api/billing/plan/trial?workspace=${named}`)).toBe(403);

    // The key route refuses the deployment's own keys by itself too, also to an owner of a workspace.
    f.sqlite.prepare("UPDATE team_workspace_memberships SET role='owner' WHERE user_id=?").run(member);
    const env = { ...f.env, MODEL_CREDENTIAL_KEY: "ab".repeat(32) } as Env;
    const save = (headers: Record<string, string>) => handleOrgModelKeys(request("/api/org/model-keys/openai", "PUT", { apiKey: "sk-company-key" }, { cookie, ...headers }), env);
    expect((await save({}))?.status).toBe(403);
    // A save asks the provider for one short answer first. No test may reach a real provider.
    vi.stubGlobal("fetch", async () => Response.json({ output: [] }));
    try {
      expect((await save({ "X-Shiba-Workspace": workspaceId }))?.status).toBe(200);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(f.sqlite.prepare("SELECT org_id FROM org_secrets").all()).toEqual([{ org_id: `team:${workspaceId}` }]);
  });

  it("opens Needs you problems, search and usage to an invited person only inside their own workspace", async () => {
    const f = fixture(), setup = await invited(f);
    await verify(f, setup.verificationUrl);
    await acceptTeamWorkspaceInvitation(f.env, member, setup.invitation.token);
    const signIn = (email: string, password: string) => request("/api/auth/sign-in/email", "POST", { email, password });
    const cookie = cookies((await native(signIn(member, "password-456"), f.env))!);
    const ownerCookie = cookies((await ownerAuth(signIn(owner, "password-123"), f.env))!);
    const { workspaceId } = setup.workspace, other = await createTeamWorkspace(f.env, owner, { name: "Other" });
    const policy = async (path: string, workspace: string | null = workspaceId) => (await enforceTeamMemberApiPolicy(
      request(path, "GET", undefined, { cookie, ...(workspace ? { "X-Shiba-Workspace": workspace } : {}) }), f.env))?.status ?? "allowed";
    for (const path of ["/api/operational-inbox", "/api/search?q=badge", "/api/palette/bots", "/api/palette/pins/1", `/api/usage/breakdown?days=30`]) {
      expect(await policy(path), path).toBe("allowed");
      expect(await policy(path, null), path).toBe(403);
      expect(await policy(path, other.workspaceId), path).toBe(404);
    }
    // The person's own runs and the deployment's approvals and automations stay closed, and so does any longer path.
    for (const path of ["/api/needs-you", "/api/needs-you/dismiss", "/api/approvals", "/api/automations", "/api/operational-inbox/x", "/api/search/x",
      "/api/palette/pins/10", "/api/palette/x", "/api/usage", "/api/usage/breakdown/x", "/api/chrome-browser/pending", "/api/v1/mcp/servers"])
      expect(await policy(path), path).toBe(403);
    expect(await policy(`/api/usage/breakdown?workspace=${workspaceId}`)).toBe("allowed");
    for (const named of ["default", other.workspaceId]) expect(await policy(`/api/usage/breakdown?workspace=${named}`), named).toBe(403);

    const room = (id: string, workspace: string, people: string[]) => {
      f.sqlite.prepare("INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at) VALUES (?,'self-hosted',?,?,'private',?,1)").run(id, workspace, id, owner);
      for (const person of people) f.sqlite.prepare(`INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,created_at)
        VALUES ('self-hosted',?,?,?,?,?,'human','member','active','["room.read"]',1)`).run(workspace, id, person, person, `human:${person}`);
      f.sqlite.prepare(`INSERT INTO collaboration_messages (message_id,tenant_id,workspace_id,room_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
        VALUES (?,'self-hosted',?,?,?,?,'human',?,1)`).run(`msg_${id}`, workspace, id, owner, `human:${owner}`, `badge in ${id}`);
      f.sqlite.prepare(`INSERT INTO collaboration_handoffs (handoff_id,tenant_id,workspace_id,room_id,task_id,sender_user_id,sender_actor_id,recipient_user_id,recipient_actor_id,root_handoff_id,depth,ancestor_handoff_ids_json,remaining_budget,granted_capabilities_json,status,created_at)
        VALUES (?,'self-hosted',?,?,'task',?,?,?,?,?,0,'[]',1,'[]','active',1)`).run(`handoff_${id}`, workspace, id, owner, `human:${owner}`, people.at(-1)!, `human:${people.at(-1)}`, `handoff_${id}`);
    };
    room("shared", workspaceId, [owner, member]);
    room("owner_only", workspaceId, [owner]);
    room("elsewhere", other.workspaceId, [owner]);
    room("slack", workspaceId, [owner, member]);
    // The linked Slack channel does not allow this audience, so the room is hidden in the room list too.
    f.sqlite.prepare(`INSERT INTO collaboration_slack_room_links (link_id,tenant_id,workspace_id,room_id,owner_user_id,team_id,channel_id,thread_ts,status,created_at)
      VALUES ('link','self-hosted',?,'slack',?,'T1','C1','1.1','active',1)`).run(workspaceId, owner);

    const env = { ...f.env, WorkOrchestrator: {}, Automations: { idFromName: (name: string) => name, get: () => ({ fetch: async () => Response.json({ automations: [
      { id: "auto_owner", name: "Owner automation", occurrences: [{ id: "one", scheduledAt: 1, outcome: "error" }] }] }) }) } } as unknown as Env;
    const inbox = async (session: string, workspace: string) => {
      const response = (await handleOperationalInbox(request("/api/operational-inbox", "GET", undefined, { cookie: session, "X-Shiba-Workspace": workspace }), env))!;
      return { status: response.status, ids: response.ok ? (await response.json() as { items: { id: string }[]; incomplete: boolean }).items.map((item) => item.id).sort() : [] };
    };
    expect(await inbox(cookie, workspaceId)).toEqual({ status: 200, ids: ["delegation:handoff_shared"] });
    expect((await inbox(cookie, other.workspaceId)).status).toBe(404);
    // The same sources do hold the owner's items: the rule, not an empty source, keeps them out above.
    expect((await inbox(ownerCookie, workspaceId)).ids).toEqual(expect.arrayContaining(["approval:appr_owner", "automation:auto_owner:one", "orphaned-run:run_owner", "delegation:handoff_owner_only"]));

    const search = async (session: string, workspace: string) => {
      const response = (await handleSearch(request("/api/search?q=badge", "GET", undefined, { cookie: session, "X-Shiba-Workspace": workspace }), env))!;
      return { status: response.status, rooms: response.ok ? (await response.json() as { chats: { roomId: string }[] }).chats.map((hit) => hit.roomId).sort() : [] };
    };
    expect(await search(cookie, workspaceId)).toEqual({ status: 200, rooms: ["shared"] });
    expect((await search(cookie, other.workspaceId)).status).toBe(403);
    expect((await search(ownerCookie, workspaceId)).rooms).toEqual(["owner_only", "shared"]);
  });
});
