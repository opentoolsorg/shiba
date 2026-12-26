import { createHmac } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { SlackEmployeeAppSetup } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("agents", () => ({
  Agent: class {
    initialState = { startedAt: 0 };
    private current: { startedAt: number } | undefined;
    constructor(protected ctx: DurableObjectState, protected env: unknown) {}
    get state() { return this.current ?? this.initialState; }
    setState(state: { startedAt: number }) { this.current = state; }
    get sessionAffinity() { return "test"; }
    keepAliveWhile<T>(run: () => Promise<T>) { return run(); }
    async listSchedules() { return []; }
  },
}));

import { createCustomAgent } from "../src/custom-agents-store.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { EmployeeRuntime } from "../src/employee-runtime-do.js";
import { allowableAppKinds } from "../src/employee-tool-routes.js";
import { setEmployeeToolLevel } from "../src/employee-tool-levels.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import { replaceEmployeeToolGrants, requestEmployeeActionApproval, resolveEmployeeConnectionGrant } from "../src/employee-tool-store.js";
import type { Env } from "../src/env.js";
import type { ResolvedOrgAuth } from "../src/org-request-auth.js";
import { handleSlackEmployeeEvents } from "../src/slack-employee-events.js";
import { handleSlackEmployeeInteract } from "../src/slack-employee-interact.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation } from "../src/team-workspaces-store.js";
import { hashToolArgs } from "../src/mcp-gateway.js";
import { COMPOSIO_FIXTURE_ENV, composioFixture, composioFixtureAccount, composioFixtureFingerprint, composioFixtureUser } from "./fixtures/composio.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const TEAM = "TACME01", SECRET = "0123456789abcdef0123456789abcdef", TOKEN = "xoxb-own-app-test-token";
const OWNER = "owner@acme.example", MEMBER = "member@acme.example", ADMIN = "admin@acme.example";
const CAPABILITY = "mcp:shiba:integrations.execute";
const REFUND = { orderId: "1001", amount: "20.00", note: "Private note about the customer" };
const PEOPLE: Record<string, string> = { UOWNER: OWNER, UMEMBER: MEMBER, UADMIN: ADMIN };

type Block = { type: string; text?: { text: string }; elements?: Array<{ action_id?: string; value?: string; text?: unknown }> };
type Sent = { method: string; body: Record<string, unknown> & { text?: string; blocks?: Block[] } };

/** Slack and the app connector over HTTP, kept in memory. */
function network() {
  const sent: Sent[] = [], clicks: Array<Record<string, unknown>> = [];
  const slack = { emails: { ...PEOPLE } as Record<string, string | undefined>, unconfirmed: new Set<string>(), guests: new Set<string>(), rejectCards: false };
  const store = composioFixture("shopify", { type: "object", properties: { orderId: { type: "string" }, amount: { type: "string" }, note: { type: "string" } } }, "create_refund");
  let clock = 1_800_000_100;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "127.0.0.1") return store.transport(url, init);
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) as Sent["body"] : {};
    if (url.hostname === "hooks.slack.com") { clicks.push(body); return new Response("ok"); }
    if (url.hostname !== "slack.com") throw new Error(`Unexpected request: ${url.hostname}`);
    const method = url.pathname.replace("/api/", "");
    switch (method) {
      case "auth.test": return Response.json({ ok: true, team_id: TEAM, team: "Acme", user_id: "UOWNBOT", bot_id: "BOWN" }, { headers: { "x-oauth-scopes":
        "app_mentions:read,channels:history,channels:read,chat:write,groups:history,groups:read,im:history,im:read,users:read,users:read.email" } });
      case "bots.info": return Response.json({ ok: true, bot: { id: "BOWN", app_id: "AOWN01" } });
      case "users.info": {
        const id = url.searchParams.get("user")!, email = slack.emails[id];
        return Response.json({ ok: true, user: { id, team_id: TEAM, deleted: false, is_bot: false, is_restricted: slack.guests.has(id),
          is_email_confirmed: !slack.unconfirmed.has(id), profile: { display_name: id, ...(email ? { email } : {}) } } });
      }
      case "conversations.info": return Response.json({ ok: true, channel: { id: url.searchParams.get("channel"), name: "support", is_ext_shared: false, is_private: false } });
      case "conversations.replies": return Response.json({ ok: true, messages: [] });
      case "chat.postMessage":
        if (body.blocks && slack.rejectCards) return Response.json({ ok: false, error: "fixture_card_unavailable" });
        clock += 1; sent.push({ method, body }); return Response.json({ ok: true, channel: body.channel, ts: `${clock}.000100` });
      case "chat.update": case "chat.delete": case "chat.postEphemeral": sent.push({ method, body }); return Response.json({ ok: true });
      default: throw new Error(`Unexpected Slack call: ${method}`);
    }
  });
  const cards = () => sent.filter(({ method, body }) => method === "chat.postMessage" && body.blocks);
  return { sent, clicks, slack, store, cards, privateMessages: () => sent.filter(({ method }) => method === "chat.postEphemeral") };
}

type Plan = Array<{ tool: Record<string, unknown> } | { say: string }>;

/** One company or one self-hosted owner, with an employee that is connected to Slack and to a store. */
async function fixture(options: { team?: boolean; shared?: boolean } = {}) {
  const net = network(), db = customAgentD1();
  const accounts: Record<string, string> = {};
  for (const email of [OWNER, MEMBER, ADMIN]) {
    const id = accounts[email] = crypto.randomUUID();
    db.sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(id, email);
    db.sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind,invitation_id,workspace_id) VALUES(?,?,'invited','fixture-invite','fixture-workspace')").run(id, email);
  }
  const plan: Plan = [], prompts: string[] = [], runtimes = new Map<string, EmployeeRuntime>();
  const env = {
    AGENT_AUDIT: db.database, MODEL_CREDENTIAL_KEY: "ab".repeat(32), WORKER_HOSTNAME: "agents.example.com", ...COMPOSIO_FIXTURE_ENV,
    AI: { async run(_model: string, input: { messages: Array<{ content: unknown }> }) {
      prompts.push(JSON.stringify(input.messages));
      const next = plan.shift() ?? { say: "Done." };
      return "say" in next ? { response: next.say } : { response: "", tool_calls: [{ id: `call_${prompts.length}`, name: "employee_tool_call", arguments: next.tool }] };
    } },
    EmployeeRuntime: { idFromName: (name: string) => name, get(name: string) {
      let runtime = runtimes.get(name);
      if (!runtime) { runtime = startRuntime(env); runtimes.set(name, runtime); }
      return { fetch: (url: string | Request, init?: RequestInit) => runtime.onRequest(new Request(url, init)) };
    } },
  } as unknown as Env;
  const workspace = options.team ? await createTeamWorkspace(env, OWNER, { name: "Acme" }) : null;
  const orgId = workspace ? `team:${workspace.workspaceId}` : "self-hosted";
  for (const [email, role] of workspace ? [[MEMBER, "member"], [ADMIN, "admin"]] as const : []) {
    const invitation = await createTeamWorkspaceInvitation(env, workspace!.workspaceId, OWNER, { email, role });
    await acceptTeamWorkspaceInvitation(env, email, invitation.token);
  }
  const employee = await createCustomAgent(env, orgId, "mia", { name: "Mia", instructions: "Help customers.", toolScopes: [CAPABILITY, "mcp:shiba:run_status"] });
  const auth = { orgId, role: "owner", principal: null, workspace: workspace ? { workspaceId: workspace.workspaceId, userId: OWNER } : null } as unknown as ResolvedOrgAuth;
  const setup = (path: string, body: unknown) => handleCustomAgents(new Request(`https://agents.example.com/api/custom-agents/${employee.id}/slack${path}`, {
    method: "POST", headers: { "content-type": "application/json", origin: "https://agents.example.com" }, body: JSON.stringify(body) }), env, auth) as Promise<Response>;
  const { connection } = await (await setup("/app", {})).json() as SlackEmployeeAppSetup;
  expect((await setup(`/${connection.id}/connect`, { botToken: TOKEN, signingSecret: SECRET })).status).toBe(200);
  db.sqlite.prepare("UPDATE slack_employee_connections SET tool_actor_id=?, created_by=?").run(OWNER, OWNER);

  const owner = JSON.stringify(["better-auth", accounts[OWNER]]);
  const account = composioFixtureAccount(composioFixtureUser("user", owner), "shopify", "ca_store", "Acme store");
  net.store.accounts.push(account);
  await replaceEmployeeToolGrants(env, { orgId, employeeId: employee.id, employeeVersion: employee.version, actorId: OWNER, role: "member", capabilityIds: [CAPABILITY],
    resourcesByCapability: { [CAPABILITY]: ["shopify"] }, resourceConnectionsByCapability: { [CAPABILITY]: { shopify: `cmp_${composioFixtureFingerprint(account)}` } },
    resourcePolicyVersionsByCapability: { [CAPABILITY]: { shopify: "integrations:composio" } }, resourceAccountsByCapability: { [CAPABILITY]: { shopify: owner } } });

  const signed = (raw: string, secret = SECRET) => {
    const ts = String(Math.floor(Date.now() / 1000));
    return { "x-slack-request-timestamp": ts, "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${ts}:${raw}`).digest("hex")}` };
  };
  let events = 0;
  const write = async (text: string, where: Record<string, unknown> = {}) => {
    events += 1;
    const raw = JSON.stringify({ type: "event_callback", api_app_id: "AOWN01", team_id: TEAM, event_id: `Ev${1000 + events}`,
      event: { type: "app_mention", user: "UMEMBER", channel: "CSUPPORT", ts: `1800000000.00000${events}`, text: `<@UOWNBOT> ${text}`, ...where } });
    const response = await handleSlackEmployeeEvents(new Request(`https://agents.example.com/api/slack/employees/${connection.id}/events`, { method: "POST", body: raw, headers: signed(raw) }), env);
    expect(response!.status).toBe(200);
  };
  const click = async (value: string, actionId: string, user: string, change: { secret?: string; payload?: Record<string, unknown> } = {}) => {
    const raw = new URLSearchParams({ payload: JSON.stringify({ type: "block_actions", api_app_id: "AOWN01", team: { id: TEAM }, user: { id: user }, channel: { id: "CSUPPORT" },
      container: { message_ts: "1800000103.000100" }, response_url: "https://hooks.slack.com/actions/T/1/x", actions: [{ action_id: actionId, value }], ...change.payload }) }).toString();
    return await handleSlackEmployeeInteract(new Request(`https://agents.example.com/api/slack/employees/${connection.id}/interact`, { method: "POST", body: raw, headers: signed(raw, change.secret) }), env) as Response;
  };
  const buttons = (item: Sent | undefined) => item?.body.blocks?.find(({ type }) => type === "actions")?.elements ?? [];
  const valueOf = (item: Sent | undefined, actionId: string) => buttons(item).find(({ action_id }) => action_id === actionId)?.value ?? "";
  /** The employee asks for the refund, and its card is in the thread. */
  const askRefund = async (where?: Record<string, unknown>) => {
    plan.push({ tool: { tool: "integrations.execute", args: { toolkitSlug: "shopify", toolSlug: "shopify.create_refund", arguments: REFUND } } }, { say: "The refund waits for approval." });
    await write("refund order 1001", where);
    await vi.waitFor(() => expect(net.cards()).toHaveLength(1), { timeout: 10_000 });
    return valueOf(net.cards()[0], "employee_action_review");
  };
  const review = async (value: string, user = "UOWNER") => {
    const before = net.privateMessages().length;
    await click(value, "employee_action_review", user);
    expect(net.privateMessages()).toHaveLength(before + 1);
    const message = net.privateMessages().at(-1);
    return { message, approve: valueOf(message, "employee_action_approve"), decline: valueOf(message, "employee_action_decline"), always: valueOf(message, "employee_action_always") };
  };
  const status = () => db.sqlite.prepare("SELECT status FROM employee_tool_approvals").all().map((row) => row.status);
  return { ...net, ...db, env, plan, prompts, employee, connection, workspace, write, click, askRefund, review, status };
}

function startRuntime(env: Env): EmployeeRuntime {
  const db = new DatabaseSync(":memory:");
  const ctx = { storage: { sql: { exec(sql: string, ...params: SQLInputValue[]) {
    const statement = db.prepare(sql);
    const rows = statement.columns().length ? statement.all(...params) : (statement.run(...params), []);
    return { toArray: () => rows };
  } } } } as unknown as DurableObjectState;
  const runtime = new EmployeeRuntime(ctx, env);
  void runtime.onStart();
  return runtime;
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("approval buttons in an employee's own Slack app", { timeout: 30_000 }, () => {
  it("runs a refund once, after the owner of the store account approves it", async () => {
    const f = await fixture();
    const card = await f.askRefund();
    expect(f.store.effects).toEqual([]);
    const shown = JSON.stringify(f.cards()[0]!.body.blocks);
    expect(shown).toContain("Approval needed: shopify: create refund");
    expect(shown).toContain("move money");
    expect(shown).not.toContain("Private note");
    expect(f.cards()[0]!.body).toMatchObject({ channel: "CSUPPORT", thread_ts: "1800000000.000001" });

    const { message, approve } = await f.review(card);
    expect(message!.body).toMatchObject({ user: "UOWNER", channel: "CSUPPORT", thread_ts: "1800000000.000001" });
    expect(JSON.stringify(message!.body.blocks)).toContain("Private note about the customer");

    f.plan.push({ tool: { tool: "integrations.execute", args: { toolkitSlug: "shopify", toolSlug: "shopify.create_refund", arguments: REFUND } } }, { say: "The refund is done." });
    await Promise.all([f.click(approve, "employee_action_approve", "UOWNER"), f.click(approve, "employee_action_approve", "UOWNER")]);
    await vi.waitFor(() => expect(f.sent.some(({ body }) => body.text === "The refund is done.")).toBe(true), { timeout: 10_000 });
    expect(f.store.effects).toEqual([REFUND]);
    expect(f.sent.find(({ body }) => body.text === "The refund is done.")!.body.thread_ts).toBe("1800000000.000001");
    const closed = f.sent.find(({ method, body }) => method === "chat.update" && body.text === "Approved: shopify: create refund");
    expect(JSON.stringify(closed!.body.blocks)).toContain("<@UOWNER>");
    expect(JSON.stringify(closed!.body.blocks)).not.toContain("employee_action");
    await f.click(approve, "employee_action_approve", "UOWNER");
    expect(f.clicks.at(-1)!.text).toContain("already decided");
    expect(f.store.effects).toHaveLength(1);
  });

  it("does not offer or accept Always allow for unrelated built-in approvals", async () => {
    const f = await fixture();
    f.env.DASHBOARD_APPROVERS = OWNER;
    const capabilityId = "mcp:shiba:run_status";
    await setEmployeeToolLevel(f.env, { orgId: "self-hosted", employeeId: f.employee.id, capabilityId: CAPABILITY, level: "auto", setBy: OWNER, previousLevel: "ask" });
    await replaceEmployeeToolGrants(f.env, { orgId: "self-hosted", employeeId: f.employee.id, employeeVersion: f.employee.version, actorId: OWNER, role: "member",
      capabilityIds: [capabilityId], resourcesByCapability: { [capabilityId]: ["run-fixture"] } });
    const grant = await resolveEmployeeConnectionGrant(f.env, { orgId: "self-hosted", employeeId: f.employee.id, employeeVersion: f.employee.version, actorId: OWNER, capabilityId, resourceId: "run-fixture" });
    if (!grant) throw new Error("Fixture grant missing");
    const payload = { runId: "run-fixture" };
    const approval = await requestEmployeeActionApproval(f.env, {
      orgId: "self-hosted", employeeId: f.employee.id, employeeVersion: f.employee.version, actorId: OWNER, connectionId: grant.connectionId,
      connectionGeneration: grant.generation, capability: { kind: "mcp", id: capabilityId }, action: "run_status", resourceId: "run-fixture",
      argumentDigest: await hashToolArgs(payload), payload, policyVersion: grant.policyVersion, expiresAt: Date.now() + 60_000,
    });
    const pointer = JSON.stringify({ s: "person", id: approval.approvalId, t: "1800000000.000001", d: false });
    const review = await f.review(pointer);
    expect(review.always).toBe("");
    expect(review.approve).not.toBe("");
    await f.click(review.approve, "employee_action_always", "UOWNER");
    expect(f.status()).toEqual(["pending"]);
    expect(f.sqlite.prepare("SELECT level FROM employee_tool_levels WHERE capability_id=?").all(CAPABILITY + ":free_form")).toEqual([]);
  });

  it("reports a saved approval honestly when the resume inbox is full", async () => {
    const f = await fixture();
    const { approve } = await f.review(await f.askRefund());
    const namespace = f.env.EmployeeRuntime;
    if (!namespace) throw new Error("Fixture runtime is missing.");
    const originalGet = namespace.get.bind(namespace);
    f.env.EmployeeRuntime = { ...namespace, get(id: Parameters<typeof originalGet>[0]) {
      const stub = originalGet(id);
      return { fetch: (url: string | Request, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body ?? "{}")) as { eventId?: string };
        return payload.eventId?.startsWith("approval:") ? Promise.resolve(Response.json({ accepted: false }, { status: 202 })) : stub.fetch(url, init);
      } };
    } } as unknown as typeof namespace;
    await f.click(approve, "employee_action_approve", "UOWNER");
    expect(f.status()).toEqual(["approved"]);
    expect(f.clicks.at(-1)!.text).toContain('Write "go on"');
    expect(f.store.effects).toHaveLength(0);
  });

  it("offers the dashboard instead of Slack cards when Access is configured", async () => {
    const f = await fixture();
    f.env.ACCESS_AUD = "fixture";
    f.plan.push({ tool: { tool: "integrations.execute", args: { toolkitSlug: "shopify", toolSlug: "shopify.create_refund", arguments: REFUND } } }, { say: "It waits in the dashboard." });
    await f.write("refund order 1001");
    await vi.waitFor(() => expect(f.sent.some(({ body }) => body.text === "It waits in the dashboard.")).toBe(true), { timeout: 10_000 });
    expect(f.status()).toEqual(["pending"]);
    expect(f.cards()).toEqual([]);
    expect(f.prompts.at(-1)).toContain("waits for approval in the dashboard");
  });

  it("posts a dashboard fallback when posting an approval card fails", async () => {
    const f = await fixture();
    f.slack.rejectCards = true;
    f.plan.push({ tool: { tool: "integrations.execute", args: { toolkitSlug: "shopify", toolSlug: "shopify.create_refund", arguments: REFUND } } }, { say: "The refund waits." });
    await f.write("refund order 1001");
    await vi.waitFor(() => expect(f.sent.some(({ body }) => String(body.text).includes("An approval card could not be posted"))).toBe(true), { timeout: 10_000 });
    expect(f.status()).toEqual(["pending"]);
    expect(f.store.effects).toHaveLength(0);
  });

  it("does not run a declined refund", async () => {
    const f = await fixture();
    const { decline } = await f.review(await f.askRefund());
    const turns = f.prompts.length;
    await f.click(decline, "employee_action_decline", "UOWNER");
    expect(f.status()).toEqual(["denied"]);
    expect(f.clicks.at(-1)).toMatchObject({ replace_original: true, text: "Declined. The action does not run." });
    expect(f.prompts).toHaveLength(turns);
    expect(f.store.effects).toEqual([]);
  });

  it("gives the reason of a decline to the employee", async () => {
    const f = await fixture();
    const { message, decline } = await f.review(await f.askRefund());
    expect(message!.body.blocks!.some(({ type }) => type === "input")).toBe(true);
    f.plan.push({ say: "I will offer an exchange." });
    await f.click(decline, "employee_action_decline", "UOWNER", { payload: { state: { values: { employee_action_reason: { employee_action_reason: { type: "plain_text_input", value: " Offer an exchange first. " } } } } } });
    await vi.waitFor(() => expect(f.sent.some(({ body }) => body.text === "I will offer an exchange.")).toBe(true), { timeout: 10_000 });
    expect(f.prompts.at(-1)).toContain("My reason: Offer an exchange first.");
    expect(f.status()).toEqual(["denied"]);
    expect(f.store.effects).toEqual([]);
  });

  it("fences the consumed approval in the resumed Auto turn but lets a later refund run", async () => {
    const f = await fixture();
    await setEmployeeToolLevel(f.env, { orgId: "self-hosted", employeeId: f.employee.id, capabilityId: CAPABILITY, level: "auto", setBy: OWNER, previousLevel: "ask" });
    const { always } = await f.review(await f.askRefund());
    const refund = (note: string) => ({ tool: { tool: "integrations.execute", args: { toolkitSlug: "shopify", toolSlug: "shopify.create_refund", arguments: { ...REFUND, note } } } });
    f.plan.push(refund(REFUND.note), refund(REFUND.note), { say: "The refund is done." });
    await f.click(always, "employee_action_always", "UOWNER");
    expect(f.clicks.at(-1)!.text).toContain("no longer asks for: Money");
    await vi.waitFor(() => expect(f.sent.some(({ body }) => body.text === "The refund is done.")).toBe(true), { timeout: 10_000 });
    expect(f.store.effects).toEqual([REFUND]);
    expect(f.prompts.at(-1)).toContain("This exact action already ran. Shiba did not send it again.");
    f.plan.push(refund("second"), { say: "The second refund is done." });
    await f.write("refund the other one");
    await vi.waitFor(() => expect(f.sent.some(({ body }) => body.text === "The second refund is done.")).toBe(true), { timeout: 10_000 });
    expect(f.store.effects).toEqual([REFUND, { ...REFUND, note: "second" }]);
    expect(f.cards()).toHaveLength(1);
  });

  it("offers the future only to a workspace owner or admin, and only while the kind is what makes it wait", async () => {
    const f = await fixture({ team: true });
    const who = (userId: string) => ({ orgId: `team:${f.workspace!.workspaceId}`, workspaceId: f.workspace!.workspaceId, userId, accountId: null });
    const kinds = (userId: string) => allowableAppKinds(f.env, who(userId), f.employee.id, "shopify.create_refund", REFUND);
    expect(await kinds(OWNER)).toEqual([]); // Unset app level is Ask.
    await setEmployeeToolLevel(f.env, { orgId: who(OWNER).orgId, employeeId: f.employee.id, capabilityId: CAPABILITY, level: "auto", setBy: OWNER, previousLevel: "ask" });
    expect(await kinds(OWNER)).toEqual(["money"]);
    expect(await kinds(MEMBER)).toEqual([]);
    await setEmployeeAccess(f.env, f.workspace!.workspaceId, f.employee.id, OWNER, { principalKind: "user", principalId: MEMBER, level: "manage" });
    expect(await kinds(MEMBER)).toEqual([]);
    await setEmployeeToolLevel(f.env, { orgId: who(OWNER).orgId, employeeId: f.employee.id, capabilityId: CAPABILITY, level: "ask", setBy: OWNER });
    expect(await kinds(OWNER)).toEqual([]);
  });

  it("shows the details to nobody else, and lets nobody else decide", async () => {
    const f = await fixture();
    const card = await f.askRefund();
    const { approve } = await f.review(card);
    const refuse = async (user: string, text: string) => {
      await f.click(card, "employee_action_review", user);
      expect(f.clicks.at(-1)!.text).toContain(text);
      await f.click(approve, "employee_action_approve", user);
      expect(f.clicks.at(-1)!.text).toContain(text);
    };
    await refuse("UMEMBER", "Only the person who owns the connected account");
    f.slack.guests.add("UADMIN");
    await refuse("UADMIN", "Only a full member");
    // Another person may not claim the owner's address before Slack confirms it.
    f.slack.emails.UOTHER = OWNER; f.slack.unconfirmed.add("UOTHER");
    await refuse("UOTHER", "cannot find your dashboard account");
    f.sqlite.prepare(`UPDATE "user" SET emailVerified=0 WHERE email=?`).run(OWNER);
    await refuse("UOWNER", "cannot find your dashboard account");
    expect(f.privateMessages()).toHaveLength(1);
    expect(f.status()).toEqual(["pending"]);
  });

  it("refuses a wrong signature, another app and another Slack workspace", async () => {
    const f = await fixture();
    const { approve } = await f.review(await f.askRefund());
    expect((await f.click(approve, "employee_action_approve", "UOWNER", { secret: "f".repeat(32) })).status).toBe(401);
    await f.click(approve, "employee_action_approve", "UOWNER", { payload: { api_app_id: "AOTHER" } });
    await f.click(approve, "employee_action_approve", "UOWNER", { payload: { team: { id: "TOTHER" } } });
    await f.click(approve, "employee_action_approve", "UOWNER", { payload: { response_url: "https://evil.example/actions/x" } });
    expect(f.status()).toEqual(["pending"]);
    expect(f.clicks).toEqual([]);
  });

  it("does not decide a request after its time", async () => {
    const f = await fixture();
    const { approve } = await f.review(await f.askRefund());
    f.sqlite.prepare("UPDATE employee_tool_approvals SET expires_at=?").run(Date.now() - 1);
    await f.click(approve, "employee_action_approve", "UOWNER");
    expect(f.clicks.at(-1)!.text).toContain("its time ran out");
    expect(f.status()).toEqual(["expired"]);
  });

  it("offers no approval for details that do not fit", async () => {
    const f = await fixture();
    const card = await f.askRefund();
    f.sqlite.prepare("UPDATE employee_tool_approvals SET payload_json=json_set(payload_json,'$.arguments.note',?)").run("x".repeat(4000));
    const { message, approve } = await f.review(card);
    expect(approve).toBe("");
    expect(JSON.stringify(message!.body.blocks)).toContain("too long to show here");
  });

  it("points to the dashboard when the app is from before the buttons", async () => {
    const f = await fixture();
    f.slack.emails = {};
    f.plan.push({ tool: { tool: "integrations.execute", args: { toolkitSlug: "shopify", toolSlug: "shopify.create_refund", arguments: REFUND } } }, { say: "It waits in the dashboard." });
    await f.write("refund order 1001");
    await vi.waitFor(() => expect(f.sent.some(({ body }) => body.text === "It waits in the dashboard.")).toBe(true), { timeout: 10_000 });
    expect(f.status()).toEqual(["pending"]);
    expect(f.cards()).toEqual([]);
    expect(f.prompts.at(-1)).toContain("waits for approval in the dashboard");
  });
});
