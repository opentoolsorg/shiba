import { createHmac } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { EmployeeSurfaceConversations, EmployeeSurfacesOverview, EmployeeSurfaceTranscript, SlackEmployeeAppSetup, SlackEmployeeState } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { createCustomAgent, setCustomAgentArchived } from "../src/custom-agents-store.js";
import { setChatThreadMuted } from "../src/chat-commands.js";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { EmployeeRuntime } from "../src/employee-runtime-do.js";
import type { Env } from "../src/env.js";
import type { ResolvedOrgAuth } from "../src/org-request-auth.js";
import { isAuthenticated } from "../src/request-auth.js";
import { handleSlackEmployeeEvents, routeSlackChannelEmployee } from "../src/slack-employee-events.js";
import { slackChunks, slackText } from "../src/slack-employee-reply.js";
import { slackPlainText } from "../src/slack-employee-conversations.js";
import { getSlackConnection, noteSlackChannel } from "../src/slack-employee-store.js";
import type { SlackEventCallbackBody } from "../src/slack-events.js";
import { slackEmployeeIdentity } from "../src/slack-persona.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { countD1Trips } from "./fixtures/d1-trips.js";

const ORG = "self-hosted";
const TEAM = "TACME01";
const SECRET = "0123456789abcdef0123456789abcdef";
const OWN_TOKEN = "xoxb-own-app-test-token";
const SHARED_TOKEN = "xoxb-shared-test-token";
const REQUIRED = "app_mentions:read,channels:history,channels:read,chat:write,groups:history,groups:read,im:history,im:read,users:read,users:read.email";
const auth = { orgId: ORG, role: "owner", workspace: null, principal: null } as unknown as ResolvedOrgAuth;

const BOTS = new Set(["UOWNBOT", "USHARED", "ULEO"]);

type Sent = { method: string; token: string; body: Record<string, unknown> };

/** Slack's Web API, kept in memory: it accepts posts and edits, and remembers them. */
function slackApi() {
  const sent: Sent[] = [];
  const settings = {
    scopes: REQUIRED,
    appId: "AOWN01",
    external: false,
    /** What Slack says about each channel. A channel that is not here is public. */
    channels: {} as Record<string, Record<string, unknown>>,
    guests: new Set<string>(),
    history: [] as Array<Record<string, unknown>>,
    failPosts: false,
    failLookups: false,
    failChannels: false,
    /** How many times a channel was looked up. */
    channelLookups: 0,
  };
  let clock = 1_800_000_100;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "slack.com") throw new Error(`Unexpected request: ${url.hostname}`);
    const token = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) as Record<string, unknown> : {};
    const shared = token === SHARED_TOKEN;
    switch (url.pathname.replace("/api/", "")) {
      case "auth.test":
        if (!shared && token !== OWN_TOKEN) return Response.json({ ok: false, error: "invalid_auth" });
        return Response.json(
          { ok: true, team_id: TEAM, team: "Acme", user_id: shared ? "USHARED" : "UOWNBOT", bot_id: shared ? "BSHARED" : "BOWN" },
          { headers: { "x-oauth-scopes": settings.scopes } },
        );
      case "bots.info": return Response.json({ ok: true, bot: { id: url.searchParams.get("bot"), app_id: settings.appId } });
      case "users.info": {
        const id = url.searchParams.get("user")!;
        if (settings.failLookups) return Response.json({ ok: false, error: "internal_error" });
        return Response.json({ ok: true, user: {
          id, team_id: TEAM, deleted: false, is_bot: BOTS.has(id), is_restricted: settings.guests.has(id), profile: { display_name: "Asha" },
        } });
      }
      case "conversations.info": settings.channelLookups += 1;
        if (settings.failChannels) return Response.json({ ok: false, error: "internal_error" });
        if (url.searchParams.get("channel")!.startsWith("D")) return Response.json({ ok: true, channel: { id: url.searchParams.get("channel"), is_im: true, user: "UASHA" } });
        return Response.json({ ok: true, channel: { id: url.searchParams.get("channel"), name: "support", is_ext_shared: settings.external, is_private: false, ...settings.channels[url.searchParams.get("channel")!] } });
      case "conversations.replies": return Response.json({ ok: true, messages: settings.history });
      case "chat.postMessage":
        if (settings.failPosts) return Response.json({ ok: false, error: "not_in_channel" });
        sent.push({ method: "post", token, body });
        clock += 1;
        return Response.json({ ok: true, channel: body.channel, ts: `${clock}.000100` });
      case "chat.update":
        sent.push({ method: "update", token, body });
        return Response.json({ ok: true });
      case "chat.delete":
        sent.push({ method: "delete", token, body });
        return Response.json({ ok: true });
      default: throw new Error(`Unexpected Slack call: ${url.pathname}`);
    }
  });
  /** What people still see: each answer, without the first "Working on it…". */
  const answers = () => sent.filter(({ method, body }) => method === "post" && body.text !== "Working on it…").map(({ body }) => body.text);
  /** Waits until this many answers are out and nothing is left open. */
  const settled = (count: number) => vi.waitFor(() => {
    expect(answers()).toHaveLength(count);
    const texts = sent.filter(({ body }) => body.text === "Working on it…").length;
    expect(sent.filter(({ method }) => method === "delete")).toHaveLength(texts);
  });
  return { sent, settings, answers, settled };
}

async function fixture(options: { answer?: (asked: string) => Promise<string>; orgId?: string } = {}) {
  const { database } = customAgentD1();
  const prompts: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  const runtimes = new Map<string, EmployeeRuntime>();
  const env = {
    AGENT_AUDIT: database,
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
    WORKER_HOSTNAME: "agents.example.com",
    SLACK_BOT_TOKEN: SHARED_TOKEN,
    AI: {
      async run(_model: string, input: { messages: Array<{ role: string; content: string }> }) {
        prompts.push(input);
        return { response: await (options.answer ?? (async () => "The refund takes **5 days**."))(input.messages.at(-1)!.content) };
      },
    },
    EmployeeRuntime: {
      idFromName: (name: string) => name,
      get(name: string) {
        let runtime = runtimes.get(name);
        if (!runtime) {
          runtime = startRuntime(new DatabaseSync(":memory:"), env);
          runtimes.set(name, runtime);
        }
        return { fetch: (url: string, init?: RequestInit) => runtime.onRequest(new Request(url, init)) };
      },
    },
  } as unknown as Env;
  const employee = await createCustomAgent(env, options.orgId ?? ORG, "mia", {
    name: "Mia from Acme", title: "Support", emoji: "💬", instructions: "Help customers.",
  });
  return { env, employee, prompts, runtimes };
}

function startRuntime(db: DatabaseSync, env: Env): EmployeeRuntime {
  const ctx = {
    storage: { sql: { exec(sql: string, ...params: SQLInputValue[]) {
      const statement = db.prepare(sql);
      const rows = statement.columns().length ? statement.all(...params) : (statement.run(...params), []);
      return { toArray: () => rows };
    } } },
  } as unknown as DurableObjectState;
  const runtime = new EmployeeRuntime(ctx, env);
  void runtime.onStart();
  return runtime;
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

const setup = (f: Fixture, path: string, method = "GET", body?: unknown, as = auth) =>
  handleCustomAgents(new Request(`https://agents.example.com/api/custom-agents/${f.employee.id}/slack${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "https://agents.example.com" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), f.env, as) as Promise<Response>;

async function connectOwnApp(f: Fixture): Promise<string> {
  const created = await (await setup(f, "/app", "POST", {})).json() as SlackEmployeeAppSetup;
  const connected = await setup(f, `/${created.connection.id}/connect`, "POST", { botToken: OWN_TOKEN, signingSecret: SECRET });
  expect(connected.status).toBe(200);
  return created.connection.id;
}

const dashboard = (f: Fixture, path: string, as = auth, method = "GET") =>
  handleCustomAgents(new Request(`https://agents.example.com/api/custom-agents${path}`, {
    method, headers: { origin: "https://agents.example.com", "content-type": "application/json" }, ...(method === "GET" ? {} : { body: "{}" }),
  }), f.env, as) as Promise<Response>;
const overview = async (f: Fixture, as = auth) => await (await dashboard(f, "/surfaces", as)).json() as EmployeeSurfacesOverview;
const conversationsPath = (f: Fixture, id?: string) => `/${f.employee.id}/surfaces/slack/conversations${id ? `/${encodeURIComponent(id)}` : ""}`;
const conversations = async (f: Fixture) => await (await dashboard(f, conversationsPath(f))).json() as EmployeeSurfaceConversations;

let eventCount = 0;
beforeEach(() => { eventCount = 0; });

function event(message: Record<string, unknown>, envelope: Record<string, unknown> = {}) {
  eventCount += 1;
  return {
    type: "event_callback", api_app_id: "AOWN01", team_id: TEAM, event_id: `Ev08MFMK${1000 + eventCount}`,
    event: { type: "app_mention", user: "UASHA", channel: "CSUPPORT", ts: `1800000000.00000${eventCount}`, ...message },
    ...envelope,
  };
}

function deliver(f: Fixture, id: string, body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${createHmac("sha256", secret).update(`v0:${ts}:${raw}`).digest("hex")}`;
  return handleSlackEmployeeEvents(new Request(`https://agents.example.com/api/slack/employees/${id}/events`, {
    method: "POST", body: raw, headers: { "x-slack-request-timestamp": ts, "x-slack-signature": signature },
  }), f.env) as Promise<Response>;
}

const lastProblem = async (f: Fixture, id: string) => (await getSlackConnection(f.env, id))?.last_problem;

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("an employee's own Slack app", () => {
  it("prepares an app that carries only the employee's name", async () => {
    slackApi();
    const f = await fixture();
    const created = await (await setup(f, "/app", "POST", {})).json() as SlackEmployeeAppSetup;
    const manifest = JSON.parse(created.manifest);
    expect(manifest.display_information).toEqual({ name: "Mia from Acme", description: "Support" });
    expect(manifest.features.bot_user.display_name).toBe("Mia from Acme");
    expect(manifest.settings.event_subscriptions.request_url).toBe(`https://agents.example.com/api/slack/employees/${created.connection.id}/events`);
    expect(manifest.settings.interactivity).toEqual({ is_enabled: true, request_url: `https://agents.example.com/api/slack/employees/${created.connection.id}/interact` });
    expect(created.manifest.toLowerCase()).not.toContain("shiba");
    expect(JSON.parse(new URL(created.createUrl).searchParams.get("manifest_json")!)).toEqual(manifest);
    const again = await (await setup(f, "/app", "POST", {})).json() as SlackEmployeeAppSetup;
    expect(again.connection.id).toBe(created.connection.id);
  });

  it("answers Slack's address check before the keys are known", async () => {
    slackApi();
    const f = await fixture();
    const { connection } = await (await setup(f, "/app", "POST", {})).json() as SlackEmployeeAppSetup;
    const response = await deliver(f, connection.id, { type: "url_verification", challenge: "abc123" }, "unknown");
    expect(await response.json()).toEqual({ challenge: "abc123" });
  });

  it("stores the keys encrypted and never returns them", async () => {
    slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    const stored = JSON.stringify(await getSlackConnection(f.env, id));
    expect(stored).not.toContain(OWN_TOKEN);
    expect(stored).not.toContain(SECRET);
    const state = await (await setup(f, "")).json() as SlackEmployeeState;
    expect(state.connections).toEqual([expect.objectContaining({ id, state: "active", teamName: "Acme", toolActorId: null })]);
    expect(JSON.stringify(state)).not.toContain("cipher");
  });

  it("explains a refused token and missing permissions", async () => {
    const { settings } = slackApi();
    const f = await fixture();
    const { connection } = await (await setup(f, "/app", "POST", {})).json() as SlackEmployeeAppSetup;
    const refused = await setup(f, `/${connection.id}/connect`, "POST", { botToken: "xoxb-wrong-test-token", signingSecret: SECRET });
    expect([refused.status, (await refused.json() as { error: string }).error]).toEqual([422, expect.stringContaining("Slack refused this bot token")]);
    settings.scopes = "chat:write";
    const missing = await setup(f, `/${connection.id}/connect`, "POST", { botToken: OWN_TOKEN, signingSecret: SECRET });
    expect((await missing.json() as { error: string }).error).toContain("app_mentions:read");
    const shared = await setup(f, `/${connection.id}/connect`, "POST", { botToken: SHARED_TOKEN, signingSecret: SECRET });
    expect(shared.status).toBe(409);
  });

  it("answers a mention in the thread, as the app itself", async () => {
    const { sent, settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    expect((await deliver(f, id, event({ text: "<@UOWNBOT> how long is a refund?" }))).status).toBe(200);
    await settled(1);
    const [working, answer, removed] = sent;
    const place = { channel: "CSUPPORT", thread_ts: "1800000000.000001" };
    expect(working).toMatchObject({ method: "post", token: OWN_TOKEN, body: { ...place, text: "Working on it…" } });
    expect(answer).toMatchObject({ method: "post", token: OWN_TOKEN, body: { ...place, text: "The refund takes *5 days*.", unfurl_links: false } });
    expect(removed).toMatchObject({ method: "delete", body: { channel: "CSUPPORT", ts: "1800000101.000100" } });
    expect(answer!.body).not.toHaveProperty("username");
    expect(f.prompts[0]!.messages.at(-1)!.content).toBe("Asha: how long is a refund?");
    expect(f.prompts[0]!.messages[0]!.content).toContain("You appear there as Mia from Acme.");
  });

  it("answers also when the dashboard's record of the channel is not saved", async () => {
    const { answers, settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    await f.env.AGENT_AUDIT.prepare("DROP TABLE slack_employee_channels").run();
    await deliver(f, id, event({ text: "<@UOWNBOT> how long is a refund?" }));
    await settled(1);
    expect(answers()).toEqual(["The refund takes *5 days*."]);
  });

  it("answers a direct message without a thread, and keeps one conversation", async () => {
    const { sent, settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    const dm = { type: "message", channel: "DASHA01", channel_type: "im" };
    await deliver(f, id, event({ ...dm, text: "Hello" }));
    await settled(1);
    await deliver(f, id, event({ ...dm, text: "And in Goa?" }));
    await settled(2);
    expect(sent[0]!.body).not.toHaveProperty("thread_ts");
    expect(f.prompts[1]!.messages.filter(({ role }) => role !== "system").map(({ content }) => content))
      .toEqual(["Asha: Hello", "The refund takes **5 days**.", "Asha: And in Goa?"]);
  });

  it("answers one message once, also when Slack sends it again or sends both events", async () => {
    const { settled, answers } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    const mention = event({ text: "<@UOWNBOT> hi" });
    await deliver(f, id, mention);
    await deliver(f, id, mention);
    await deliver(f, id, event({ type: "message", ts: mention.event.ts, text: "<@UOWNBOT> hi" }));
    await settled(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answers()).toHaveLength(1);
  });

  it("answers follow-ups in its own thread, and stays out of other talk", async () => {
    const { settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ type: "message", text: "Lunch?" }));
    await deliver(f, id, event({ type: "message", text: "Yes", thread_ts: "1700000000.000001" }));
    await deliver(f, id, event({ text: "<@UOWNBOT> hi", ts: "1800000000.000500" }));
    await settled(1);
    await deliver(f, id, event({ type: "message", text: "and for EU orders?", thread_ts: "1800000000.000500" }));
    await settled(2);
    expect(f.prompts).toHaveLength(2);
  });

  it("answers every new message only when that is chosen", async () => {
    const { settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    expect((await setup(f, `/${id}`, "PATCH", { replyMode: "all" })).status).toBe(200);
    await deliver(f, id, event({ type: "message", text: "Where is my order?" }));
    await settled(1);
  });

  it("gives the earlier thread to an employee that joins it", async () => {
    const { settings, settled } = slackApi();
    settings.history = [
      { ts: "1700000000.000001", user: "UBEN", text: "Order 12 is late" },
      { ts: "1800000000.000001", user: "UASHA", text: "<@UOWNBOT> help" },
    ];
    const f = await fixture();
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ text: "<@UOWNBOT> help", thread_ts: "1700000000.000001" }));
    await settled(1);
    const asked = f.prompts[0]!.messages.at(-1)!.content;
    expect(asked).toContain("<@UBEN>: Order 12 is late");
    expect(asked.match(/help/g)).toHaveLength(1);
  });

  it.each([
    ["a guest", (s: ReturnType<typeof slackApi>["settings"]) => { s.guests.add("UASHA"); }, "guest"],
    ["a channel shared with another company", (s: ReturnType<typeof slackApi>["settings"]) => { s.external = true; }, "shared with another company"],
  ])("says nothing to %s, and shows why in the setup", async (_name, arrange, reason) => {
    const { sent, settings } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    arrange(settings);
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await vi.waitFor(async () => expect(await lastProblem(f, id)).toContain(reason));
    expect(sent).toEqual([]);
    expect(f.prompts).toEqual([]);
  });

  it("refuses a wrong signature, another app and another Slack workspace", async () => {
    slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    expect((await deliver(f, id, event({ text: "<@UOWNBOT> hi" }), "f".repeat(32))).status).toBe(401);
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }, { api_app_id: "AOTHER" }));
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }, { team_id: "TOTHER" }));
    expect(f.runtimes.size).toBe(0);
    expect((await deliver(f, `sla_${"0".repeat(32)}`, event({ text: "hi" }))).status).toBe(404);
  });

  it("erases the keys when the app is removed in Slack or in the dashboard", async () => {
    slackApi();
    const f = await fixture();
    const first = await connectOwnApp(f);
    await deliver(f, first, event({ type: "app_uninstalled" }));
    const second = await connectOwnApp(f);
    expect((await setup(f, `/${second}`, "DELETE")).status).toBe(200);
    const rows = await f.env.AGENT_AUDIT.prepare("SELECT state, token_cipher, secret_cipher FROM slack_employee_connections").all();
    expect(rows.results).toEqual([first, second].map(() => ({ state: "revoked", token_cipher: null, secret_cipher: null })));
  });

  it("does not answer for an archived employee", async () => {
    const { sent } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    await setCustomAgentArchived(f.env, ORG, f.employee.id, true);
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await vi.waitFor(async () => expect(await lastProblem(f, id)).toContain("archived"));
    expect(sent).toEqual([]);
  });

  it("closes a message that a restart left open", async () => {
    const { sent } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    const db = new DatabaseSync(":memory:");
    startRuntime(db, f.env);
    db.prepare("INSERT INTO employee_surface_messages VALUES(?, 'slack', ?, '1800000101.000100', 'open', 1)").run(`slack:${id}:EV1`, JSON.stringify({
      connectionId: id, eventId: "EV1", userId: "UASHA", text: "hi", ts: "1800000000.000001", threadTs: null, channelId: "CSUPPORT", direct: false, addressed: true,
    }));
    startRuntime(db, f.env);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "update", body: { ts: "1800000101.000100", text: expect.stringContaining("interrupted") } });
    expect(db.prepare("SELECT state, payload_json FROM employee_surface_messages").get()).toEqual({ state: "done", payload_json: "{}" });
  });

  it("answers a message that waited during a restart", async () => {
    const { sent, answers, settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    const db = new DatabaseSync(":memory:");
    startRuntime(db, f.env);
    const waiting = (eventId: string, sign: string | null, createdAt: number) => db.prepare("INSERT INTO employee_surface_messages VALUES(?, 'slack', ?, ?, 'open', ?)").run(`slack:${id}:${eventId}`, JSON.stringify({
      connectionId: id, eventId, userId: "UASHA", text: "hi", ts: "1800000000.000001", threadTs: null, channelId: "CSUPPORT", direct: false, addressed: true,
    }), sign, createdAt);
    waiting("EV1", null, Date.now());
    // Slack may show something of the second one already, and the third one is too old. Both stay without an answer, as before.
    waiting("EV2", "", Date.now());
    waiting("EV3", null, 1);
    startRuntime(db, f.env);
    await settled(1);
    await vi.waitFor(() => expect(db.prepare("SELECT event_id FROM employee_surface_messages WHERE state='open'").all()).toEqual([]));
    expect(answers()).toEqual(["The refund takes *5 days*."]);
    expect(sent.filter(({ method }) => method === "update")).toEqual([]);
  });

  it("answers one thread in order, and another thread meanwhile", async () => {
    const { answers, settled } = slackApi();
    let release!: (text: string) => void;
    const slow = new Promise<string>((resolve) => { release = resolve; });
    const f = await fixture({ answer: (asked) => asked.includes("one") ? slow : Promise.resolve(`Answer to ${asked}`) });
    const id = await connectOwnApp(f);
    const thread_ts = "1800000000.000500";
    await deliver(f, id, event({ text: "<@UOWNBOT> one", ts: thread_ts }));
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1));
    await deliver(f, id, event({ type: "message", text: "two", thread_ts }));
    await deliver(f, id, event({ type: "message", text: "three", thread_ts }));
    await deliver(f, id, event({ text: "<@UOWNBOT> other" }));
    await vi.waitFor(() => expect(answers()).toEqual(["Answer to Asha: other"]));
    release("First.");
    await settled(4);
    expect(answers().slice(1)).toEqual(["First.", "Answer to Asha: two", "Answer to Asha: three"]);
  });

  it("checks a direct message with Slack, not with the event", async () => {
    const { sent, settings } = slackApi();
    settings.external = true;
    const f = await fixture();
    const id = await connectOwnApp(f);
    // Somebody who has the signing secret can write any event.
    await deliver(f, id, event({ type: "message", channel: "CSUPPORT", channel_type: "im", text: "hi" }));
    await deliver(f, id, event({ type: "message", channel: "DOTHER1", channel_type: "im", user: "UBEN", text: "hi" }));
    await vi.waitFor(async () => expect(await lastProblem(f, id)).toContain("who can read"));
    expect(sent).toEqual([]);
    expect(f.prompts).toEqual([]);
  });

  it("does not blame the person when Slack fails", async () => {
    const { settings } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    settings.failLookups = true;
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await vi.waitFor(async () => expect(await lastProblem(f, id)).toContain("Slack did not answer"));
  });

  it("tells the person when the answer itself fails", async () => {
    const { answers, settled } = slackApi();
    const f = await fixture({ answer: async () => { throw new Error("provider key sk-secret"); } });
    await deliver(f, await connectOwnApp(f), event({ text: "<@UOWNBOT> hi" }));
    await settled(1);
    expect(answers()).toEqual(["Employee inference failed."]);
  });

  it("forgets its Slack conversations when it is removed", async () => {
    const { settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await settled(1);
    const conversation = `slack:${id}:CSUPPORT:1800000000.000001`;
    const runtime = [...f.runtimes.values()][0]!;
    const messages = async () => ((await (await runtime.onRequest(new Request(`https://do/internal/employee-runtime/state?conversationId=${encodeURIComponent(conversation)}`))).json()) as { messages: unknown[] }).messages;
    expect(await messages()).toHaveLength(2);
    await setup(f, `/${id}`, "DELETE");
    expect(await messages()).toEqual([]);
  });

  it("lets the event address through without a dashboard sign-in, and nothing near it", () => {
    const env = { REQUIRE_ACCESS: "1" } as unknown as Env;
    const open = (path: string) => isAuthenticated(new Request(`https://agents.example.com${path}`, { method: "POST" }), env);
    expect(open(`/api/slack/employees/sla_${"a".repeat(32)}/events`)).toBe(true);
    expect(open(`/api/slack/employees/sla_${"a".repeat(32)}/interact`)).toBe(true);
    expect(open(`/api/slack/employees/sla_${"a".repeat(32)}/interact/more`)).toBe(false);
    expect(open(`/api/slack/employees/sla_${"a".repeat(32)}`)).toBe(false);
    expect(open(`/api/custom-agents/x/slack/app`)).toBe(false);
  });
});

describe("a channel with its own employee on the shared app", () => {
  const authorizations = [{ is_bot: true, user_id: "USHARED" }];
  const shared = (message: Record<string, unknown>) => event(message, { api_app_id: "ASHARED", authorizations }) as unknown as SlackEventCallbackBody;
  const assign = async (f: Fixture, body: Record<string, unknown> = {}) => {
    const response = await setup(f, "/channel", "POST", { channelId: "CSUPPORT", ...body });
    expect(response.status).toBe(201);
    return (await response.json() as SlackEmployeeState).connections[0]!;
  };

  it("answers there under the employee's name and picture", async () => {
    const { sent, settled } = slackApi();
    const f = await fixture();
    expect(await assign(f)).toMatchObject({ kind: "channel", channelName: "#support", replyMode: "mentions" });
    expect(await routeSlackChannelEmployee(shared({ text: "<@USHARED> how long is a refund?" }), f.env)).toBe(true);
    await settled(1);
    expect(sent[0]).toMatchObject({ token: SHARED_TOKEN, body: { username: "Mia from Acme", icon_emoji: ":speech_balloon:" } });
  });

  it("leaves other channels, plain talk, commands and coding requests to the shared app", async () => {
    slackApi();
    const f = await fixture();
    await assign(f);
    for (const message of [
      { text: "<@USHARED> hi", channel: "COTHER" },
      { type: "message", text: "Lunch?" },
      { text: "<@USHARED> employee:mia fix the build" },
      { text: "<@USHARED> employees" },
      { type: "message", channel: "DASHA01", channel_type: "im", text: "hi" },
    ]) expect(await routeSlackChannelEmployee(shared(message), f.env)).toBe(false);
    expect(f.runtimes.size).toBe(0);
  });

  it("gives the channel back to the shared app while the employee is archived", async () => {
    const { settled } = slackApi();
    const f = await fixture();
    const { id } = await assign(f);
    const ask = () => routeSlackChannelEmployee(shared({ text: "<@USHARED> how long is a refund?" }), f.env);
    await setCustomAgentArchived(f.env, ORG, f.employee.id, true);
    expect(await ask()).toBe(false);
    await setCustomAgentArchived(f.env, ORG, f.employee.id, false);
    expect(await ask()).toBe(true);
    await settled(1);
    await setCustomAgentArchived(f.env, ORG, f.employee.id, true);
    expect((await (await setup(f, `/${id}`, "DELETE")).json() as SlackEmployeeState).connections).toEqual([]);
  });

  it("leaves a coding thread to the coding lane, also one from before the setup", async () => {
    const { settings, settled } = slackApi();
    const f = await fixture();
    await assign(f);
    const thread_ts = "1700000000.000001";
    settings.history = [{ ts: thread_ts, user: "UASHA", text: "employee:qa fix the build" }, { ts: "1700000001.000001", bot_id: "BSHARED", text: "on it." }];
    expect(await routeSlackChannelEmployee(shared({ text: "<@USHARED> also add tests", thread_ts }), f.env)).toBe(false);
    settings.history = [{ ts: thread_ts, user: "UBEN", text: "Order 12 is late" }];
    expect(await routeSlackChannelEmployee(shared({ text: "<@USHARED> can you help?", thread_ts }), f.env)).toBe(true);
    await settled(1);
    expect(await routeSlackChannelEmployee(shared({ text: "<@USHARED> employee:mia fix it", thread_ts }), f.env)).toBe(false);
    expect(await routeSlackChannelEmployee(shared({ type: "message", text: "thanks", thread_ts }), f.env)).toBe(false);
  });

  it("stays quiet for an aside and in a muted thread", async () => {
    const { settled } = slackApi();
    const f = await fixture();
    Object.assign(f.env, { SHIBA_CHAT_COMMANDS: "1" });
    await assign(f);
    const thread_ts = "1800000000.000500";
    expect(await routeSlackChannelEmployee(shared({ text: "<@USHARED> hi", ts: thread_ts }), f.env)).toBe(true);
    await settled(1);
    expect(await routeSlackChannelEmployee(shared({ type: "message", text: "aside: ignore this", thread_ts }), f.env)).toBe(false);
    await setChatThreadMuted(f.env, `slack:${TEAM}:CSUPPORT:${thread_ts}`, true, "slack:UASHA");
    expect(await routeSlackChannelEmployee(shared({ type: "message", text: "and tomorrow?", thread_ts }), f.env)).toBe(false);
  });

  it("has one employee for each channel, and never one from another workspace", async () => {
    slackApi();
    const f = await fixture();
    await assign(f);
    const second = await setup(f, "/channel", "POST", { channelId: "CSUPPORT" });
    expect(second.status).toBe(409);
    await f.env.AGENT_AUDIT.prepare("UPDATE slack_employee_connections SET org_id = 'team:ws_other'").run();
    expect(await routeSlackChannelEmployee(shared({ text: "<@USHARED> hi" }), f.env)).toBe(false);
  });

  it("refuses a channel that another company can read", async () => {
    const { settings } = slackApi();
    settings.external = true;
    const f = await fixture();
    expect((await setup(f, "/channel", "POST", { channelId: "CSUPPORT" })).status).toBe(409);
  });
});

describe("two employees in one Slack workspace", () => {
  it("sends a follow-up only to the employee that was addressed last", async () => {
    const { settings, settled, answers } = slackApi();
    const f = await fixture();
    const mia = await connectOwnApp(f);
    const other = await createCustomAgent(f.env, ORG, "leo", { name: "Leo", instructions: "" });
    settings.appId = "ALEO01";
    const leo = await connectOwnApp({ ...f, employee: other });
    await f.env.AGENT_AUDIT.prepare("UPDATE slack_employee_connections SET bot_user_id = 'ULEO' WHERE id = ?").bind(leo).run();
    const root = "1800000000.000500";
    await deliver(f, mia, event({ text: "<@UOWNBOT> hi", ts: root }));
    await settled(1);
    // Both apps hear every message in the channel.
    const both = async (message: Record<string, unknown>) => {
      await deliver(f, mia, event(message));
      await deliver(f, leo, event(message, { api_app_id: "ALEO01" }));
    };
    await both({ type: "message", text: "<@ULEO> your turn", thread_ts: root });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answers()).toHaveLength(1);
    await deliver(f, leo, event({ text: "<@ULEO> your turn", thread_ts: root }, { api_app_id: "ALEO01" }));
    await settled(2);
    await both({ type: "message", text: "thanks, and tomorrow?", thread_ts: root });
    await settled(3);
    expect([...f.runtimes.keys()]).toEqual([`employee-runtime:${ORG}:${f.employee.id}`, `employee-runtime:${ORG}:${other.id}`]);
    expect(f.prompts.at(-1)!.messages[0]!.content).toContain("You are Leo");
  });
});

describe("Slack text", () => {
  it("shows the real address when the words of a link are another address", () => {
    expect(slackText("[https://bank.example/login](https://evil.example/x) [bank.example](https://evil.example/x)")).toBe("<https://evil.example/x> <https://evil.example/x>");
  });

  it("cannot notify a channel, and keeps links and people readable", () => {
    expect(slackText("## Result\n**Done** for <@UASHA>. <!channel> see [the order](https://shop.example/1?a=1&b=2)\n- one\n```js\n**raw**\n```"))
      .toBe("*Result*\n*Done* for <@UASHA>. &lt;!channel&gt; see <https://shop.example/1?a=1&amp;b=2|the order>\n• one\n```\n**raw**\n```");
  });

  it("splits a long answer at a line, and says when it stops", () => {
    const line = `${"word ".repeat(100).trim()}\n`;
    const chunks = slackChunks(line.repeat(10));
    expect(chunks).toHaveLength(2);
    expect(chunks.every((chunk) => chunk.length <= 3500 && chunk.endsWith("word"))).toBe(true);
    expect(slackChunks("x".repeat(40_000)).at(-1)).toContain("longer than I can post here");
  });

  it("makes a safe Slack name", () => {
    expect(slackEmployeeIdentity({ name: "Mia <!here>", emoji: "🦄" })).toEqual({ username: "Mia !here", icon_emoji: ":dog:" });
    expect(slackEmployeeIdentity({ name: "Mia" }, "https://acme.example/mia.png")).toEqual({ username: "Mia", icon_url: "https://acme.example/mia.png" });
  });
});

describe("a company's own workspace", () => {
  const OWNER = "owner@acme.example";

  async function company() {
    const { sent } = slackApi();
    const f = await fixture();
    const workspace = await createTeamWorkspace(f.env, OWNER, { name: "Acme" });
    const orgId = `team:${workspace.workspaceId}`;
    const employee = await createCustomAgent(f.env, orgId, "mia", { name: "Mia", instructions: "" });
    const as = (userId: string) => ({ ...auth, orgId, workspace: { workspaceId: workspace.workspaceId, userId } }) as unknown as ResolvedOrgAuth;
    const team = { ...f, employee };
    const connect = async () => {
      const { connection } = await (await setup(team, "/app", "POST", {}, as(OWNER))).json() as SlackEmployeeAppSetup;
      expect((await setup(team, `/${connection.id}/connect`, "POST", { botToken: OWN_TOKEN, signingSecret: SECRET }, as(OWNER))).status).toBe(200);
      return connection.id;
    };
    return { f: team, as, connect, sent };
  }

  it("lets only a manager of the employee set it up, and keeps the shared app out", async () => {
    const { f, as } = await company();
    expect((await setup(f, "/app", "POST", {}, as("stranger@acme.example"))).status).toBe(403);
    const state = await (await setup(f, "", "GET", undefined, as(OWNER))).json() as SlackEmployeeState;
    expect(state.sharedApp.available).toBe(false);
    expect((await setup(f, "/channel", "POST", { channelId: "CSUPPORT" }, as(OWNER))).status).toBe(409);
  });

  it("answers from the company's own AI key only, and says so without one", async () => {
    const { f, connect, sent } = await company();
    await deliver(f, await connect(), event({ text: "<@UOWNBOT> hi" }));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body.text).toBe("An owner or admin needs to connect an AI key first.");
    expect(f.prompts).toEqual([]);
  });

  it("stops when the person who connected it loses access", async () => {
    const { f, connect, sent } = await company();
    const id = await connect();
    await f.env.AGENT_AUDIT.prepare("UPDATE team_workspace_memberships SET status = 'removed'").run();
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await vi.waitFor(async () => expect(await lastProblem(f, id)).toContain("can no longer manage"));
    expect(sent).toEqual([]);
  });

  it("uses a person's connected apps only after that person allows it", async () => {
    const { f, as, connect } = await company();
    const id = await connect();
    const read = async (body: unknown) => (await (await setup(f, `/${id}`, "PATCH", body, as(OWNER))).json() as SlackEmployeeState).connections[0]!.toolActorId;
    expect(await read({ useMyApps: true })).toBe(OWNER);
    expect(await read({ useMyApps: false })).toBeNull();
    expect(await read({ useMyApps: true })).toBe(OWNER);
    const row = () => getSlackConnection(f.env, id);
    expect((await row())?.reply_mode).toBe("mentions");
    await read({ replyMode: "all" });
    expect(await row()).toMatchObject({ reply_mode: "all", tool_actor_id: OWNER });
  });
});

describe("Slack conversations in the dashboard", () => {
  const thread = "1800000000.000500";

  it("shows a public channel's conversation with names and plain words", async () => {
    const { settings, settled } = slackApi();
    settings.history = [{ ts: "1700000000.000001", user: "UBEN", text: "Order 12 is late" }];
    const f = await fixture({ answer: async () => "Ask <@UBEN>. The key is xoxb-1234567890-abcdefghijkl" });
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ text: "<@UOWNBOT> can <@UBEN> see &lt;this&gt; in <#CSALES|sales>?", thread_ts: "1700000000.000001" }));
    await settled(1);
    const { conversations: [listed, ...others], hidden } = await conversations(f);
    expect(others).toEqual([]);
    expect(hidden).toEqual({ count: 0, lastAt: null });
    expect(listed).toMatchObject({ surface: "slack", placeName: "#support", startedBy: "Asha", opening: "can @someone see <this> in #sales?", messageCount: 2 });
    const transcript = await (await dashboard(f, conversationsPath(f, listed!.id))).json() as EmployeeSurfaceTranscript;
    expect(transcript).toMatchObject({ placeName: "#support", truncated: false });
    expect(transcript.messages.map(({ from, name, text }) => [from, name, text])).toEqual([
      ["person", "Asha", "can @someone see <this> in #sales?"],
      ["employee", null, expect.stringMatching(/^Ask @someone\. The key is (?!xoxb-1234567890)/)],
    ]);
    expect(JSON.stringify([listed, transcript])).not.toMatch(/UBEN|UASHA|UOWNBOT|xoxb-1234567890|Order 12/);
  });

  it.each([
    ["a private channel", { is_private: true, name: "layoffs" }],
    ["a channel of unknown kind", { is_private: undefined, name: "layoffs" }],
    ["a group direct message", { is_private: false, is_mpim: true, name: "layoffs" }],
  ])("shows only a number and a time for %s", async (_name, channel) => {
    const { settings, settled } = slackApi();
    settings.channels.CSECRET = channel;
    const f = await fixture();
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ text: "<@UOWNBOT> who leaves?", channel: "CSECRET", ts: thread }));
    await settled(1);
    const response = await dashboard(f, conversationsPath(f));
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ conversations: [], hidden: { count: 1, lastAt: expect.any(Number) } });
    expect(body).not.toMatch(/layoffs|leaves|CSECRET/);
    expect((await dashboard(f, conversationsPath(f, `slack:${id}:CSECRET:${thread}`))).status).toBe(404);
    const stored = await f.env.AGENT_AUDIT.prepare("SELECT channel_name, is_public FROM slack_employee_channels").all();
    expect(stored.results).toEqual([{ channel_name: null, is_public: 0 }]);
  });

  it("never shows a direct message, and does not count it", async () => {
    const { settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    const dm = { type: "message", channel: "DASHA01", text: "my salary" };
    await deliver(f, id, event(dm));
    await settled(1);
    await deliver(f, id, event({ ...dm, thread_ts: thread }));
    await settled(2);
    expect(await conversations(f)).toEqual({ conversations: [], hidden: { count: 0, lastAt: null } });
    // A wrong record must not open it either.
    await noteSlackChannel(f.env, { orgId: ORG, teamId: TEAM, channelId: "DASHA01", isPublic: true, name: "asha" }, Date.now());
    for (const last of ["direct", thread]) expect((await dashboard(f, conversationsPath(f, `slack:${id}:DASHA01:${last}`))).status).toBe(404);
    expect((await overview(f)).employees[0]).toMatchObject({ recentThreads: 0, lastAnswerAt: expect.any(Number) });
  });

  it("hides a conversation when its channel turns private, and an old answer cannot open it again", async () => {
    const { settings, settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    const asked = Date.now() - 1000;
    await deliver(f, id, event({ text: "<@UOWNBOT> hi", ts: thread }));
    await settled(1);
    const conversation = conversationsPath(f, `slack:${id}:CSUPPORT:${thread}`);
    expect((await dashboard(f, conversation)).status).toBe(200);
    settings.channels.CSUPPORT = { is_private: true };
    await deliver(f, id, event({ text: "<@UOWNBOT> another thread" }));
    await settled(2);
    await noteSlackChannel(f.env, { orgId: ORG, teamId: TEAM, channelId: "CSUPPORT", isPublic: true, name: "support" }, asked);
    expect((await dashboard(f, conversation)).status).toBe(404);
    expect(await conversations(f)).toMatchObject({ conversations: [], hidden: { count: 2 } });
  });

  it("asks Slack again when its last answer is old, and shows nothing when Slack does not answer", async () => {
    const { settings, settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ text: "<@UOWNBOT> hi", ts: thread }));
    await settled(1);
    const conversation = conversationsPath(f, `slack:${id}:CSUPPORT:${thread}`);
    const makeOld = () => f.env.AGENT_AUDIT.prepare("UPDATE slack_employee_channels SET is_public = 1, channel_name = 'support', checked_at = 1").run();
    await makeOld();
    settings.channels.CSUPPORT = { is_private: false, name: "help" };
    expect((await conversations(f)).conversations).toMatchObject([{ placeName: "#help" }]);
    // The answer is new again, so a change right after it waits for the next check.
    settings.channels.CSUPPORT = { is_private: true };
    expect((await dashboard(f, conversation)).status).toBe(200);
    await makeOld();
    expect((await dashboard(f, conversation)).status).toBe(404);
    expect(await conversations(f)).toMatchObject({ conversations: [], hidden: { count: 1 } });
    await makeOld();
    vi.stubGlobal("fetch", async () => { throw new Error("Slack is down"); });
    expect((await dashboard(f, conversation)).status).toBe(404);
    expect(await conversations(f)).toMatchObject({ conversations: [], hidden: { count: 1 } });
  });

  it("keeps the conversations of one employee, one company and one connection apart", async () => {
    const { settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ text: "<@UOWNBOT> hi", ts: thread }));
    await settled(1);
    const conversation = `slack:${id}:CSUPPORT:${thread}`;
    const other = { ...f, employee: await createCustomAgent(f.env, ORG, "leo", { name: "Leo", instructions: "" }) };
    expect((await dashboard(f, conversationsPath(other, conversation))).status).toBe(404);
    const elsewhere = { ...auth, orgId: "other-company" } as unknown as ResolvedOrgAuth;
    expect((await dashboard(f, conversationsPath(f), elsewhere)).status).toBe(404);
    // Another company's record of the same channel decides nothing here.
    await f.env.AGENT_AUDIT.prepare("UPDATE slack_employee_channels SET org_id = 'other-company'").run();
    expect((await dashboard(f, conversationsPath(f, conversation))).status).toBe(404);
    await setup(f, `/${id}`, "DELETE");
    expect(await conversations(f)).toEqual({ conversations: [], hidden: { count: 0, lastAt: null } });
  });

  it("refuses an API key, a write and an address that is not a conversation", async () => {
    slackApi();
    const f = await fixture();
    await connectOwnApp(f);
    const key = { ...auth, principal: { principal: "key", orgId: ORG, scopes: ["*"] } } as unknown as ResolvedOrgAuth;
    for (const path of ["/surfaces", conversationsPath(f)]) {
      expect((await dashboard(f, path, key)).status).toBe(403);
      expect((await dashboard(f, path, auth, "POST")).status).toBe(405);
    }
    for (const id of ["default", "slack:x", "%"]) expect((await dashboard(f, conversationsPath(f, id))).status).toBe(404);
    expect((await dashboard(f, `/${f.employee.id}/surfaces/slack/conversations/%E0%A4%A`)).status).toBe(404);
    expect((await dashboard(f, `/${f.employee.id}/surfaces/teams/conversations`)).status).toBe(404);
  });

  it("says that the list is not available when the employee does not answer", async () => {
    slackApi();
    const f = await fixture();
    await connectOwnApp(f);
    Object.assign(f.env.EmployeeRuntime!, { get: () => ({ fetch: async () => { throw new Error("object reset"); } }) });
    expect((await dashboard(f, conversationsPath(f))).status).toBe(503);
    expect((await overview(f)).employees).toHaveLength(1);
  });

  it("turns Slack's markup into plain words", () => {
    expect(slackPlainText("<!here> <!subteam^S01|@support> <@U01|Asha> <https://a.example/x|the order> <https://a.example/y> <mailto:a@b.example|a@b.example> &amp;lt;"))
      .toBe("@here @support @Asha the order (https://a.example/x) https://a.example/y mailto:a@b.example &lt;");
  });
});

describe("the overview of where employees work", () => {
  const OWNER = "owner@acme.example";
  const MEMBER = "member@acme.example";

  async function company() {
    const { sent, settings, settled } = slackApi();
    const f = await fixture();
    const workspace = await createTeamWorkspace(f.env, OWNER, { name: "Acme" });
    const orgId = `team:${workspace.workspaceId}`;
    await f.env.AGENT_AUDIT.prepare("INSERT INTO team_workspace_memberships (tenant_id,workspace_id,user_id,role,status,version,joined_at) VALUES ('self-hosted',?,?,'member','active',1,1)")
      .bind(workspace.workspaceId, MEMBER).run();
    const hire = (slug: string, name: string) => createCustomAgent(f.env, orgId, slug, { name, instructions: "" });
    const as = (userId: string) => ({ ...auth, orgId, workspace: { workspaceId: workspace.workspaceId, userId } }) as unknown as ResolvedOrgAuth;
    const allow = (employeeId: string, level: string) => f.env.AGENT_AUDIT.prepare("INSERT INTO employee_access (tenant_id,workspace_id,employee_id,principal_kind,principal_id,principal_name,level) VALUES ('self-hosted',?,?,'user',?,?,?)")
      .bind(workspace.workspaceId, employeeId, MEMBER, MEMBER, level).run();
    const team = { ...f, employee: await hire("mia", "Mia") };
    const { connection } = await (await setup(team, "/app", "POST", {}, as(OWNER))).json() as SlackEmployeeAppSetup;
    await setup(team, `/${connection.id}/connect`, "POST", { botToken: OWN_TOKEN, signingSecret: SECRET }, as(OWNER));
    return { f: team, as, hire, allow, sent, settings, settled, id: connection.id };
  }

  it("tells a member where an employee works, and only a manager what is wrong", async () => {
    const { f, as, allow, settings, id } = await company();
    settings.external = true;
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await vi.waitFor(async () => expect(await lastProblem(f, id)).toContain("shared with another company"));
    const place = { surface: "slack", kind: "app", workspaceName: "Acme", channelName: null };
    expect(await overview(f, as(OWNER))).toEqual({ days: 7, incomplete: false, employees: [
      { employeeId: f.employee.id, access: "manage", places: [{ ...place, problem: expect.stringContaining("another company") }], lastAnswerAt: null, recentThreads: 1 },
    ] });
    expect((await overview(f, as(MEMBER))).employees).toEqual([expect.objectContaining({ access: "chat", places: [{ ...place, problem: null }] })]);
    expect((await overview(f, as("stranger@acme.example"))).employees).toEqual([]);
    await allow(f.employee.id, "none");
    expect((await overview(f, as(MEMBER))).employees).toEqual([]);
  });

  it.each([["none", 404], ["view", 403], ["chat", 403], ["manage", 200]] as const)("opens the conversations for %s access with status %i", async (level, status) => {
    const { f, as, allow } = await company();
    await allow(f.employee.id, level);
    expect((await dashboard(f, conversationsPath(f), as(MEMBER))).status).toBe(status);
    expect((await dashboard(f, conversationsPath(f), as("stranger@acme.example"))).status).toBe(404);
  });

  it("keeps the other employees when one of them cannot be checked", async () => {
    const { f, as, hire } = await company();
    const broken = await hire("leo", "Leo");
    const { AGENT_AUDIT: database } = f.env;
    const flaky = { ...f, env: { ...f.env, AGENT_AUDIT: {
      ...database,
      prepare: (sql: string) => {
        const statement = database.prepare(sql);
        return { ...statement, bind: (...values: unknown[]) => {
          if (sql.includes("FROM employee_access") && values.some((value) => String(value).includes(broken.id))) throw new Error("D1 is busy");
          return statement.bind(...values);
        } };
      },
    } } } as unknown as Fixture;
    const answer = await overview(flaky, as(MEMBER));
    expect(answer.incomplete).toBe(true);
    expect(answer.employees.map(({ employeeId }) => employeeId)).toEqual([f.employee.id]);
    expect((await overview(f, as(MEMBER))).employees).toHaveLength(2);
  });

  it("checks the access of every employee in the same number of database calls", async () => {
    const { f, as, hire, allow } = await company();
    const trips = countD1Trips(f.env);
    await overview(f, as(MEMBER));
    const one = trips();
    const hired = [];
    for (let index = 0; index < 20; index++) hired.push(await hire(`e${index}`, `Employee ${index}`));
    await allow(hired[0]!.id, "none");
    const before = trips();
    expect((await overview(f, as(MEMBER))).employees).toHaveLength(20);
    expect(trips() - before).toBe(one);
  });

  it("reads a team's overview beside the membership check, and returns nothing to other people", async () => {
    const { f, as } = await company();
    const read = (userId: string) => handleCustomAgents(new Request("http://localhost/api/custom-agents/surfaces", {
      headers: { "CF-Access-Authenticated-User-Email": userId, "X-Shiba-Workspace": as(userId).workspace!.workspaceId },
    }), f.env) as Promise<Response>;
    const trips = countD1Trips(f.env);
    const answer = await read(MEMBER);
    // The membership, the two lists together, the access to every employee, and the channels.
    expect(trips()).toBe(4);
    expect(await answer.json()).toEqual(await overview(f, as(MEMBER)));
    expect((await read("stranger@acme.example")).status).toBe(404);
    await f.env.AGENT_AUDIT.prepare("UPDATE team_workspace_memberships SET status = 'removed' WHERE user_id = ?").bind(MEMBER).run();
    expect((await read(MEMBER)).status).toBe(404);
  });

  it("does not wait long for one slow check", async () => {
    const { f, as } = await company();
    vi.useFakeTimers();
    const { AGENT_AUDIT: database } = f.env;
    const slow = { ...f, env: { ...f.env, AGENT_AUDIT: {
      ...database,
      prepare: (sql: string) => sql.includes("FROM employee_access") ? { bind: () => ({ all: () => new Promise(() => undefined) }) } : database.prepare(sql),
    } } } as unknown as Fixture;
    const answer = overview(slow, as(MEMBER));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await answer).toMatchObject({ incomplete: true, employees: [] });
  });

  it("names a shared app's channel only while it is public", async () => {
    const { settings } = slackApi();
    const f = await fixture();
    expect((await setup(f, "/channel", "POST", { channelId: "CSUPPORT" })).status).toBe(201);
    const place = async () => (await overview(f)).employees[0]!.places[0];
    expect(await place()).toMatchObject({ kind: "channel", workspaceName: "Acme", channelName: "#support" });
    settings.channels.CSUPPORT = { is_private: true };
    await routeSlackChannelEmployee(event({ text: "<@USHARED> hi" }, { api_app_id: "ASHARED", authorizations: [{ is_bot: true, user_id: "USHARED" }] }) as unknown as SlackEventCallbackBody, f.env);
    await vi.waitFor(async () => expect((await place())!.channelName).toBeNull());
  });

  it("does not name or count a channel that became private while access was checked", async () => {
    slackApi();
    const f = await fixture();
    expect((await setup(f, "/channel", "POST", { channelId: "CSUPPORT" })).status).toBe(201);
    expect((await overview(f)).employees[0]!.places[0]!.channelName).toBe("#support");
    const batch = f.env.AGENT_AUDIT.batch.bind(f.env.AGENT_AUDIT);
    vi.spyOn(f.env.AGENT_AUDIT, "batch").mockImplementationOnce(async (statements) => {
      const first = await batch(statements);
      await f.env.AGENT_AUDIT.prepare("UPDATE slack_employee_channels SET is_public = 0").run();
      return first as never;
    });
    expect((await overview(f)).employees[0]!.places[0]!.channelName).toBeNull();
  });

  it("asks Slack again about an old channel name, once for all readers, and shows none without an answer", async () => {
    const { settings } = slackApi();
    const f = await fixture();
    expect((await setup(f, "/channel", "POST", { channelId: "CSUPPORT" })).status).toBe(201);
    const names = async (readers = 1) => (await Promise.all(Array.from({ length: readers }, () => overview(f))))
      .map(({ employees }) => employees[0]!.places[0]!.channelName);
    const makeOld = () => f.env.AGENT_AUDIT.prepare("UPDATE slack_employee_channels SET checked_at = 1").run();
    settings.channelLookups = 0;
    expect(await names()).toEqual(["#support"]);
    expect(settings.channelLookups).toBe(0);
    await makeOld();
    settings.channels.CSUPPORT = { name: "help" };
    expect(await names(3)).toEqual(["#help", "#help", "#help"]);
    expect(settings.channelLookups).toBe(1);
    await makeOld();
    settings.failChannels = true;
    expect([await names(), await names()]).toEqual([[null], [null]]);
    expect(settings.channelLookups).toBe(2);
    // Slack answers again at the next check.
    await makeOld();
    settings.failChannels = false;
    expect(await names()).toEqual(["#help"]);
    await makeOld();
    settings.channels.CSUPPORT = { is_private: true, name: "layoffs" };
    expect([await names(), await names()]).toEqual([[null], [null]]);
    expect(settings.channelLookups).toBe(4);
  });

  it("counts threads of private channels only for a manager", async () => {
    const { f, as, settings, settled, id } = await company();
    settings.channels.CSECRET = { is_private: true };
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await deliver(f, id, event({ text: "<@UOWNBOT> hi", channel: "CSECRET" }));
    await settled(2);
    const recent = async (userId: string) => (await overview(f, as(userId))).employees[0]!.recentThreads;
    expect([await recent(OWNER), await recent(MEMBER)]).toEqual([2, 1]);
  });

  it("does not count a thread of a channel that Slack calls private at this read", async () => {
    const { f, as, settings } = await company();
    f.env.CHAT_EMPLOYEE_ORG_ID = as(OWNER).orgId;
    expect((await setup(f, "/channel", "POST", { channelId: "CSUPPORT" }, as(OWNER))).status).toBe(201);
    const { id: channel } = (await f.env.AGENT_AUDIT.prepare("SELECT id FROM slack_employee_connections WHERE kind = 'channel'").first<{ id: string }>())!;
    await f.env.AGENT_AUDIT.prepare("INSERT INTO slack_employee_threads (connection_id, org_id, team_id, channel_id, thread_ts, updated_at) VALUES (?, ?, ?, 'CSUPPORT', '1.1', ?)")
      .bind(channel, as(OWNER).orgId, TEAM, Date.now()).run();
    const recent = async () => (await overview(f, as(MEMBER))).employees[0]!.recentThreads;
    expect(await recent()).toBe(1);
    await f.env.AGENT_AUDIT.prepare("UPDATE slack_employee_channels SET checked_at = 1").run();
    settings.channels.CSUPPORT = { is_private: true };
    expect(await recent()).toBe(0);
  });

  it("remembers the last answer when a later message gets none", async () => {
    const { settings, settled } = slackApi();
    const f = await fixture();
    const id = await connectOwnApp(f);
    await deliver(f, id, event({ text: "<@UOWNBOT> hi" }));
    await settled(1);
    await vi.waitFor(async () => expect((await overview(f)).employees[0]!.lastAnswerAt).toEqual(expect.any(Number)));
    const { lastAnswerAt } = (await overview(f)).employees[0]!;
    settings.guests.add("UASHA");
    await deliver(f, id, event({ text: "<@UOWNBOT> hi again" }));
    await vi.waitFor(async () => expect(await lastProblem(f, id)).toContain("guest"));
    expect((await overview(f)).employees[0]).toMatchObject({ lastAnswerAt, recentThreads: 2 });
  });
});
