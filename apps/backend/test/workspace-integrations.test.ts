import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Env } from "../src/env.js";
import { handleWorkspaceIntegrations } from "../src/workspace-integrations-routes.js";
import { handleIntegrationProviderRoutes } from "../src/integrations-provider-routes.js";
import { getIntegrationProvider } from "../src/integrations/runtime.js";
import { ConnectorProviderError } from "../src/ports/connector/errors.js";
import { createTeamWorkspace, createTeamWorkspaceInvitation, acceptTeamWorkspaceInvitation, getTeamWorkspaceMembership } from "../src/team-workspaces-store.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import { openConnectorConnectionName, openConnectorWorkspaceConnectionName } from "../src/integrations/openconnector-provider.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { CREDENTIAL_INPUT_UNAVAILABLE } from "../src/integrations/action-input-policy.js";
import { resetConnectionTestCooldownForTests } from "../src/connection-test.js";
import { updateWorkspaceSharingPolicy } from "../src/governance/governance-store.js";

const actor = vi.hoisted(() => ({ email: "owner@example.test", native: true, accounts: {} as Record<string, string>, nativeReads: 0, afterNativeRead: undefined as (() => void) | undefined }));
vi.mock("@shiba/auth/better-auth", async (original) => ({ ...await original<typeof import("@shiba/auth/better-auth")>(),
  resolveBetterAuthSessionAccount: async () => {
    actor.nativeReads++; actor.afterNativeRead?.();
    return actor.native && actor.accounts[actor.email]
      ? { policy: { accountId: actor.accounts[actor.email], email: actor.email, kind: "invited", createdAt: 1 }, emailVerified: true } : null;
  },
}));
vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: async () => true, resolveUserId: async () => actor.email,
}));
vi.mock("../src/gmail-routes.js", async (original) => ({ ...await original<typeof import("../src/gmail-routes.js")>(), gmailOwner: async () => actor.email }));
const OWNER = "owner@example.test", MEMBER = "member@example.test", ADMIN = "admin@example.test";
beforeEach(() => { actor.email = OWNER; actor.native = true; actor.accounts = {}; actor.nativeReads = 0; actor.afterNativeRead = undefined; });
afterEach(() => { vi.restoreAllMocks(); });
type Account = { id: string; service: string; connectionName: string; configured: boolean; virtual: boolean; oauthAuthorizationId: string; profile: { displayName: string } };
async function fixture(service = "github", inputSchema: Record<string, unknown> = { type: "object", properties: { title: { type: "string" } } }) {
  const db = customAgentD1();
  for (const email of [OWNER, MEMBER, ADMIN, "other-owner@example.test"]) {
    const accountId = crypto.randomUUID(); actor.accounts[email] = accountId;
    db.sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(accountId, email);
    db.sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(accountId, email);
  }
  const accounts: Account[] = [{ id: "private-owned-row", service: "github", connectionName: await openConnectorConnectionName(OWNER), configured: true, virtual: false,
    oauthAuthorizationId: "private-consent", profile: { displayName: "Private account must stay private" } }];
  let pending: { state: string; service: string; connectionName: string } | undefined;
  let afterAccountRead: (() => void) | undefined;
  let rejectAction = false;
  let holdAction: ((response: Response) => void) | undefined;
  let pendingAction: Promise<Response> | undefined;
  let actionArrived: (() => void) | undefined;
  const effects: unknown[] = [];
  /** Fixture sibling HTTP only. No OAuth server, vendor account or action is contacted. */
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/connections" && init?.method !== "DELETE") {
      const snapshot = structuredClone(accounts); afterAccountRead?.(); afterAccountRead = undefined;
      return Response.json(snapshot);
    }
    if (url.pathname === `/v1/providers/${service}/setup`) return Response.json({ success: true, data: { service, oauthClient: { configured: true, missingFields: [] } } });
    if (url.pathname === "/api/providers") return Response.json([{ service, displayName: "Fixture app", authTypes: ["oauth2"] }]);
    if (url.pathname === "/api/oauth/authorizations") {
      const body = JSON.parse(String(init?.body)) as { service: string; connectionName: string };
      pending = { ...body, state: crypto.randomUUID() };
      expect(body.connectionName.startsWith("w_")).toBe(true);
      return Response.json({ state: pending.state, authorizationUrl: `https://oauth.vendor.example/authorize?state=${pending.state}` });
    }
    if (url.pathname === `/api/connections/${service}` && init?.method === "DELETE") {
      const body = JSON.parse(String(init.body)) as { connectionName: string };
      for (let index = accounts.length - 1; index >= 0; index -= 1) if (accounts[index]?.connectionName === body.connectionName) accounts.splice(index, 1);
      return Response.json({ ok: true });
    }
    const action = { id: `${service}.create_issue`, service, name: "Create issue", description: "Fixture write", inputSchema };
    if (url.pathname === "/v1/actions/search") return Response.json({ success: true, data: [action] });
    if (url.pathname === `/v1/actions/${action.id}`) {
      if (init?.method !== "POST") return Response.json({ success: true, data: action });
      expect(new Headers(init.headers).get("x-oo-connector-alias")).toMatch(/^w_/);
      effects.push(JSON.parse(String(init.body)));
      actionArrived?.();
      if (rejectAction) throw new Error("Unknown action transport fixture");
      if (pendingAction) return pendingAction;
      return Response.json({ success: true, data: { id: "shared-result", title: "Created with exact consent" } });
    }
    throw new Error(`Unexpected fixture URL ${url.pathname}`);
  });
  const env = { AGENT_AUDIT: db.database, OPEN_CONNECTOR: { fetch: transport }, OPEN_CONNECTOR_ADMIN_TOKEN: "fixture-admin", OPEN_CONNECTOR_RUNTIME_TOKEN: "fixture-runtime" } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Workspace A" });
  const other = await createTeamWorkspace(env, "other-owner@example.test", { name: "Workspace B" });
  for (const [email, role] of [[MEMBER, "member"], [ADMIN, "admin"]] as const) {
    const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email, role });
    await acceptTeamWorkspaceInvitation(env, email, invitation.token);
  }
  const employee = await createCustomAgent(env, `team:${workspace.workspaceId}`, "workspace-helper", { name: "Shared helper", instructions: "Use explicit shared account requests", harness: "opencode" });
  const request = (path: string, method = "GET", body?: unknown, space = workspace.workspaceId) => new Request(`https://shiba.test/api/workspace-integrations${path}`, {
    method, headers: { Origin: "https://shiba.test", "Content-Type": "application/json", "X-Shiba-Workspace": space }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const call = async (path: string, method = "GET", body?: unknown, space?: string) => {
    const response = await handleWorkspaceIntegrations(request(path, method, body, space), env);
    return { response: response!, body: await response!.json() as Record<string, unknown> };
  };
  const connect = async () => {
    actor.email = OWNER;
    const created = await call("/connect", "POST", { providerKey: service, audienceConsent: "workspace-members" });
    expect(created.response.status, JSON.stringify(created.body)).toBe(201);
    const connection = created.body.connection as { id: string; version: number };
    const consent = pending!;
    accounts.push({ id: "workspace-upstream-row", service: consent.service, connectionName: consent.connectionName, configured: true, virtual: false, oauthAuthorizationId: consent.state, profile: { displayName: "Explicit workspace-shared account" } });
    const input = { expectedVersion: connection.version, pendingId: created.body.pendingId, authorizationFingerprint: created.body.authorizationFingerprint };
    const linked = await call(`/connections/${connection.id}/reconcile`, "POST", input);
    expect(linked.response.status, JSON.stringify(linked.body)).toBe(200);
    return { connection: linked.body.connection as { id: string; version: number }, input };
  };
  const grant = async (connection: { id: string; version: number }, manager = OWNER) => {
    actor.email = manager;
    const member = await getTeamWorkspaceMembership(env, workspace.workspaceId, MEMBER);
    const result = await call(`/connections/${connection.id}/grants`, "PUT", { employeeId: employee.id, employeeVersion: employee.version, actorId: MEMBER,
      actorMembershipVersion: member!.version, expectedConnectionVersion: connection.version, expectedGrantVersion: null, permissions: ["discover", "execute"] });
    expect(result.response.status, JSON.stringify(result.body)).toBe(200);
  };
  const actionRequest = async (connection: { id: string }, args: Record<string, unknown> = { title: "Exact human approved title" }) => {
    actor.email = MEMBER;
    return call(`/connections/${connection.id}/actions/request`, "POST", { employeeId: employee.id, employeeVersion: employee.version,
      actionId: `${service}.create_issue`, arguments: args, requestId: crypto.randomUUID() });
  };
  return { ...db, env, workspace, other, employee, request, call, connect, grant, actionRequest, effects, transport, accounts,
    afterAccountRead(fn: () => void) { afterAccountRead = fn; }, unknownAction() { rejectAction = true; },
    answerAction(status: number) { pendingAction = Promise.resolve(new Response(null, { status })); },
    holdAction() { pendingAction = new Promise<Response>((resolve) => { holdAction = resolve; }); return new Promise<void>((resolve) => { actionArrived = resolve; }); },
    releaseAction() { holdAction!(Response.json({ success: true, data: { id: "held-result" } })); } };
}
describe("workspace-shared connections with real route/SQLite and fixture sibling HTTP", { timeout: 20_000 }, () => {
  it.each(["required credential", "supplied credential", "safe schema"])("blocks Google Ads credential inputs before shared approval storage: %s", async (scenario) => {
    const f = await fixture("googleads", scenario === "required credential" ? { type: "object", properties: { developerToken: { type: "string" } }, required: ["developerToken"] } : { type: "object", properties: { customerId: { type: "string" } } });
    const { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection, scenario === "supplied credential" ? { developerToken: "fixture-do-not-persist" } : { customerId: "fixture" });
    expect(requested.response.status).toBe(scenario === "safe schema" ? 202 : 409);
    if (scenario !== "safe schema") expect(requested.body).toEqual({ error: CREDENTIAL_INPUT_UNAVAILABLE });
    const approvals = f.sqlite.prepare("SELECT arguments_json FROM workspace_app_approvals").all();
    expect(approvals).toHaveLength(scenario === "safe schema" ? 1 : 0);
    expect(JSON.stringify([requested.body, approvals])).not.toContain("fixture-do-not-persist");
    expect(f.effects).toHaveLength(0);
    actor.email = MEMBER;
    const discovered = await f.call(`/connections/${connection.id}/actions?employeeId=${f.employee.id}&employeeVersion=${f.employee.version}`);
    expect(discovered.response.status).toBe(200);
    expect(JSON.stringify(discovered.body)).not.toContain("developerToken");
    expect(discovered.body.actions).toHaveLength(scenario === "required credential" ? 0 : 1);
  });
  it("records pending provider revocation as unknown rather than revocation-complete", async () => {
    const f = await fixture(), { connection } = await f.connect();
    const provider = getIntegrationProvider(f.env);
    const spy = vi.spyOn(provider, "disconnect").mockRejectedValue(new ConnectorProviderError("Upstream credential revocation is still in progress.", "revocation_pending", 503, "job_test_123"));
    const disconnected = await f.call(`/connections/${connection.id}/disconnect`, "POST", { expectedVersion: connection.version });
    expect(disconnected.response.status).toBe(503);
    expect(disconnected.body).toMatchObject({ error: "workspace_disconnect_revocation_pending", revocationJobId: "job_test_123" });
    expect(disconnected.body.detail).toContain("revocation");
    expect(spy).toHaveBeenCalled();
  });

  describe("clearing an unclear disconnect", () => {
    const pendingRevocation = () => new ConnectorProviderError("Deleted, but revocation could not be confirmed.", "revocation_pending");
    const row = (f: Awaited<ReturnType<typeof fixture>>, id: string) => f.sqlite.prepare("SELECT state,version FROM workspace_app_connections WHERE id=?").get(id) as { state: string; version: number };
    const disconnect = (f: Awaited<ReturnType<typeof fixture>>, id: string) => { actor.email = OWNER; return f.call(`/connections/${id}/disconnect`, "POST", { expectedVersion: row(f, id).version }); };
    /** Connected, then left `unknown` by a first disconnect that could not confirm revocation. */
    const unclear = async (deleted: boolean) => {
      const f = await fixture(), { connection } = await f.connect();
      const spy = vi.spyOn(getIntegrationProvider(f.env), "disconnect").mockImplementation(async () => {
        if (deleted) f.accounts.splice(f.accounts.findIndex((account) => account.id === "workspace-upstream-row"), 1);
        throw pendingRevocation();
      });
      const first = await disconnect(f, connection.id);
      expect([first.response.status, first.body.error, row(f, connection.id).state]).toEqual([503, "workspace_disconnect_revocation_pending", "unknown"]);
      spy.mockClear();
      return { f, id: connection.id, spy };
    };
    it("marks it revoked when no account remains, without another delete, and allows a new connect", async () => {
      const { f, id, spy } = await unclear(true);
      const listed = vi.spyOn(getIntegrationProvider(f.env), "listConnections");
      const cleared = await disconnect(f, id);
      expect(cleared.response.status).toBe(200);
      // An expired account still counts as remaining, so the first read must ask for those too.
      expect(listed.mock.calls[0]?.[0]).toMatchObject({ workspaceId: f.workspace.workspaceId, includeUnavailable: true });
      expect(cleared.body.connection).toMatchObject({ state: "revoked" });
      expect(spy).not.toHaveBeenCalled();
      expect((await f.connect()).connection.id).not.toBe(id);
    });
    it("deletes a remaining account once and marks it revoked only when it is gone", async () => {
      const { f, id, spy } = await unclear(false);
      const kept = await disconnect(f, id);
      expect([kept.response.status, kept.body.error, row(f, id).state]).toEqual([503, "workspace_disconnect_revocation_pending", "unknown"]);
      expect(spy).toHaveBeenCalledOnce();
      spy.mockRestore();
      expect((await disconnect(f, id)).body.connection).toMatchObject({ state: "revoked" });
    });
    it("changes nothing when the accounts cannot be read", async () => {
      const { f, id, spy } = await unclear(true), before = row(f, id);
      vi.spyOn(getIntegrationProvider(f.env), "listConnections").mockRejectedValueOnce(new Error("offline"));
      const failed = await disconnect(f, id);
      expect([failed.response.status, failed.body.error]).toEqual([503, "workspace_disconnect_check_failed"]);
      expect(row(f, id)).toEqual(before);
      expect(spy).not.toHaveBeenCalled();
    });
    it("sees an account listed under another key for the same app", async () => {
      const { f, id, spy } = await unclear(true);
      f.sqlite.prepare("UPDATE workspace_app_connections SET provider_key='meta' WHERE id=?").run(id);
      vi.spyOn(getIntegrationProvider(f.env), "listConnections").mockResolvedValue([{ id: "ocg_other", providerKey: "metaads", provider: "openconnector", connectionState: "unavailable" }]);
      expect((await disconnect(f, id)).response.status).toBe(503);
      expect(spy).toHaveBeenCalledOnce();
      expect(row(f, id).state).toBe("unknown");
    });
    it("counts an account that matches only by consent", async () => {
      const { f, id } = await unclear(true), { fingerprint } = f.sqlite.prepare("SELECT fingerprint FROM workspace_app_connections WHERE id=?").get(id) as { fingerprint: string };
      vi.spyOn(getIntegrationProvider(f.env), "listConnections").mockResolvedValue([{ id: "ocg_other", providerKey: "renamed", provider: "openconnector", authorizationFingerprint: fingerprint }]);
      expect((await disconnect(f, id)).response.status).toBe(503);
      expect(row(f, id).state).toBe("unknown");
    });
    it.each(["active", "unknown"])("refuses an %s account made in another connector service", async (state) => {
      const { f, id } = await unclear(true);
      f.sqlite.prepare("UPDATE workspace_app_connections SET state=? WHERE id=?").run(state, id);
      f.sqlite.prepare("UPDATE workspace_app_connections SET provider_connection_id='cmp_fixture' WHERE id=?").run(id);
      const refused = await disconnect(f, id);
      expect([refused.response.status, refused.body.error, row(f, id).state]).toEqual([409, "workspace_disconnect_requires_inspection", state]);
    });
    it("clears a revoking row only after two minutes", async () => {
      const { f, id } = await unclear(true);
      f.sqlite.prepare("UPDATE workspace_app_connections SET state='revoking',updated_at=? WHERE id=?").run(Date.now(), id);
      expect((await disconnect(f, id)).body.error).toBe("workspace_disconnect_requires_inspection");
      f.sqlite.prepare("UPDATE workspace_app_connections SET updated_at=? WHERE id=?").run(Date.now() - 121_000, id);
      expect((await disconnect(f, id)).body.connection).toMatchObject({ state: "revoked" });
    });
    it("refuses a member", async () => {
      const { f, id } = await unclear(true);
      actor.email = MEMBER;
      expect((await f.call(`/connections/${id}/disconnect`, "POST", { expectedVersion: row(f, id).version })).response.status).toBe(403);
      expect(row(f, id).state).toBe("unknown");
    });
    it("clears a first connect that failed", async () => {
      const f = await fixture();
      vi.spyOn(getIntegrationProvider(f.env), "beginConnect").mockResolvedValueOnce({ ok: false, provider: "openconnector" });
      expect((await f.call("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members" })).response.status).toBe(503);
      const { id } = f.sqlite.prepare("SELECT id FROM workspace_app_connections WHERE state='unknown'").get() as { id: string };
      expect((await disconnect(f, id)).body.connection).toMatchObject({ state: "revoked" });
      await f.connect();
    });
    it.each([[true, 200, "revoked"], [false, 503, "unknown"]] as const)("settles a never-active row in one call when nothing remains: %s", async (gone, status, state) => {
      const f = await fixture();
      const created = await f.call("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members" });
      const { id } = created.body.connection as { id: string }, provider = getIntegrationProvider(f.env);
      vi.spyOn(provider, "disconnect").mockRejectedValue(pendingRevocation());
      vi.spyOn(provider, "listConnections").mockResolvedValue(gone ? [] : [{ id: "ocg_left", providerKey: "github", provider: "openconnector" }]);
      f.sqlite.prepare("UPDATE workspace_app_connections SET pending_expires_at=1 WHERE id=?").run(id);
      expect((await disconnect(f, id)).response.status).toBe(status);
      expect(row(f, id).state).toBe(state);
    });
  });

  it("keeps an open OpenConnector sign-in unclear until its link expires", async () => {
    const f = await fixture(), created = await f.call("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members" });
    const { id, version } = created.body.connection as { id: string; version: number };
    vi.spyOn(getIntegrationProvider(f.env), "disconnect").mockRejectedValue(new ConnectorProviderError("Not found."));
    const first = await f.call(`/connections/${id}/disconnect`, "POST", { expectedVersion: version });
    expect(first.body.connection).toMatchObject({ state: "unknown" });
    const again = await f.call(`/connections/${id}/disconnect`, "POST", { expectedVersion: version + 2 });
    expect([again.response.status, again.body.error]).toEqual([503, "workspace_disconnect_check_failed"]);
    f.sqlite.prepare("UPDATE workspace_app_connections SET pending_expires_at=1 WHERE id=?").run(id);
    expect((await f.call(`/connections/${id}/disconnect`, "POST", { expectedVersion: version + 2 })).body.connection).toMatchObject({ state: "revoked" });
  });

  it("tells a member that an app is connected only when the shared account is active", async () => {
    const f = await fixture(), { connection } = await f.connect();
    f.sqlite.prepare("UPDATE workspace_app_connections SET state='pending' WHERE id=?").run(connection.id);
    actor.email = MEMBER;
    expect(((await f.call("/catalog")).body.items as Array<{ isConnected: boolean }>)[0]!.isConnected).toBe(false);
  });

  it("keeps append-only migration compatibility and requires fresh consent and grants after disconnect", async () => {
    const f = await fixture();
    f.sqlite.exec(readFileSync(new URL("../migrations/0010_workspace_integrations.sql", import.meta.url), "utf8"));
    const first = await f.connect(); await f.grant(first.connection); actor.email = OWNER;
    const disconnected = await f.call(`/connections/${first.connection.id}/disconnect`, "POST", { expectedVersion: first.connection.version });
    expect(disconnected.response.status).toBe(200);
    expect(disconnected.body.connection).toMatchObject({ state: "revoked", upstreamReady: false });
    expect((await f.call(`/connections/${first.connection.id}/reconcile`, "POST", first.input)).response.status).toBe(409);
    const second = await f.connect();
    expect(second.connection.id).not.toBe(first.connection.id);
    actor.email = MEMBER;
    expect((await f.call("/connections")).body.connections).toEqual([]);
    expect((await f.actionRequest(second.connection)).response.status).toBe(403);
    expect(f.effects).toHaveLength(0);
    expect(f.accounts.some((account) => account.id === "private-owned-row")).toBe(true);
  });
  it("rejects bearer scope selection, cross-origin consent and body workspace overrides before provider calls", async () => {
    const f = await fixture();
    const original = f.request("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members" });
    const originalBody = await original.text();
    for (const [key, value, status] of [["authorization", "Bearer fixture-not-a-native-session", 401], ["Origin", "https://untrusted.test", 403]] as const) {
      const headers = new Headers(original.headers); headers.set(key, value);
      const response = await handleWorkspaceIntegrations(new Request(original.url, { method: original.method, headers, body: originalBody }), f.env);
      expect(response!.status).toBe(status);
    }
    expect((await f.call("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members", workspaceId: f.other.workspaceId })).response.status).toBe(400);
    expect((await f.call(`/connections?workspaceId=${f.other.workspaceId}`)).response.status).toBe(400);
    expect(f.transport).not.toHaveBeenCalled();
  });
  it("uses a disjoint workspace alias and never discovers personal accounts", async () => {
    const f = await fixture();
    expect(await openConnectorWorkspaceConnectionName(f.workspace.workspaceId)).not.toBe(await openConnectorConnectionName(OWNER));
    const list = await f.call("/connections");
    expect(list.body.connections).toEqual([]);
    expect(JSON.stringify(list.body)).not.toContain("Private account");
    expect(f.transport).not.toHaveBeenCalled();
  });
  it("completes explicit consent once, grants selected member access and requires separate human approval before one-shot execution", async () => {
    const f = await fixture(), linked = await f.connect();
    const repeat = await f.call(`/connections/${linked.connection.id}/reconcile`, "POST", linked.input);
    expect(repeat.response.status).toBe(200);
    expect(f.transport.mock.calls.filter(([url]) => String(url).endsWith("/api/oauth/authorizations"))).toHaveLength(1);
    actor.email = MEMBER;
    expect((await f.call("/connections")).body.connections).toEqual([]);
    await f.grant(linked.connection);
    actor.email = MEMBER;
    expect(((await f.call("/connections")).body.connections as unknown[])).toHaveLength(1);
    const requested = await f.actionRequest(linked.connection);
    expect(requested.response.status, JSON.stringify(requested.body)).toBe(202);
    const approvalId = String(requested.body.approvalId);
    expect((await f.call(`/approvals/${approvalId}/execute`, "POST", {})).response.status).toBe(403);
    expect(f.effects).toHaveLength(0);
    expect((await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true })).response.status).toBe(403);
    actor.email = OWNER;
    expect((await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true })).response.status).toBe(200);
    expect((await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: false })).response.status).toBe(409);
    actor.email = MEMBER;
    expect((await f.call(`/approvals/${approvalId}/execute`, "POST", {})).response.status).toBe(200);
    expect((await f.call(`/approvals/${approvalId}/execute`, "POST", {})).response.status).toBe(200);
    expect(f.effects).toEqual([{ input: { title: "Exact human approved title" } }]);
  });
  it("rejects cross-workspace and third-user account/grant discovery", async () => {
    const f = await fixture(), { connection } = await f.connect();
    actor.email = "other-owner@example.test";
    expect((await f.call(`/connections/${connection.id}/grants`, "GET", undefined, f.other.workspaceId)).response.status).toBe(404);
    actor.email = "outsider@example.test";
    expect((await f.call("/connections")).response.status).toBe(404);
    actor.email = MEMBER;
    expect((await f.call("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members" })).response.status).toBe(403);
    expect(f.effects).toHaveLength(0);
  });
  it("rejects stale issuer consent and wrong callback fingerprints without activating", async () => {
    const f = await fixture();
    const created = await f.call("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members" });
    const connection = created.body.connection as { id: string; version: number };
    expect((await f.call(`/connections/${connection.id}/reconcile`, "POST", { expectedVersion: connection.version, pendingId: created.body.pendingId, authorizationFingerprint: "a".repeat(64) })).response.status).toBe(403);
    f.sqlite.prepare("UPDATE team_workspace_memberships SET version=version+1 WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, OWNER);
    expect((await f.call(`/connections/${connection.id}/reconcile`, "POST", { expectedVersion: connection.version, pendingId: created.body.pendingId, authorizationFingerprint: created.body.authorizationFingerprint })).response.status).toBe(403);
    expect(f.effects).toHaveLength(0);
  });
  it("does not inherit original consent when a native account UUID is replaced under the same verified email", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await f.grant(connection);
    const original = actor.accounts[OWNER]!, replacement = crypto.randomUUID();
    f.sqlite.prepare('DELETE FROM "user" WHERE id=?').run(original);
    f.sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(replacement, OWNER);
    f.sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(replacement, OWNER);
    actor.accounts[OWNER] = replacement;
    actor.email = MEMBER;
    expect((await f.call("/connections")).body.connections).toEqual([]);
    const requested = await f.actionRequest(connection);
    expect(requested.response.status).toBe(403);
    expect(f.effects).toHaveLength(0);
    actor.email = OWNER;
    const listed = (await f.call("/connections")).body.connections as Array<{ state: string; upstreamReady: boolean; identityLabel: string | null }>;
    expect(listed[0]).toMatchObject({ state: "error", upstreamReady: false, identityLabel: null });
  });
  it("keeps Access-only identities unavailable instead of inventing native account proof", async () => {
    const f = await fixture(); actor.native = false;
    const result = await f.call("/connections");
    expect(result.response.status).toBe(403);
    expect(result.body.error).toBe("workspace_native_session_required");
    expect(f.transport).not.toHaveBeenCalled();
  });
  it.each([MEMBER, ADMIN])("invalidates grants after native account replacement for %s", async (replaced) => {
    const f = await fixture(), { connection } = await f.connect();
    await f.grant(connection, ADMIN);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER;
    expect((await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true })).response.status).toBe(200);
    const original = actor.accounts[replaced]!, replacement = crypto.randomUUID();
    f.sqlite.prepare('DELETE FROM "user" WHERE id=?').run(original);
    f.sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(replacement, replaced);
    f.sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(replacement, replaced);
    actor.accounts[replaced] = replacement; actor.email = MEMBER;
    expect((await f.call("/connections")).body.connections).toEqual([]);
    expect((await f.call(`/approvals/${approvalId}/execute`, "POST", {})).response.status).toBe(403);
    expect(f.effects).toHaveLength(0);
  });
  it("deduplicates concurrent request IDs and rejects changed frozen arguments", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection); actor.email = MEMBER;
    const input = { employeeId: f.employee.id, employeeVersion: f.employee.version, actionId: "github.create_issue", arguments: { title: "Frozen" }, requestId: crypto.randomUUID() };
    const results = await Promise.all([f.call(`/connections/${connection.id}/actions/request`, "POST", input), f.call(`/connections/${connection.id}/actions/request`, "POST", input)]);
    expect(results.map((result) => result.response.status)).toEqual([202, 202]);
    expect(results[0]!.body.approvalId).toBe(results[1]!.body.approvalId);
    expect((await f.call(`/connections/${connection.id}/actions/request`, "POST", { ...input, arguments: { title: "Changed" } })).response.status).toBe(409);
    expect(f.effects).toHaveLength(0);
  });
  it("claims concurrent execution once and blocks new account actions while a result is unknown", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER; await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true }); actor.email = MEMBER;
    const arrived = f.holdAction();
    const running = f.call(`/approvals/${approvalId}/execute`, "POST", {});
    await arrived;
    try {
      expect((await f.call(`/approvals/${approvalId}/execute`, "POST", {})).response.status).toBe(200);
      expect((await f.actionRequest(connection)).response.status).toBe(409);
    } finally { f.releaseAction(); }
    await running;
    expect(f.effects).toHaveLength(1);
  });
  it("propagates provider cancellation as an unknown receipt instead of a completed or failed action", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER; await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true }); actor.email = MEMBER;
    const provider = getIntegrationProvider(f.env);
    vi.spyOn(provider, "executeTool").mockResolvedValue({ ok: false, status: "cancelled", code: "cancelled", error: "Composio action cancelled." });
    const result = await f.call(`/approvals/${approvalId}/execute`, "POST", {});
    expect(result.response.status).toBe(200);
    expect((result.body.approvals as Array<{ status: string; error: string }>)[0]).toMatchObject({ status: "unknown", error: "workspace_action_cancelled_outcome_unknown" });
    expect(f.effects).toHaveLength(0);
  });

  it("records pre-dispatch cancellation as a failed receipt because no external effect was possible", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER; await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true }); actor.email = MEMBER;
    const provider = getIntegrationProvider(f.env);
    vi.spyOn(provider, "executeTool").mockResolvedValue({ ok: false, status: "cancelled", code: "cancelled", error: "Composio action cancelled before dispatch; no external effect was possible.", cancelledBeforeDispatch: true });
    const result = await f.call(`/approvals/${approvalId}/execute`, "POST", {});
    expect(result.response.status).toBe(200);
    expect((result.body.approvals as Array<{ status: string; error: string }>)[0]).toMatchObject({ status: "failed", error: "workspace_action_cancelled_before_dispatch" });
    expect(f.effects).toHaveLength(0);
  });

  it("retains uncertain POST outcomes without replay and blocks the whole account", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER; await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true }); actor.email = MEMBER;
    f.unknownAction();
    const result = await f.call(`/approvals/${approvalId}/execute`, "POST", {});
    expect((result.body.approvals as Array<{ status: string }>)[0]?.status).toBe("unknown");
    await f.call(`/approvals/${approvalId}/execute`, "POST", {});
    expect(f.effects).toHaveLength(1);
    expect((await f.actionRequest(connection)).response.status).toBe(409);
    expect(((await f.call("/connections")).body.connections as Array<{ upstreamReady: boolean; health: string }>)[0]).toMatchObject({ upstreamReady: false, health: "error" });
  });
  it("records a refused action as failed and keeps the account open", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER; await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true }); actor.email = MEMBER;
    f.answerAction(429);
    const result = await f.call(`/approvals/${approvalId}/execute`, "POST", {});
    expect((result.body.approvals as Array<{ status: string; error: string }>)[0]).toMatchObject({ status: "failed", error: "workspace_action_provider_failed" });
    expect(f.effects).toHaveLength(1);
    expect((await f.actionRequest(connection)).response.status).toBe(202);
  });
  it.each(["cancelled", "expired"])("sends zero action POST when %s during an awaited account read", async (reason) => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER; await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true }); actor.email = MEMBER;
    const saved = f.sqlite.prepare("SELECT expires_at FROM workspace_app_approvals WHERE id=?").get(approvalId)!;
    const deadline = Number(saved.expires_at), controller = new AbortController();
    if (reason === "expired") vi.spyOn(Date, "now").mockReturnValue(deadline - 1);
    f.afterAccountRead(() => { if (reason === "cancelled") controller.abort(); else vi.mocked(Date.now).mockReturnValue(deadline + 1); });
    const request = new Request(f.request(`/approvals/${approvalId}/execute`, "POST", {}), { signal: controller.signal });
    await handleWorkspaceIntegrations(request, f.env);
    expect(f.effects).toHaveLength(0);
  });
  it("does not return cached arguments/results when a grant is revoked after its initial source check", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER; await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true }); actor.email = MEMBER;
    await f.call(`/approvals/${approvalId}/execute`, "POST", {});
    const prepare = f.env.AGENT_AUDIT.prepare.bind(f.env.AGENT_AUDIT);
    let revoked = false;
    const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => new Proxy(statement, {
      get(target, key) {
        if (key === "bind") return (...args: unknown[]) => wrap(target.bind(...args), sql);
        if (key === "first") return async (...args: unknown[]) => {
          const value = await Reflect.apply(target.first, target, args);
          if (!revoked && sql.includes("connection_id=? AND id<>?")) {
            revoked = true;
            f.sqlite.prepare("UPDATE workspace_app_grants SET state='revoked',version=version+1 WHERE connection_id=?").run(connection.id);
          }
          return value;
        };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    vi.spyOn(f.env.AGENT_AUDIT, "prepare").mockImplementation((sql) => wrap(prepare(sql), sql));
    const history = await f.call("/approvals");
    expect(revoked).toBe(true);
    expect(JSON.stringify(history.body)).not.toContain("Exact human approved title");
    expect(JSON.stringify(history.body)).not.toContain("Created with exact consent");
  });
  it("withholds discovered action metadata when consent is revoked during final session reauthentication", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection); actor.email = MEMBER;
    actor.nativeReads = 0;
    actor.afterNativeRead = () => {
      if (actor.nativeReads === 2) f.sqlite.prepare("UPDATE workspace_app_connections SET state='revoked',version=version+1 WHERE id=?").run(connection.id);
    };
    const discovered = await f.call(`/connections/${connection.id}/actions?employeeId=${f.employee.id}&employeeVersion=${f.employee.version}`);
    expect(actor.nativeReads).toBe(2);
    expect(discovered.response.status).toBe(403);
    expect(JSON.stringify(discovered.body)).not.toContain("github.create_issue");
    expect(f.effects).toHaveLength(0);
  });
  it.each(["grant", "issuer"])("withholds account labels when %s is revoked after DTO source checks", async (source) => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection); actor.email = MEMBER;
    const prepare = f.env.AGENT_AUDIT.prepare.bind(f.env.AGENT_AUDIT);
    let revoked = false;
    const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => new Proxy(statement, {
      get(target, key) {
        if (key === "bind") return (...args: unknown[]) => wrap(target.bind(...args), sql);
        if (key === "first") return async (...args: unknown[]) => {
          const value = await Reflect.apply(target.first, target, args);
          if (!revoked && sql.includes("connection_id=? AND status IN ('executing','unknown')")) {
            revoked = true;
            if (source === "grant") f.sqlite.prepare("UPDATE workspace_app_grants SET state='revoked',version=version+1 WHERE connection_id=?").run(connection.id);
            else f.sqlite.prepare("UPDATE team_workspace_memberships SET version=version+1,status='removed' WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, OWNER);
          }
          return value;
        };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    vi.spyOn(f.env.AGENT_AUDIT, "prepare").mockImplementation((sql) => wrap(prepare(sql), sql));
    const listed = await f.call("/connections");
    expect(revoked).toBe(true);
    expect(listed.response.status).toBe(200);
    expect(listed.body.connections).toEqual([]);
    expect(JSON.stringify(listed.body)).not.toContain("Explicit workspace-shared account");
  });
  it.each(["grant", "actor", "issuer"])("blocks %s revocation during the provider preflight and removes cached results from the actor", async (revoked) => {
    const f = await fixture(), { connection } = await f.connect();
    await f.grant(connection);
    const requested = await f.actionRequest(connection), approvalId = String(requested.body.approvalId);
    actor.email = OWNER;
    expect((await f.call(`/approvals/${approvalId}/decision`, "POST", { approved: true })).response.status).toBe(200);
    actor.email = MEMBER;
    f.afterAccountRead(() => {
      if (revoked === "grant") f.sqlite.prepare("UPDATE workspace_app_grants SET state='revoked',version=version+1 WHERE connection_id=?").run(connection.id);
      else f.sqlite.prepare("UPDATE team_workspace_memberships SET status='removed',version=version+1 WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, revoked === "actor" ? MEMBER : OWNER);
    });
    await f.call(`/approvals/${approvalId}/execute`, "POST", {});
    expect(f.effects).toHaveLength(0);
    const history = await f.call("/approvals");
    expect(JSON.stringify(history.body)).not.toContain("Exact human approved title");
  });

  it("degrades to a configured:false setup card when OpenConnector is unbound", async () => {
    const f = await fixture();
    const unbound = { ...f.env, OPEN_CONNECTOR: undefined } as unknown as Env;
    const ask = async (path: string, method = "GET", body?: unknown) => {
      const response = await handleWorkspaceIntegrations(f.request(path, method, body), unbound);
      return { status: response!.status, body: await response!.json() as Record<string, unknown> };
    };
    const catalog = await ask("/catalog");
    expect(catalog.status).toBe(200);
    expect(catalog.body).toMatchObject({ ok: true, configured: false, workspaceId: f.workspace.workspaceId });
    expect((catalog.body.items as Array<{ id: string }>).map((item) => item.id)).toEqual(expect.arrayContaining(["stripe", "hubspot", "google-ads", "meta-ads", "notion", "gmail", "google-calendar"]));
    for (const path of ["", "/connections"]) {
      const list = await ask(path);
      expect(list.status, path).toBe(200);
      expect(list.body).toMatchObject({ ok: true, configured: false, connections: [] });
    }
    const connected = await ask("/connect", "POST", { providerKey: "github", audienceConsent: "workspace-members" });
    expect(connected.status).toBe(409);
    expect(connected.body).toMatchObject({ configured: false, code: "setup_required" });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it("keeps configured provider HTTP failures as 503", async () => {
    const f = await fixture();
    f.transport.mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status: 503 }));
    const catalog = await f.call("/catalog");
    expect(catalog.response.status).toBe(503);
    expect(catalog.body).toEqual({ error: "workspace_integrations_unavailable" });
  });

  it("lets a member browse the catalog without account ids", async () => {
    const f = await fixture(); await f.connect();
    const read = async (email: string) => {
      actor.email = email;
      const { response, body } = await f.call("/catalog");
      expect(response.status).toBe(200);
      const items = body.items as Array<Record<string, unknown>>, featured = body.featured as Array<Record<string, unknown>>;
      return [items[0]!, featured.find((item) => item.id === "github")!];
    };
    for (const item of await read(MEMBER)) { expect(item.isConnected).toBe(true); expect(item).not.toHaveProperty("connectionId"); }
    for (const item of await read(ADMIN)) expect(item.connectionId).toMatch(/^ocg_/);
  });

  it("passes a valid category to the provider and rejects others", async () => {
    const f = await fixture(), listed = vi.spyOn(getIntegrationProvider(f.env), "listCatalog");
    const personal = (category: string) => handleIntegrationProviderRoutes(new Request(`https://shiba.test/api/integrations/provider/catalog?category=${encodeURIComponent(category)}`), f.env);
    expect((await f.call(`/catalog?category=${encodeURIComponent("sales & crm")}`)).response.status).toBe(200);
    expect((await personal("sales & crm"))!.status).toBe(200);
    expect(listed.mock.calls.map(([query]) => query.category)).toEqual(["sales & crm", "sales & crm"]);
    for (const category of ["<b>", "a".repeat(81)]) {
      const shared = await f.call(`/catalog?category=${encodeURIComponent(category)}`), own = await personal(category);
      expect([shared.response.status, shared.body]).toEqual([400, { error: "invalid_category" }]);
      expect([own!.status, await own!.json()]).toEqual([400, expect.objectContaining({ code: "invalid_category" })]);
    }
    expect(listed).toHaveBeenCalledTimes(2);
  });

  it("merges live provider rows into featured entries when bound", async () => {
    const f = await fixture();
    const catalog = await f.call("/catalog");
    expect(catalog.response.status).toBe(200);
    expect(catalog.body).toMatchObject({ configured: true });
    expect((catalog.body.featured as Array<{ id: string; available: boolean }>).find((item) => item.id === "github")?.available).toBe(true);
  });
});

describe("grants listed by employee for the viewing actor", { timeout: 20_000 }, () => {
  type Listed = { truncated: boolean; grants: Array<{ id: string; version: number; providerKey: string; actorId: string; permissions: string[]; status: string }> };
  const grantFor = async (f: Awaited<ReturnType<typeof fixture>>, connection: { id: string; version: number }, email: string, permissions = ["discover", "execute"]) => {
    actor.email = OWNER;
    const target = await getTeamWorkspaceMembership(f.env, f.workspace.workspaceId, email);
    const saved = await f.call(`/connections/${connection.id}/grants`, "PUT", { employeeId: f.employee.id, employeeVersion: f.employee.version, actorId: email,
      actorMembershipVersion: target!.version, expectedConnectionVersion: connection.version, expectedGrantVersion: null, permissions });
    expect(saved.response.status, JSON.stringify(saved.body)).toBe(200);
  };
  const listFor = (f: Awaited<ReturnType<typeof fixture>>, email: string, employeeId = f.employee.id, space?: string) => { actor.email = email; return f.call(`/employees/${employeeId}/grants`, "GET", undefined, space); };

  it("lets a member list only their own grants with a stable grant identity and no credential material", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER); await grantFor(f, connection, ADMIN, ["discover"]);
    const mine = await listFor(f, MEMBER);
    expect(mine.response.status, JSON.stringify(mine.body)).toBe(200);
    const body = mine.body as unknown as Listed & { actorId: string; employeeId: string };
    expect(body).toMatchObject({ workspaceId: f.workspace.workspaceId, employeeId: f.employee.id, actorId: MEMBER });
    expect(body.grants).toHaveLength(1);
    expect(body.grants[0]).toMatchObject({ providerKey: "github", actorId: MEMBER, permissions: ["discover", "execute"], status: "ready", employeeVersion: f.employee.version });
    expect(body.grants[0]!.id).toMatch(/^wcg_[a-f0-9]{32}$/);
    const row = f.sqlite.prepare("SELECT fingerprint, provider_connection_id FROM workspace_app_connections WHERE id=?").get(connection.id) as { fingerprint: string; provider_connection_id: string };
    const text = JSON.stringify(mine.body);
    for (const secret of [row.fingerprint, row.provider_connection_id, "fixture-admin", "fixture-runtime", "workspace-upstream-row"]) expect(text).not.toContain(secret);
    const admins = (await listFor(f, ADMIN)).body as unknown as Listed;
    expect(admins.grants.map((item) => [item.actorId, item.permissions])).toEqual([[ADMIN, ["discover"]]]);
    expect(((await listFor(f, OWNER)).body as unknown as Listed).grants).toEqual([]);
  });

  it("answers 404 to a non-member, a member of another workspace and an employee from another workspace", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER);
    expect((await listFor(f, "outsider@example.test")).response.status).toBe(404);
    const foreign = await listFor(f, "other-owner@example.test", f.employee.id);
    expect(foreign.response.status).toBe(404);
    expect(JSON.stringify(foreign.body)).not.toContain(connection.id);
    const elsewhere = await createCustomAgent(f.env, `team:${f.other.workspaceId}`, "other-helper", { name: "Other helper", instructions: "Other workspace", harness: "opencode" });
    expect((await listFor(f, MEMBER, elsewhere.id)).response.status).toBe(404);
    const crossHeader = await listFor(f, MEMBER, f.employee.id, f.other.workspaceId);
    expect(crossHeader.response.status).toBe(404);
    expect(JSON.stringify(crossHeader.body)).not.toContain(connection.id);
    expect((await listFor(f, MEMBER, "no-such-employee")).response.status).toBe(404);
  });

  it("hides the employee, and so its grants, from a member without view access", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER);
    await setEmployeeAccess(f.env, f.workspace.workspaceId, f.employee.id, OWNER, { principalKind: "everyone", level: "none" });
    expect((await listFor(f, MEMBER)).response.status).toBe(404);
  });

  it("reports why a grant cannot run without granting anything", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER);
    const status = async () => ((await listFor(f, MEMBER)).body as unknown as Listed).grants[0]?.status;
    expect(await status()).toBe("ready");
    f.sqlite.prepare("UPDATE org_custom_agents SET version=version+1 WHERE id=?").run(f.employee.id);
    expect(await status()).toBe("employee_changed");
    f.sqlite.prepare("UPDATE org_custom_agents SET version=version-1 WHERE id=?").run(f.employee.id);
    f.sqlite.prepare("UPDATE workspace_app_connections SET generation=generation+1 WHERE id=?").run(connection.id);
    expect(await status()).toBe("connection_replaced");
    f.sqlite.prepare("UPDATE workspace_app_connections SET provider_connection_id=NULL WHERE id=?").run(connection.id);
    expect(await status()).toBe("connection_unavailable");
    expect(f.effects).toHaveLength(0);
  });

  it("reports an archived connector as unavailable, as the runtime does", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER);
    f.sqlite.prepare("INSERT INTO workspace_connectors (id, workspace_id, user_id, provider, provider_key, connected_account_id, scope, archived_at, workspace_app_connection_id, created_at, updated_at) VALUES ('wc_1', ?, ?, 'openconnector', 'github', 'acct', 'workspace', 1, ?, 1, 1)")
      .run(f.workspace.workspaceId, OWNER, connection.id);
    expect((((await listFor(f, MEMBER)).body as unknown as Listed).grants[0])?.status).toBe("connection_unavailable");
  });

  it("omits grants on a revoked connection and flags a truncated list", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER);
    expect(((await listFor(f, MEMBER)).body as unknown as Listed).truncated).toBe(false);
    f.sqlite.prepare("UPDATE workspace_app_connections SET state='revoked' WHERE id=?").run(connection.id);
    expect(((await listFor(f, MEMBER)).body as unknown as Listed).grants).toEqual([]);
    f.sqlite.prepare("UPDATE workspace_app_connections SET state='active' WHERE id=?").run(connection.id);
    const row = f.sqlite.prepare("SELECT * FROM workspace_app_grants WHERE connection_id=?").get(connection.id) as Record<string, unknown>;
    const insert = f.sqlite.prepare(`INSERT INTO workspace_app_grants (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`);
    for (let index = 0; index < 50; index += 1) {
      const copy = { ...row, id: `wcg_${String(index).padStart(32, "0")}`, connection_id: `wci_${String(index).padStart(32, "0")}` };
      f.sqlite.prepare("INSERT INTO workspace_app_connections SELECT ?,workspace_id,'p'||?,version,generation,state,issuer_id,issuer_account_id,issuer_version,issuer_role,pending_id,pending_expires_at,fingerprint,provider_connection_id,identity_label,created_at,updated_at FROM workspace_app_connections WHERE id=?").run(copy.connection_id, index, connection.id);
      insert.run(...Object.values(copy));
    }
    const listed = (await listFor(f, MEMBER)).body as unknown as Listed;
    expect(listed.truncated).toBe(true);
    expect(listed.grants).toHaveLength(50);
  });

  it("drops a grant revoked while the list is being read", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER);
    const prepare = f.env.AGENT_AUDIT.prepare.bind(f.env.AGENT_AUDIT);
    let revoked = false;
    const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => new Proxy(statement, {
      get(target, key) {
        if (key === "bind") return (...args: unknown[]) => wrap(target.bind(...args), sql);
        if (key === "first") return async (...args: unknown[]) => {
          const value = await Reflect.apply(target.first, target, args);
          if (!revoked && sql.startsWith("SELECT * FROM workspace_app_grants WHERE id=?")) {
            revoked = true;
            f.sqlite.prepare("UPDATE workspace_app_grants SET state='revoked',version=version+1 WHERE connection_id=?").run(connection.id);
          }
          return value;
        };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const spy = vi.spyOn(f.env.AGENT_AUDIT, "prepare").mockImplementation((sql) => wrap(prepare(sql), sql));
    const raced = await listFor(f, MEMBER);
    expect(revoked).toBe(true);
    expect((raced.body as unknown as Listed).grants).toEqual([]);
    spy.mockRestore();
  });

  describe("single-grant revoke", () => {
    const revokeAs = (f: Awaited<ReturnType<typeof fixture>>, email: string, grantId: string, expectedGrantVersion: number, space?: string) => {
      actor.email = email;
      return f.call(`/grants/${grantId}/revoke`, "POST", { expectedGrantVersion }, space);
    };
    const mine = async (f: Awaited<ReturnType<typeof fixture>>, email: string) => ((await listFor(f, email)).body as unknown as Listed & { canRevoke: boolean });

    it("lets a manager revoke one grant by id and version, and the next call is refused", async () => {
      const f = await fixture(), { connection } = await f.connect();
      await grantFor(f, connection, ADMIN);
      await grantFor(f, connection, MEMBER);
      const listed = await mine(f, ADMIN);
      expect(listed.canRevoke).toBe(true);
      const target = listed.grants[0]!;
      actor.email = ADMIN;
      expect((await f.call(`/connections/${connection.id}/actions?employeeId=${f.employee.id}&employeeVersion=${f.employee.version}`)).response.status).toBe(200);
      const revoked = await revokeAs(f, ADMIN, target.id, target.version);
      expect(revoked.response.status, JSON.stringify(revoked.body)).toBe(200);
      expect(revoked.body).toMatchObject({ grantId: target.id, version: target.version + 1 });
      expect((await mine(f, ADMIN)).grants).toEqual([]);
      expect((await f.call(`/connections/${connection.id}/actions?employeeId=${f.employee.id}&employeeVersion=${f.employee.version}`)).response.status).toBe(403);
      const refused = await f.call(`/connections/${connection.id}/actions/request`, "POST", { employeeId: f.employee.id, employeeVersion: f.employee.version,
        actionId: "github.create_issue", arguments: { title: "Refused after revoke" }, requestId: crypto.randomUUID() });
      expect(refused.response.status).toBe(403);
      expect((await mine(f, MEMBER)).grants).toHaveLength(1);
      expect(f.effects).toHaveLength(0);
    });

    it("answers 409 to a stale version and to a grant that is already revoked", async () => {
      const f = await fixture(), { connection } = await f.connect();
      await grantFor(f, connection, ADMIN);
      const target = (await mine(f, ADMIN)).grants[0]!;
      expect((await revokeAs(f, ADMIN, target.id, target.version + 1)).response.status).toBe(409);
      expect((await revokeAs(f, ADMIN, target.id, target.version)).response.status).toBe(200);
      expect((await revokeAs(f, ADMIN, target.id, target.version)).response.status).toBe(409);
      expect((await revokeAs(f, ADMIN, target.id, target.version + 1)).response.status).toBe(409);
    });

    it("refuses a member, who could not revoke in the grant editor, and leaves the grant working", async () => {
      const f = await fixture(), { connection } = await f.connect();
      await grantFor(f, connection, MEMBER);
      const listed = await mine(f, MEMBER);
      expect(listed.canRevoke).toBe(false);
      const target = listed.grants[0]!;
      expect((await revokeAs(f, MEMBER, target.id, target.version)).response.status).toBe(403);
      expect((await mine(f, MEMBER)).grants).toHaveLength(1);
    });

    it("answers 404 for a grant id from another workspace and never reveals it", async () => {
      const f = await fixture(), { connection } = await f.connect();
      await grantFor(f, connection, ADMIN);
      const target = (await mine(f, ADMIN)).grants[0]!;
      actor.email = "other-owner@example.test";
      const foreign = await f.call(`/grants/${target.id}/revoke`, "POST", { expectedGrantVersion: target.version }, f.other.workspaceId);
      expect(foreign.response.status).toBe(404);
      expect((await revokeAs(f, "outsider@example.test", target.id, target.version)).response.status).toBe(404);
      expect((await mine(f, ADMIN)).grants).toHaveLength(1);
    });

    it("rejects a malformed grant id, a body with extra fields and a cross-origin request", async () => {
      const f = await fixture(), { connection } = await f.connect();
      await grantFor(f, connection, ADMIN);
      const target = (await mine(f, ADMIN)).grants[0]!;
      actor.email = ADMIN;
      expect((await f.call("/grants/not-a-grant/revoke", "POST", { expectedGrantVersion: 1 })).response.status).toBe(404);
      expect((await f.call(`/grants/${target.id}/revoke`, "POST", { expectedGrantVersion: target.version, permissions: [] })).response.status).toBe(400);
      expect((await f.call(`/grants/${target.id}/revoke`, "GET")).response.status).toBe(404);
      const crossOrigin = await handleWorkspaceIntegrations(new Request(`https://shiba.test/api/workspace-integrations/grants/${target.id}/revoke`, { method: "POST",
        headers: { Origin: "https://evil.test", "Content-Type": "application/json", "X-Shiba-Workspace": f.workspace.workspaceId }, body: JSON.stringify({ expectedGrantVersion: target.version }) }), f.env);
      expect(crossOrigin!.status).toBeGreaterThanOrEqual(400);
      expect((await mine(f, ADMIN)).grants).toHaveLength(1);
    });
  });

  it("is read-only and refuses non-GET methods and malformed employee ids", async () => {
    const f = await fixture(), { connection } = await f.connect();
    await grantFor(f, connection, MEMBER);
    actor.email = OWNER;
    expect((await f.call(`/employees/${f.employee.id}/grants`, "PUT", {})).response.status).toBe(404);
    expect((await f.call(`/employees/${f.employee.id}/grants`, "DELETE")).response.status).toBe(404);
    expect((await f.call("/employees/bad%20id/grants")).response.status).toBe(404);
  });
});

describe("live check of a workspace-shared account", { timeout: 20_000 }, () => {
  beforeEach(() => resetConnectionTestCooldownForTests());
  const health = (f: Awaited<ReturnType<typeof fixture>>, id: string) =>
    f.sqlite.prepare("SELECT * FROM workspace_app_connection_checks WHERE connection_id=?").get(id);
  const nonReadCalls = (f: Awaited<ReturnType<typeof fixture>>) => f.transport.mock.calls.filter(([input, init]) =>
    !(new URL(String(input)).pathname === "/api/connections" && (init?.method ?? "GET") === "GET"));

  it("lets an owner confirm the account works with a time and reason, using only a read", async () => {
    const f = await fixture(), { connection } = await f.connect();
    const before = nonReadCalls(f).length;
    actor.email = OWNER;
    const tested = await f.call(`/connections/${connection.id}/test`, "POST", {});
    expect(tested.response.status).toBe(200);
    expect(tested.body).toMatchObject({ ok: true, status: "passed", workspaceId: f.workspace.workspaceId, detail: expect.stringContaining("No action was run"),
      connection: { id: connection.id, health: "healthy", healthCheckedAt: tested.body.checkedAt, upstreamReady: true } });
    expect(nonReadCalls(f).length).toBe(before);
    expect(f.effects).toHaveLength(0);
    const listed = (await f.call("/connections")).body.connections as Array<{ id: string; health: string; healthCheckedAt: number }>;
    expect(listed.find((item) => item.id === connection.id)).toMatchObject({ health: "healthy", healthCheckedAt: tested.body.checkedAt });
  });

  it("refuses a second check inside the rate window with 429 and changes nothing", async () => {
    const f = await fixture(), { connection } = await f.connect();
    actor.email = OWNER;
    expect((await f.call(`/connections/${connection.id}/test`, "POST", {})).response.status).toBe(200);
    const stored = health(f, connection.id);
    const reads = f.transport.mock.calls.length;
    actor.email = ADMIN;
    const again = await f.call(`/connections/${connection.id}/test`, "POST", {});
    expect(again.response.status).toBe(429);
    expect(again.body).toMatchObject({ ok: false, code: "rate_limited" });
    expect(again.body).not.toHaveProperty("connection");
    expect(health(f, connection.id)).toEqual(stored);
    expect(f.transport.mock.calls.length).toBe(reads);
  });

  it("refuses a member, and answers 404 across workspaces, without contacting the connector service", async () => {
    const f = await fixture(), { connection } = await f.connect(); await f.grant(connection);
    const reads = f.transport.mock.calls.length;
    actor.email = MEMBER;
    const member = await f.call(`/connections/${connection.id}/test`, "POST", {});
    expect(member.response.status).toBe(403);
    expect(member.body).toMatchObject({ error: "workspace_manager_required" });
    actor.email = "other-owner@example.test";
    expect((await f.call(`/connections/${connection.id}/test`, "POST", {}, f.other.workspaceId)).response.status).toBe(404);
    actor.email = "outsider@example.test";
    expect((await f.call(`/connections/${connection.id}/test`, "POST", {})).response.status).toBe(404);
    expect(f.transport.mock.calls.length).toBe(reads);
    expect(health(f, connection.id)).toBeUndefined();
  });

  it("reports the paused share, not a pass, when the consenting manager is no longer current", async () => {
    const f = await fixture(), { connection } = await f.connect();
    f.sqlite.prepare("UPDATE team_workspace_memberships SET version=version+1 WHERE workspace_id=? AND user_id=?").run(f.workspace.workspaceId, OWNER);
    actor.email = ADMIN;
    const tested = await f.call(`/connections/${connection.id}/test`, "POST", {});
    expect(tested.response.status).toBe(200);
    expect(tested.body).toMatchObject({ ok: false, status: "failed", code: "expired_or_revoked", detail: expect.stringContaining("no longer a current owner or admin"),
      connection: { health: "error", upstreamReady: false } });
    expect(health(f, connection.id)).toMatchObject({ status: "error", checked_by: ADMIN });
  });

  it("reports a replaced upstream account as not found instead of passing", async () => {
    const f = await fixture(), { connection } = await f.connect();
    const upstream = f.accounts.find((account) => account.id === "workspace-upstream-row")!;
    upstream.oauthAuthorizationId = "replaced-consent";
    actor.email = OWNER;
    const tested = await f.call(`/connections/${connection.id}/test`, "POST", {});
    expect(tested.body).toMatchObject({ ok: false, code: "not_connected", connection: { health: "error" } });
  });

  it("probes as the consenting manager, so a second manager gets the same pass", async () => {
    const f = await fixture(), { connection } = await f.connect();
    actor.email = ADMIN;
    const tested = await f.call(`/connections/${connection.id}/test`, "POST", {});
    expect(tested.body).toMatchObject({ ok: true, status: "passed", connection: { health: "healthy" } });
    expect(health(f, connection.id)).toMatchObject({ status: "healthy", checked_by: ADMIN });
  });

  it("reads a pass older than a day as unknown and keeps its time", async () => {
    const f = await fixture(), { connection } = await f.connect();
    actor.email = OWNER;
    await f.call(`/connections/${connection.id}/test`, "POST", {});
    const old = Date.now() - 25 * 60 * 60 * 1000;
    f.sqlite.prepare("UPDATE workspace_app_connection_checks SET checked_at=? WHERE connection_id=?").run(old, connection.id);
    const listed = (await f.call("/connections")).body.connections as Array<{ id: string; health: string; healthCheckedAt: number }>;
    expect(listed.find((item) => item.id === connection.id)).toMatchObject({ health: "unknown", healthCheckedAt: old, upstreamReady: true });
  });

  it("never lets a stored pass outlive the live readiness signal", async () => {
    const f = await fixture(), { connection } = await f.connect();
    actor.email = OWNER;
    expect((await f.call(`/connections/${connection.id}/test`, "POST", {})).body).toMatchObject({ connection: { health: "healthy" } });
    f.accounts.find((account) => account.id === "workspace-upstream-row")!.configured = false;
    const listed = (await f.call("/connections")).body.connections as Array<{ id: string; health: string; healthDetail: string; upstreamReady: boolean }>;
    expect(listed.find((item) => item.id === connection.id)).toMatchObject({ health: "error", upstreamReady: false, healthDetail: expect.stringContaining("no longer holds") });
  });

  it("does not carry a pass over to a disconnected connection", async () => {
    const f = await fixture(), { connection } = await f.connect();
    actor.email = OWNER;
    expect((await f.call(`/connections/${connection.id}/test`, "POST", {})).body).toMatchObject({ connection: { health: "healthy" } });
    const disconnected = await f.call(`/connections/${connection.id}/disconnect`, "POST", { expectedVersion: connection.version });
    expect(disconnected.body.connection).toMatchObject({ health: "unknown", healthCheckedAt: null });
  });
});

describe("connector sharing follows the workspace policy", { timeout: 20_000 }, () => {
  const consent = { providerKey: "github", audienceConsent: "workspace-members" };
  it("refuses a member's workspace connection with workspace_sharing_restricted while off, before any provider call", async () => {
    const f = await fixture();
    await updateWorkspaceSharingPolicy(f.env, f.workspace.workspaceId, OWNER, { membersCanShare: false, expectedVersion: 0 });
    const calls = f.transport.mock.calls.length;
    actor.email = MEMBER;
    const refused = await f.call("/connect", "POST", consent);
    expect(refused.response.status).toBe(403);
    expect(refused.body).toMatchObject({ error: "workspace_sharing_restricted" });
    expect(f.transport.mock.calls.length).toBe(calls);
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_app_connections").get()).toEqual({ n: 0 });
  });
  it("still requires manager consent for a member while on", async () => {
    const f = await fixture();
    actor.email = MEMBER;
    const refused = await f.call("/connect", "POST", consent);
    expect(refused.response.status).toBe(403);
    expect(refused.body).not.toMatchObject({ error: "workspace_sharing_restricted" });
    expect(f.sqlite.prepare("SELECT COUNT(*) AS n FROM workspace_app_connections").get()).toEqual({ n: 0 });
  });
  it("leaves an owner's connection unaffected while off", async () => {
    const f = await fixture();
    await updateWorkspaceSharingPolicy(f.env, f.workspace.workspaceId, OWNER, { membersCanShare: false, expectedVersion: 0 });
    const { connection } = await f.connect();
    expect(connection.id).toMatch(/^wci_/);
  });
});
