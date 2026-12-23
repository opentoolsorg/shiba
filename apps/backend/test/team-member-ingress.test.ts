import { createWorkspaceNotification } from "../src/notifications/notifications-store.js";
import { applyAllMigrations } from "./fixtures/all-migrations.js";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCompanyBrainEnabled } from "../src/brain/brain-ingest.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import type { Env } from "../src/env.js";
import worker from "../src/index.js";
import {
  createTeamWorkspace,
  createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { TEST_ACCESS_AUD, verifiedAccessHeaders } from "./fixtures/access-identity.js";
import { applyEmailOutboxSchema } from "./fixtures/email-outbox-schema.js";

const routing = vi.hoisted(() => ({ getAgentByName: vi.fn(), routeAgentRequest: vi.fn() }));
vi.mock("agents/routing", () => routing);
vi.mock("@cloudflare/sandbox", () => ({
  Sandbox: class {},
  ContainerProxy: class {},
  proxyToSandbox: vi.fn().mockResolvedValue(null),
  getSandbox: vi.fn(),
}));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("../src/agents/orchestrator.js", () => ({ WorkOrchestrator: class {} }));

const BASE = "https://team-ingress.example.test",
  OWNER = "owner@example.test",
  MEMBER = "member@example.test";
const databases: DatabaseSync[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const database of databases.splice(0)) database.close();
});

function fixture() {
  const sqlite = new DatabaseSync(":memory:"); applyAllMigrations(sqlite);
  applyEmailOutboxSchema(sqlite);
  databases.push(sqlite);
  const bindValue = (value: unknown): never =>
    (value instanceof Date
      ? value.getTime()
      : typeof value === "boolean"
        ? Number(value)
        : (value ?? null)) as never;
  const prepared = (sql: string, params: unknown[] = []) => ({
    bind: (...args: unknown[]) => prepared(sql, args),
    async all() {
      const results = sqlite.prepare(sql).all(...params.map(bindValue));
      return {
        results,
        meta: { changes: Number(sqlite.prepare("SELECT changes() AS c").get()?.c) },
      };
    },
    async run() {
      return this.all();
    },
    async first() {
      return sqlite.prepare(sql).get(...params.map(bindValue)) ?? null;
    },
  });
  const database = {
    prepare: (sql: string) => prepared(sql),
    exec: (sql: string) => sqlite.exec(sql),
    async batch(statements: ReturnType<typeof prepared>[]) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.all());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  const send = vi.fn(async (_mail: unknown) => {});
  const memoryNames: string[] = [];
  const env = {
    AGENT_AUDIT: database,
    BETTER_AUTH_SECRET: "i".repeat(32),
    BETTER_AUTH_URL: BASE,
    BETTER_AUTH_BOOTSTRAP_TOKEN: "fixture-ingress-bootstrap",
    BETTER_AUTH_VERIFICATION_FROM: "auth@example.test",
    ACCESS_AUD: TEST_ACCESS_AUD,
    REQUIRE_ACCESS: "1",
    SEND_EMAIL: { send },
    WorkOrchestrator: {},
    Memory: {
      idFromName: (name: string) => {
        memoryNames.push(name);
        return name;
      },
      get: () => ({ fetch: async () => Response.json({ sources: ["Synthetic member source"] }) }),
    },
  } as unknown as Env;
  routing.getAgentByName.mockReset().mockImplementation(async () => {
    throw new Error("Unexpected orchestrator access");
  });
  routing.routeAgentRequest.mockReset().mockResolvedValue(null);
  // Email delivery is a binding fixture. No provider, credential or remote send is exercised.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("Unexpected network access");
    }),
  );
  return { env, sqlite, send, memoryNames };
}

function request(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(`${BASE}${path}`, {
    method,
    headers: { origin: BASE, "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function cookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}
async function bootstrap(f: ReturnType<typeof fixture>) {
  const response = await worker.fetch(
    request(
      "/api/auth/sign-up/email",
      "POST",
      { name: "Owner", email: OWNER, password: "owner-password-123" },
      { "x-shiba-bootstrap-token": "fixture-ingress-bootstrap" },
    ),
    f.env,
  );
  expect(response.status).toBe(200);
  expect(f.send).toHaveBeenCalledTimes(1);
  const owned = f.send.mock.calls[0]?.[0] as { to?: string; text?: string } | undefined;
  expect(owned?.to).toBe(OWNER);
  expect(owned?.text).toContain("?verify=bootstrap#bootstrapVerification=");
  f.send.mockClear();
  return cookies(response);
}
async function member(f: ReturnType<typeof fixture>) {
  const ownerCookie = await bootstrap(f);
  const workspace = await createTeamWorkspace(f.env, OWNER, { name: "Release team" });
  const invitation = await createTeamWorkspaceInvitation(f.env, workspace.workspaceId, OWNER, {
    email: MEMBER,
    role: "member",
  });
  const registered = await worker.fetch(
    request(
      "/api/auth/sign-up/email",
      "POST",
      { name: "Member", email: MEMBER, password: "member-password-456", callbackURL: "/app/" },
      { "x-shiba-workspace-invitation": invitation.token },
    ),
    f.env,
  );
  expect(registered.status).toBe(200);
  const mail = f.send.mock.calls[0]?.[0] as { text?: string } | undefined;
  const verificationUrl = mail?.text?.match(/https:\/\/\S+/)?.[0];
  if (!verificationUrl) throw new Error("Fixture verification email is missing its URL.");
  expect((await worker.fetch(new Request(verificationUrl), f.env)).status).toBe(302);
  const signedIn = await worker.fetch(
    request("/api/auth/sign-in/email", "POST", { email: MEMBER, password: "member-password-456" }),
    f.env,
  );
  expect(signedIn.status).toBe(200);
  const cookie = cookies(signedIn);
  const accepted = await worker.fetch(
    request("/api/workspaces/invitations/accept", "POST", { token: invitation.token }, { cookie }),
    f.env,
  );
  expect(accepted.status).toBe(200);
  return { workspace, cookie, ownerCookie };
}

describe("full Worker ingress for restricted native team members", () => {
  it("rejects forged automatic-read permits before native auth, storage or agent lookup", async () => {
    const f = fixture();
    const prepare = vi.fn(() => { throw new Error("Unauthorized storage lookup"); });
    const env = { ...f.env, AGENT_AUDIT: { prepare } } as unknown as Env;
    const response = await worker.fetch(request("/internal/founder-automatic-read/permit", "POST", {
      stage: "dispatch", requestDigest: "a".repeat(64), capability: "forged.signature",
    }), env);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden." });
    expect(prepare).not.toHaveBeenCalled();
    expect(routing.getAgentByName).not.toHaveBeenCalled();
    expect(routing.routeAgentRequest).not.toHaveBeenCalled();
  });

  it("routes funded text through native member policy without a legacy orchestrator or implicit billing", async () => {
    const f = fixture(), m = await member(f);
    const anonymousProbe = await worker.fetch(request("/api/__shiba_preview_auth_probe__"), f.env);
    expect(anonymousProbe.status).toBe(401);
    const path = "/api/team-model-sessions/state?roomId=not-a-room";
    const missingWorkspace = await worker.fetch(request(path, "GET", undefined, { cookie: m.cookie }), f.env);
    expect(missingWorkspace.status).toBe(403);
    const response = await worker.fetch(request(path, "GET", undefined, {
      cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId,
    }), f.env);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "team_model_room_required" });
    const desktop = await worker.fetch(request("/api/shared-computers/state?roomId=not-a-room", "GET", undefined, {
      cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId,
    }), f.env);
    expect(desktop.status).toBe(400);
    expect(await desktop.json()).toEqual({ error: "shared_computer_room_required" });
    const installation = await worker.fetch(request("/api/slack/installations", "GET", undefined, {
      cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId,
    }), f.env);
    expect(installation.status).toBe(403);
    expect(await installation.json()).toEqual({ error: "slack_installation_native_owner_required" });
    const teamsSync = await worker.fetch(request("/api/teams/sync", "GET", undefined, {
      cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId,
    }), f.env);
    expect(teamsSync.status).toBe(200);
    expect(await teamsSync.json()).toMatchObject({ workspaceId: m.workspace.workspaceId, connection: null });
    const operatorRoute = await worker.fetch(request("/api/providers/codex/connect", "POST", {}, {
      cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId,
    }), f.env);
    expect(operatorRoute.status).toBe(403);
    expect(routing.getAgentByName).not.toHaveBeenCalled();
    expect(routing.routeAgentRequest).not.toHaveBeenCalled();
  });

  it("completes Teams member OAuth through the durable sync state schema", async () => {
    const f = fixture(), m = await member(f);
    const tenantId = "00000000-0000-0000-0000-000000000002";
    Object.assign(f.env, {
      TEAMS_APP_ID: "00000000-0000-0000-0000-000000000001",
      TEAMS_APP_PASSWORD: "fixture-teams-secret",
      TEAMS_APP_TENANT_ID: tenantId,
      TEAMS_WORKSPACE_ID: m.workspace.workspaceId,
      TEAMS_GRAPH_OAUTH_REDIRECT_URI: `${BASE}/api/teams/sync/member/callback`,
      SLACK_INSTALLATION_KEYRING: JSON.stringify({ activeKeyId: "v1", keys: { v1: "11".repeat(32) } }),
    });
    f.sqlite.prepare("INSERT INTO sync_connections (connection_id,tenant_id,workspace_id,provider,external_workspace_id,installation_id,connected_by_user_id,auto_link,status,connected_at,updated_at) VALUES (?,?,?,?,?,?,?,?, 'connected',?,?)")
      .run("conn1", "self-hosted", m.workspace.workspaceId, "teams", tenantId, "teams:install", MEMBER, 0, 1, 1);
    f.sqlite.prepare("UPDATE team_workspace_memberships SET role='owner' WHERE workspace_id=? AND user_id=?").run(m.workspace.workspaceId, MEMBER);
    const reconnect = await worker.fetch(request("/api/teams/sync/connect", "POST", { requestId: "req-teams-connect" }, {
      cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId,
    }), f.env);
    expect(reconnect.status, await reconnect.clone().text()).toBe(200);
    const begin = await worker.fetch(request("/api/teams/sync/member/begin", "POST", { requestId: "req-teams-oauth", consent: true }, {
      cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId,
    }), f.env);
    expect(begin.status, await begin.clone().text()).toBe(200);
    const began = await begin.json() as { authorizationUrl: string };
    const authorization = new URL(began.authorizationUrl);
    expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorization.searchParams.get("code_challenge")).toBeTruthy();
    const pending = f.sqlite.prepare("SELECT * FROM sync_member_oauth").get()!;
    expect(pending).toMatchObject({ connection_id: "conn1", request_id: "req-teams-oauth", state: "pending" });
    expect(pending.input_hash).toMatch(/^[a-f0-9]{64}$/);
    const expectedMemberScopes = ["offline_access", "openid", "profile", "User.Read", "ChannelMessage.Send", "ChannelMessage.ReadWrite"];
    expect(JSON.parse(String(pending.scopes_json))).toEqual(expectedMemberScopes);

    const graphFetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("login.microsoftonline.com")) return Response.json({ access_token: "teams-access", refresh_token: "teams-refresh", scope: expectedMemberScopes.join(" ") });
      if (url.includes("graph.microsoft.com")) return Response.json({ id: "graph-user", displayName: "Member" });
      throw new Error(`Unexpected network access: ${url}`);
    });
    vi.stubGlobal("fetch", graphFetch);
    const callback = await worker.fetch(new Request(`${BASE}/api/teams/sync/member/callback?state=${authorization.searchParams.get("state")}&code=fixture-code`), f.env);
    expect(callback.status, await callback.clone().text()).toBe(303);
    const tokenInit = graphFetch.mock.calls[0]?.[1] as RequestInit | undefined;
    const verifier = new URLSearchParams(String(tokenInit?.body)).get("code_verifier") ?? "";
    expect(verifier).toHaveLength(96);
    const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
    expect(challenge).toBe(authorization.searchParams.get("code_challenge"));
    expect(f.sqlite.prepare("SELECT state,verifier_cipher FROM sync_member_oauth").get()).toEqual({ state: "completed", verifier_cipher: "" });
    expect(f.sqlite.prepare("SELECT provider,external_user_id,status FROM sync_member_accounts").get()).toEqual({ provider: "teams", external_user_id: "graph-user", status: "active" });
  });

  it("strips a forged Access owner identity before policy even when the invited account is verified", async () => {
    const f = fixture(),
      m = await member(f);
    const headers = {
      cookie: m.cookie,
      "X-Shiba-Workspace": m.workspace.workspaceId,
      "CF-Access-Authenticated-User-Email": OWNER,
    };
    const who = await worker.fetch(request("/api/whoami", "GET", undefined, headers), f.env);
    expect(await who.json()).toMatchObject({ agent: MEMBER, teamMember: true });
    for (const [path, method] of [
      ["/api/api-keys", "GET"],
      ["/api/unknown-admin", "GET"],
      ["/api/providers/codex/connect", "POST"],
      ["/oauth/authorize", "GET"],
      ["/mcp", "GET"],
    ] as const) {
      const response = await worker.fetch(
        request(path, method, method === "POST" ? { mode: "api-key" } : undefined, headers),
        f.env,
      );
      expect(response.status, path).toBe(403);
    }
    const malformedJwt = await worker.fetch(
      request("/api/api-keys", "GET", undefined, {
        ...headers,
        "Cf-Access-Jwt-Assertion": "forged.token.value",
      }),
      f.env,
    );
    expect(malformedJwt.status).toBe(403);
    expect(routing.getAgentByName).not.toHaveBeenCalled();
  });

  it.each([["room", `room_${"a".repeat(24)}`], ["channel", `chn_${"a".repeat(20)}`], ["direct message", `dm_${"a".repeat(20)}`]])(
    "lets an invited member open the live connection of a %s with the query selector", async (_kind, roomId) => {
      const f = fixture(),
        m = await member(f);
      const open = (workspaceId: string) => worker.fetch(
        new Request(`${BASE}/api/collaboration/rooms/${roomId}/realtime?viewer=22222222-2222-4222-8222-222222222222&workspaceId=${workspaceId}`, {
          headers: { origin: BASE, cookie: m.cookie, Upgrade: "websocket" },
        }),
        f.env,
      );
      // The member policy lets the socket through. The room's own membership check answers next.
      const reached = await open(m.workspace.workspaceId);
      expect(reached.status).toBe(404);
      expect(await reached.json()).toEqual({ error: "Room not found." });
      const foreign = await open(`ws_${"f".repeat(24)}`);
      expect(await foreign.json()).toMatchObject({ code: "team_workspace_unavailable" });
    });

  it("lets an invited member read and close only their own notices", async () => {
    const f = fixture(),
      m = await member(f);
    const { workspaceId } = m.workspace;
    for (const userId of [MEMBER, OWNER]) await createWorkspaceNotification(f.env, {
      tenantId: "self-hosted", workspaceId, userId, kind: "mention", title: `For ${userId}`, createdAt: 1, notificationId: `ntf_${userId}`,
    });
    const headers = { cookie: m.cookie, "X-Shiba-Workspace": workspaceId };
    const call = (path: string, method = "GET", body?: unknown, extra = headers) =>
      worker.fetch(request(`/api/workspace-notifications${path}`, method, body, extra), f.env);
    const list = await call("");
    expect(list.status).toBe(200);
    expect((await list.json() as { notifications: Array<{ title: string }> }).notifications.map((item) => item.title)).toEqual([`For ${MEMBER}`]);
    expect((await call(`/ntf_${MEMBER}/read`, "POST", {})).status).toBe(200);
    expect((await call(`/ntf_${OWNER}/read`, "POST", {})).status).toBe(404);
    expect((await call("/checkins/workspace", "PUT", { minutesSavedPerRun: 5 })).status).toBe(403);
    expect((await call("", "GET", undefined, { cookie: m.cookie, "X-Shiba-Workspace": `ws_${"f".repeat(24)}` })).status).toBe(404);
  });

  it("lets an invited member load the read-only Library list", async () => {
    const f = fixture(),
      m = await member(f);
    const headers = { cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId };
    const list = await worker.fetch(request("/api/library", "GET", undefined, headers), f.env);
    expect(list.status).toBe(200);
    expect(await list.json()).not.toMatchObject({ code: "deployment_operator_required" });
  });

  it("lets an invited member read the company brain of the selected workspace", async () => {
    const f = fixture(),
      m = await member(f);
    const env = { ...f.env, SHIBA_COMPANY_BRAIN: "1" } as Env;
    const headers = { cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId };
    // The member reads the workspace switch but cannot change it; the owner turned it on.
    const settings = await worker.fetch(request("/api/brain/settings", "GET", undefined, headers), env);
    expect(await settings.json()).toEqual({ enabled: false, canEdit: false });
    await setCompanyBrainEnabled(env, m.workspace.workspaceId, true, OWNER);
    const list = await worker.fetch(request("/api/brain/entities", "GET", undefined, headers), env);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ entities: [] });
    const unselected = await worker.fetch(
      request("/api/brain/entities", "GET", undefined, { cookie: m.cookie }),
      env,
    );
    expect(await unselected.json()).toMatchObject({ code: "team_workspace_required" });
  });

  it("never lets an invited member read Library attachment bytes", async () => {
    const f = fixture(),
      m = await member(f);
    const headers = { cookie: m.cookie, "X-Shiba-Workspace": m.workspace.workspaceId };
    routing.getAgentByName.mockClear();
    const bytes = await worker.fetch(request("/api/library/run-attachments/run-1/0", "GET", undefined, headers), f.env);
    expect(bytes.status).toBe(403);
    expect(await bytes.json()).toMatchObject({ code: "deployment_operator_required" });
    expect(routing.getAgentByName).not.toHaveBeenCalled();
  });

  it("denies global approvals before any owner or shared-default orchestrator lookup", async () => {
    const f = fixture(),
      m = await member(f);
    // An occupational/workspace owner role does not change native account provenance.
    f.sqlite
      .prepare("UPDATE team_workspace_memberships SET role='owner' WHERE user_id=?")
      .run(MEMBER);
    const response = await worker.fetch(
      request("/api/approvals", "GET", undefined, {
        cookie: m.cookie,
        "X-Shiba-Workspace": m.workspace.workspaceId,
        "CF-Access-Authenticated-User-Email": OWNER,
      }),
      f.env,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "deployment_operator_required" });
    expect(routing.getAgentByName).not.toHaveBeenCalled();
    expect(routing.routeAgentRequest).not.toHaveBeenCalled();
  });

  it.each(["admin", "owner"])("refuses an invited workspace %s a run before it saves a handoff or a goal room", async (role) => {
    const f = fixture(),
      m = await member(f);
    const { workspaceId } = m.workspace;
    f.sqlite.prepare("UPDATE team_workspace_memberships SET role=? WHERE user_id=?").run(role, MEMBER);
    const headers = { cookie: m.cookie, "X-Shiba-Workspace": workspaceId };
    const call = (path: string, method = "GET", body?: unknown) =>
      worker.fetch(request(path, method, body, headers), f.env);
    const employee = await createCustomAgent(f.env, `team:${workspaceId}`, "writer", {
      name: "Writer", harness: "opencode", instructions: "Write short briefs.",
    });
    const created = await call("/api/collaboration/rooms", "POST", { title: "Launch" });
    const { room } = await created.json() as { room: { roomId: string } };
    const added = await call(`/api/collaboration/rooms/${room.roomId}/agents`, "POST", { profileId: employee.id, profileVersion: employee.version });
    expect(added.status).toBe(201);
    const ask = { taskId: "launch-brief", task: "Write the launch brief.",
      executionTarget: { kind: "artifact-workspace", expectedDeliverables: ["reports/brief.md"] } };
    const refused = await call(`/api/collaboration/rooms/${room.roomId}/handoffs`, "POST",
      { ...ask, handoffId: "ho_invited_run", recipientActorId: `agent:${employee.id}` });
    expect(refused.status).toBe(403);
    const shared = await (await call(`/api/collaboration/rooms/${room.roomId}`)).json() as { handoffs: unknown[] };
    expect(shared.handoffs).toEqual([]);
    expect(await refused.json()).toEqual({ code: "deployment_operator_required", error: expect.stringContaining("joined by invitation") });

    const planned = await call("/api/employee-goals", "POST", {
      leadEmployeeId: employee.id, leadEmployeeVersion: employee.version, outcome: "Publish the brief",
      deliverableContract: { kind: "workspace-files", requiredPaths: ["reports/brief.md"] },
      plan: { summary: "Write it, then review it.", executionLaneKind: "artifact-workspace", tasks: [], requiredResources: [], questions: [] },
    });
    const { goal } = await planned.json() as { goal: { goalId: string; revision: number } };
    const run = await call(`/api/employee-goals/${goal.goalId}/execute`, "POST", { expectedRevision: goal.revision });
    expect(run.status).toBe(403);
    expect(await run.json()).toMatchObject({ code: "deployment_operator_required" });
    expect(f.sqlite.prepare("SELECT COUNT(*) AS count FROM collaboration_rooms").get()).toEqual({ count: 1 });
    expect(routing.getAgentByName).not.toHaveBeenCalled();
  });

  it("preserves verified Access operator precedence while an invited cookie is also present", async () => {
    const f = fixture(),
      m = await member(f);
    const headers = await verifiedAccessHeaders(OWNER);
    const response = await worker.fetch(
      request("/api/whoami", "GET", undefined, { cookie: m.cookie, ...headers }),
      f.env,
    );
    const body = await response.json() as { agent: string; auth: "access" | "better-auth" | "none"; teamMember?: boolean };
    expect(body).toMatchObject({ agent: OWNER, auth: "access" });
    expect(body.teamMember).toBeUndefined();
    expect(routing.getAgentByName).not.toHaveBeenCalled();
  });

  it("cannot use an invitation for an existing owner email to replace its account or password", async () => {
    const f = fixture(),
      m = await member(f);
    const invitation = await createTeamWorkspaceInvitation(f.env, m.workspace.workspaceId, OWNER, {
      email: OWNER,
      role: "owner",
    });
    const before = f.sqlite
      .prepare('SELECT id,email,emailVerified FROM "user" WHERE email=?')
      .get(OWNER);
    const signup = await worker.fetch(
      request(
        "/api/auth/sign-up/email",
        "POST",
        {
          name: "Claimed owner",
          email: OWNER,
          password: "replacement-password-123",
          emailVerified: true,
        },
        { "x-shiba-workspace-invitation": invitation.token },
      ),
      f.env,
    );
    expect(signup.status).toBe(422);
    expect(cookies(signup)).toBe("");
    expect(
      f.sqlite.prepare('SELECT id,email,emailVerified FROM "user" WHERE email=?').get(OWNER),
    ).toEqual(before);
    const badSignIn = await worker.fetch(
      request("/api/auth/sign-in/email", "POST", {
        email: OWNER,
        password: "replacement-password-123",
      }),
      f.env,
    );
    expect(badSignIn.status).toBe(401);
    const who = await worker.fetch(
      request("/api/whoami", "GET", undefined, { cookie: m.cookie }),
      f.env,
    );
    expect(await who.json()).toMatchObject({ agent: MEMBER, teamMember: true });
    expect(
      f.sqlite.prepare("SELECT email FROM shiba_auth_account_policy WHERE kind='bootstrap'").all(),
    ).toEqual([{ email: OWNER }]);
  });

  it("self-invitation cannot promote an existing invited identity or redirect its private memory", async () => {
    const f = fixture(),
      m = await member(f);
    const ownWorkspace = await createTeamWorkspace(f.env, MEMBER, {
      name: "Member's own workspace",
    });
    const invitation = await createTeamWorkspaceInvitation(
      f.env,
      ownWorkspace.workspaceId,
      MEMBER,
      { email: MEMBER, role: "owner" },
    );
    const accepted = await worker.fetch(
      request(
        "/api/workspaces/invitations/accept",
        "POST",
        { token: invitation.token },
        { cookie: m.cookie },
      ),
      f.env,
    );
    expect(accepted.status).toBe(404);
    expect(
      f.sqlite.prepare("SELECT kind FROM shiba_auth_account_policy WHERE email=?").get(MEMBER)
        ?.kind,
    ).toBe("invited");
    const headers = {
      cookie: m.cookie,
      "X-Shiba-Workspace": ownWorkspace.workspaceId,
      "CF-Access-Authenticated-User-Email": OWNER,
    };
    expect(
      (await worker.fetch(request("/api/api-keys", "GET", undefined, headers), f.env)).status,
    ).toBe(403);
    const memory = await worker.fetch(
      request(`/api/memory/sources?owner=${encodeURIComponent(OWNER)}`, "GET", undefined, headers),
      f.env,
    );
    expect(memory.status).toBe(200);
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(MEMBER))),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    expect(f.memoryNames).toEqual([`owner-memory:${hash}`]);
    expect(await memory.json()).toMatchObject({ sources: ["Synthetic member source"] });
    expect(routing.getAgentByName).not.toHaveBeenCalled();
  });
});
