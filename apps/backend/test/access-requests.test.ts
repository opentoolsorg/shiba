import { DatabaseSync } from "node:sqlite";
import type { AccessRequestInvited, AccessRequestList } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleAccessRequests } from "../src/access-requests-routes.js";
import { ACCESS_REQUEST_DAILY_LIMIT, addAccessRequest, inviteAccessRequest, listAccessRequests } from "../src/access-requests-store.js";
import { handleBetterAuth } from "../src/better-auth.js";
import type { Env } from "../src/env.js";
import { isPublicRequest } from "../src/public-routes.js";
import { scheduledJobs } from "../src/scheduled-jobs.js";
import { isWebsiteForm, websitePreflight, withWebsiteCors } from "../src/website-forms.js";
import { acceptTeamWorkspaceInvitation, getTeamWorkspace, listTeamWorkspaces } from "../src/team-workspaces-store.js";
import { applyAllMigrations } from "./fixtures/all-migrations.js";

const BASE = "https://shiba.example.test", OWNER = "owner@example.test", ASKER = "ana@acme.test";
const DAY = 24 * 60 * 60_000;
const databases: DatabaseSync[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  applyAllMigrations(sqlite);
  databases.push(sqlite);
  const value = (item: unknown): never => (item instanceof Date ? item.getTime() : typeof item === "boolean" ? Number(item) : item ?? null) as never;
  const statement = (sql: string, values: unknown[] = []) => ({
    bind: (...args: unknown[]) => statement(sql, args),
    async all() { return { results: sqlite.prepare(sql).all(...values.map(value)), meta: { changes: Number(sqlite.prepare("SELECT changes() AS c").get()?.c) } }; },
    async run() { return this.all(); },
    async first() { return sqlite.prepare(sql).get(...values.map(value)) ?? null; },
  });
  const database = { prepare: (sql: string) => statement(sql), exec: (sql: string) => sqlite.exec(sql),
    batch: async (items: ReturnType<typeof statement>[]) => {
      sqlite.exec("BEGIN IMMEDIATE");
      try { const results = []; for (const item of items) results.push(await item.all()); sqlite.exec("COMMIT"); return results; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    } } as unknown as D1Database;
  const send = vi.fn(async (_mail: unknown) => ({}));
  const env = { AGENT_AUDIT: database, BETTER_AUTH_SECRET: "fixture-access-requests-secret-32-characters", BETTER_AUTH_URL: BASE,
    BETTER_AUTH_BOOTSTRAP_TOKEN: "fixture-bootstrap", BETTER_AUTH_VERIFICATION_FROM: "auth@example.test", SEND_EMAIL: { send } } as unknown as Env;
  return { sqlite, env, send };
}
const request = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => new Request(`${BASE}${path}`, {
  method, headers: { origin: BASE, "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const ask = (env: Env, body: unknown, headers?: Record<string, string>) => handleAccessRequests(request("/api/access-requests", "POST", body, headers), env);
const count = (sqlite: DatabaseSync) => Number(sqlite.prepare("SELECT COUNT(*) AS c FROM access_requests").get()?.c);

/** Signs up, opens the verification link and signs in, as a person does. */
async function join({ env, sqlite }: ReturnType<typeof fixture>, email: string, headers: Record<string, string>): Promise<string> {
  const account = { email, password: "fixture-password-1" };
  const call = (action: string, body: unknown, extra = {}) => handleBetterAuth(request(`/api/auth/${action}/email`, "POST", body, extra), env, { teamMemberPolicyEnabled: true });
  expect((await call("sign-up", { ...account, name: "Fixture" }, headers))?.status).toBe(200);
  sqlite.prepare('UPDATE "user" SET emailVerified=1 WHERE email=?').run(email);
  const response = await call("sign-in", account);
  expect(response?.status).toBe(200);
  return response?.headers.getSetCookie().map((item) => item.split(";")[0]).join("; ") ?? "";
}

describe("asking for access", () => {
  it("is open to a signed-out person, and only for sending", () => {
    expect(isPublicRequest(request("/api/access-requests", "POST", {}))).toBe(true);
    expect(isPublicRequest(request("/api/access-requests"))).toBe(false);
    expect(isPublicRequest(request(`/api/access-requests/acr_${"a".repeat(24)}/invite`, "POST", {}))).toBe(false);
  });

  it("stores one request for an address, gives a known address the same answer and sends no mail", async () => {
    const { env, sqlite, send } = fixture();
    const first = await ask(env, { email: " Ana@Acme.test ", company: "Acme\n Studio", name: "Ana", note: "Weekly\u0000 reports" });
    const second = await ask(env, { email: ASKER, company: "Somebody else" });
    for (const response of [first, second]) {
      expect(response?.status).toBe(202);
      expect(await response?.json()).toEqual({ ok: true });
    }
    expect((await listAccessRequests(env)).requests).toEqual([
      expect.objectContaining({ email: ASKER, company: "Acme Studio", name: "Ana", note: "Weekly reports", invitedAt: null }),
    ]);
    expect(count(sqlite)).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("takes a demo request from the website, which cannot read, invite or delete", async () => {
    const { env } = fixture();
    const website = { origin: "https://tryshiba.dev" };
    expect((await ask(env, { email: ASKER, name: "Ana Lee", company: "Acme", note: "Demo request. Company size: 11 to 50." }, website))?.status).toBe(202);
    const [saved] = (await listAccessRequests(env)).requests;
    expect(saved).toMatchObject({ email: ASKER, name: "Ana Lee", company: "Acme", note: "Demo request. Company size: 11 to 50." });
    expect((await handleAccessRequests(request(`/api/access-requests/${saved!.id}/invite`, "POST", { expectedInvitedAt: null }, website), env))?.status).toBe(403);
    expect((await handleAccessRequests(request(`/api/access-requests/${saved!.id}`, "DELETE", undefined, website), env))?.status).toBe(403);
  });

  it("keeps the note of a second request from a known address", async () => {
    const { env } = fixture();
    await ask(env, { email: ASKER, company: "Acme", note: "Weekly reports" });
    await ask(env, { email: ASKER, company: "Acme", note: "Demo request." });
    expect((await listAccessRequests(env)).requests.map((item) => item.note)).toEqual(["Demo request. Earlier: Weekly reports"]);
  });

  it("lets only the website post the two forms from another origin", () => {
    const from = (path: string, origin: string) => isWebsiteForm(request(path, "POST", {}, { origin }));
    expect(from("/api/access-requests", "https://tryshiba.dev")).toBe(true);
    expect(from("/api/waitlist", "https://tryshiba.dev")).toBe(true);
    expect(from("/api/access-requests", "https://other.test")).toBe(false);
    expect(from("/api/runs", "https://tryshiba.dev")).toBe(false);
    expect(websitePreflight().headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
    const answer = withWebsiteCors(Response.json({}, { status: 429 }));
    expect([answer.status, answer.headers.get("Access-Control-Allow-Origin")]).toEqual([429, "https://tryshiba.dev"]);
  });

  it("drops a request that fills the hidden field, without saying so", async () => {
    const { env, sqlite } = fixture();
    expect((await ask(env, { email: ASKER, company: "Acme", website: "https://spam.test" }))?.status).toBe(202);
    expect(count(sqlite)).toBe(0);
  });

  it.each([
    ["no address", { company: "Acme" }],
    ["no company", { email: ASKER, company: "  " }],
    ["a note that is too long", { email: ASKER, company: "Acme", note: "x".repeat(501) }],
    ["a body that is too large", { email: ASKER, company: "Acme", note: "x".repeat(5000) }],
    ["a list", []],
  ])("refuses %s", async (_name, body) => {
    const { env, sqlite } = fixture();
    expect((await ask(env, body))?.status).toBe(400);
    expect(count(sqlite)).toBe(0);
  });

  it("refuses another site, a plain form post, too many tries and an app without built-in sign-in", async () => {
    const { env, sqlite } = fixture();
    const body = { email: ASKER, company: "Acme" };
    expect((await ask(env, body, { origin: "https://other.test" }))?.status).toBe(403);
    expect((await ask(env, body, { "content-type": "text/plain" }))?.status).toBe(415);
    const limit = vi.fn(async () => ({ success: false }));
    expect((await ask({ ...env, AUTH_RATE_LIMIT: { limit } } as unknown as Env, body, { "CF-Connecting-IP": "192.0.2.1" }))?.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: "access-request:192.0.2.1" });
    expect((await ask({ ...env, BETTER_AUTH_SECRET: undefined } as Env, body))?.status).toBe(404);
    expect(count(sqlite)).toBe(0);
  });

  it("stops at the daily limit for every address, and opens again the next day", async () => {
    const { env, sqlite } = fixture();
    const now = Date.now();
    for (let index = 0; index < ACCESS_REQUEST_DAILY_LIMIT; index++) await addAccessRequest(env, { email: `p${index}@acme.test`, company: "Acme" }, now);
    for (const email of [ASKER, "p1@acme.test"]) await expect(addAccessRequest(env, { email, company: "Acme" }, now)).rejects.toMatchObject({ status: 429 });
    await addAccessRequest(env, { email: ASKER, company: "Acme" }, now + DAY);
    expect(count(sqlite)).toBe(ACCESS_REQUEST_DAILY_LIMIT + 1);
  });

  it("erases old requests with the scheduled job, also when nobody asks anymore", async () => {
    const { env, sqlite } = fixture();
    const now = Date.now();
    const prune = (days: number) => scheduledJobs["access-requests.prune"](env, now + days * DAY);
    const stored = () => sqlite.prepare("SELECT email FROM access_requests ORDER BY email").all().map((row) => row.email);
    await addAccessRequest(env, { email: ASKER, company: "Acme" }, now);
    await addAccessRequest(env, { email: "invited@acme.test", company: "Acme" }, now);
    const invited = (await listAccessRequests(env)).requests.find((item) => item.email !== ASKER);
    await inviteAccessRequest(env, OWNER, invited?.id ?? "", null, now);
    await prune(30);
    expect(stored()).toEqual([ASKER, "invited@acme.test"]);
    await prune(31);
    expect(stored()).toEqual([ASKER]);
    await prune(180);
    expect(stored()).toEqual([ASKER]);
    await prune(181);
    expect(stored()).toEqual([]);
  });
});

describe("answering a request", () => {
  it("lets the first account invite, and nobody else read, invite or delete", async () => {
    const app = fixture(), { env, send } = app;
    const cookie = await join(app, OWNER, { "x-shiba-bootstrap-token": "fixture-bootstrap" });
    send.mockClear();
    await ask(env, { email: ASKER, company: "Acme" });
    const list = async (headers: Record<string, string>) => handleAccessRequests(request("/api/access-requests", "GET", undefined, headers), env);
    const shown = await list({ cookie });
    expect(shown?.status).toBe(200);
    const directory: AccessRequestList | undefined = await shown?.json();
    const waiting = directory?.requests[0];
    if (!waiting) throw new Error("The request is missing.");
    const path = `/api/access-requests/${waiting.id}`;

    for (const headers of [{}, { cookie, authorization: "Bearer key" }] as Record<string, string>[]) {
      expect((await list(headers))?.status).toBe(403);
      expect((await handleAccessRequests(request(`${path}/invite`, "POST", { expectedInvitedAt: null }, headers), env))?.status).toBe(403);
      expect((await handleAccessRequests(request(path, "DELETE", undefined, headers), env))?.status).toBe(403);
    }
    expect(await listTeamWorkspaces(env, OWNER)).toEqual([]);

    const response = await handleAccessRequests(request(`${path}/invite`, "POST", { expectedInvitedAt: null }, { cookie }), env);
    expect(response?.status).toBe(201);
    const invited = await response?.json() as AccessRequestInvited;
    expect(invited).toMatchObject({ workspaceName: "Acme", emailed: true, request: { email: ASKER, invitedAt: expect.any(Number) } });
    expect(send.mock.calls[0]?.[0]).toMatchObject({ to: ASKER, text: expect.stringContaining(`#invite=${invited.token}`) });

    // The invited person signs up, is an owner of the new workspace, and still cannot open the list.
    const member = await join(app, ASKER, { "x-shiba-workspace-invitation": invited.token });
    const joined = await acceptTeamWorkspaceInvitation(env, ASKER, invited.token);
    expect(joined).toMatchObject({ name: "Acme", membership: { role: "owner" } });
    expect((await list({ cookie: member }))?.status).toBe(403);
    expect(await (await list({ cookie }))?.json()).toEqual({ requests: [], more: false });
  });

  it("gives the link when no mail went out, and deletes a request", async () => {
    const app = fixture(), { env, sqlite } = app;
    const cookie = await join(app, OWNER, { "x-shiba-bootstrap-token": "fixture-bootstrap" });
    await ask(env, { email: ASKER, company: "Acme" });
    const id = (await listAccessRequests(env)).requests[0]?.id;
    const response = await handleAccessRequests(request(`/api/access-requests/${id}/invite`, "POST", { expectedInvitedAt: null }, { cookie }), { ...env, SEND_EMAIL: undefined } as Env);
    expect(await response?.json()).toMatchObject({ emailed: false, token: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect((await handleAccessRequests(request(`/api/access-requests/${id}`, "DELETE", undefined, { cookie }), env))?.status).toBe(200);
    expect(count(sqlite)).toBe(0);
  });

  it("makes one workspace for two clicks, and a new link to it replaces the old one", async () => {
    const { env } = fixture();
    await addAccessRequest(env, { email: ASKER, company: "Acme" });
    const id = (await listAccessRequests(env)).requests[0]?.id ?? "";
    const now = Date.now();
    const first = await inviteAccessRequest(env, OWNER, id, null, now);
    await expect(inviteAccessRequest(env, OWNER, id, null, now)).rejects.toMatchObject({ status: 409 });
    const second = await inviteAccessRequest(env, OWNER, id, first.request.invitedAt, now + 1);
    const workspaces = await listTeamWorkspaces(env, OWNER);
    expect(workspaces).toHaveLength(1);
    await expect(acceptTeamWorkspaceInvitation(env, ASKER, first.token)).rejects.toThrow();
    expect((await acceptTeamWorkspaceInvitation(env, ASKER, second.token)).workspaceId).toBe(workspaces[0]?.workspaceId);
  });

  it("opens a request again when the person asks after the link ended", async () => {
    const { env } = fixture();
    const now = Date.now();
    await addAccessRequest(env, { email: ASKER, company: "Acme" }, now);
    const id = (await listAccessRequests(env)).requests[0]?.id ?? "";
    await inviteAccessRequest(env, OWNER, id, null, now);
    await addAccessRequest(env, { email: ASKER, company: "Acme" }, now + DAY - 1);
    expect((await listAccessRequests(env)).requests[0]?.invitedAt).toBe(now);
    await addAccessRequest(env, { email: ASKER, company: "Acme" }, now + DAY);
    expect((await listAccessRequests(env)).requests[0]).toMatchObject({ id, invitedAt: null });
  });

  it("keeps the request open when the invitation fails", async () => {
    const { env, sqlite } = fixture();
    await addAccessRequest(env, { email: ASKER, company: "Acme" });
    const id = (await listAccessRequests(env)).requests[0]?.id ?? "";
    const now = Date.now();
    const first = await inviteAccessRequest(env, OWNER, id, null, now);
    const [workspace] = await listTeamWorkspaces(env, OWNER);
    sqlite.prepare("UPDATE team_workspace_memberships SET status='removed' WHERE user_id=?").run(OWNER);
    expect(await getTeamWorkspace(env, workspace?.workspaceId ?? "", OWNER)).toBeNull();
    await expect(inviteAccessRequest(env, OWNER, id, first.request.invitedAt, now + 1)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("You left") });
    expect((await listAccessRequests(env)).requests[0]?.invitedAt).toBe(now);
  });
});
