import type { AgentJob } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleAgentJobs } from "../src/jobs/jobs-routes.js";
import { setOrgModelKey } from "../src/org-model-keys-store.js";
import { saveWorkspaceAiSettings } from "../src/workspace-ai-settings-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const TEAM = "ws_abcdefabcdefabcdefabcdef";
const state = vi.hoisted(() => ({ userId: "alice@agency.test", orgId: "self-hosted" }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...(await original<typeof import("../src/request-auth.js")>()),
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
}));
vi.mock("../src/org-request-auth.js", () => ({
  resolveOrgForApiRequest: async () => ({ orgId: state.orgId, principal: null }),
}));

const transcript = `Maya: Thanks for joining. We agreed to launch the new site on March 3.
Lee: I will send the final logo files by Friday.
Maya: And we'll draft the launch email this week.
Lee: Who approves the ad budget? I'm not sure yet.`;

const answer = {
  recap: "The new site launches on March 3.",
  decisions: [{ text: "Launch the site on March 3", quote: "We agreed to launch the new site on March 3." }],
  promises: [
    { text: "Send the final logo files", owner: "Lee", due: "Friday", quote: "I will send the final logo files by Friday." },
    { text: "Draft the launch email", owner: "Maya", due: null, quote: "We will write the email by Monday morning." },
  ],
  openQuestions: ["Who approves the ad budget?"],
  email: { subject: "Next steps for the launch", body: "Hi Lee,\n\nThanks for the call." },
};

/** The parts of an Anthropic answer that the SDK checks. */
const message = { type: "message", id: "msg_1", role: "assistant", model: "claude", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };

function setup() {
  const { database, sqlite } = customAgentD1();
  const run = vi.fn(async (_model: string, _input: unknown): Promise<unknown> => ({ response: JSON.stringify(answer) }));
  const env = {
    AGENT_AUDIT: database,
    AI: { run },
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
  } as unknown as Env;
  return { env, sqlite, run };
}

const call = async (env: Env, path: string, method = "GET", body?: unknown, origin = "https://shiba.test") => {
  const response = await handleAgentJobs(
    new Request(`https://shiba.test${path}`, {
      method,
      headers: { Origin: origin, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env,
  );
  const wire = (await response!.json()) as { job?: AgentJob; jobs?: AgentJob[]; error?: string; code?: string };
  return { status: response!.status, ...wire };
};
const start = (env: Env, input: unknown = { title: "Launch call", transcript }) =>
  call(env, "/api/jobs/call-followup", "POST", input);

describe("call follow-up job", () => {
  beforeEach(() => {
    state.userId = "alice@agency.test";
    state.orgId = "self-hosted";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns a draft and shows a quote only when the transcript holds it", async () => {
    const { env, sqlite } = setup();
    const { status, job } = await start(env);
    expect(status).toBe(201);
    expect(job).toMatchObject({ kind: "call_followup", title: "Launch call", status: "ready", error: null });
    expect(job?.result).toMatchObject({
      decisions: [{ quote: "We agreed to launch the new site on March 3." }],
      promises: [
        { owner: "Lee", due: "Friday", quote: "Lee: I will send the final logo files by Friday." },
        { owner: "Maya", due: null, quote: null },
      ],
      email: answer.email,
    });
    // The pasted call itself is not kept.
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM agent_jobs").all())).not.toContain("not sure yet");
  });

  it("keeps a job private to its creator and its workspace", async () => {
    const { env } = setup();
    const id = (await start(env)).job!.id;
    state.userId = "bob@agency.test";
    expect((await call(env, `/api/jobs/${id}`)).status).toBe(404);
    expect((await call(env, `/api/jobs/${id}`, "DELETE")).status).toBe(404);
    expect((await call(env, "/api/jobs")).jobs).toEqual([]);
    state.userId = "alice@agency.test";
    state.orgId = `team:${TEAM}`;
    expect((await call(env, `/api/jobs/${id}`)).status).toBe(404);
    state.orgId = "self-hosted";
    expect((await call(env, `/api/jobs/${id}`)).job?.id).toBe(id);
  });

  it("stops at the daily limit, and deleting a job does not lift it", async () => {
    const { env, sqlite, run } = setup();
    const id = (await start(env)).job!.id;
    expect((await call(env, `/api/jobs/${id}`, "DELETE")).status).toBe(200);
    expect(sqlite.prepare("SELECT * FROM agent_jobs").all()).toEqual([]);
    const use = sqlite.prepare("INSERT INTO agent_job_calls (id,org_id,used_at) VALUES (?,'self-hosted',?)");
    for (let index = 0; index < 99; index++) use.run(`use_${index}`, Date.now());
    run.mockClear();
    expect((await start(env)).status).toBe(429);
    expect(run).not.toHaveBeenCalled();
    // A day later the same workspace can work again.
    sqlite.prepare("UPDATE agent_job_calls SET used_at=1").run();
    expect((await start(env)).status).toBe(201);
  });

  it("saves a failed job with plain words when the answer cannot be read", async () => {
    const { env, run } = setup();
    run.mockResolvedValueOnce({ response: "Sorry, no JSON here." });
    const failed = await start(env);
    expect(failed.status).toBe(502);
    expect(failed.job).toMatchObject({ status: "failed", error: failed.error, result: null });
  });

  it("reads a job that stopped mid-call as failed", async () => {
    const { env, sqlite } = setup();
    const id = (await start(env)).job!.id;
    sqlite.prepare("UPDATE agent_jobs SET status='running', result_json=NULL, created_at=1").run();
    expect((await call(env, `/api/jobs/${id}`)).job?.status).toBe("failed");
  });

  it("refuses cross-site, empty and oversized requests before a model call", async () => {
    const { env, run } = setup();
    expect((await call(env, "/api/jobs/call-followup", "POST", { title: "x", transcript }, "https://evil.test")).status).toBe(403);
    expect((await start(env, { title: "x", transcript: "WEBVTT\n\n1\n" })).status).toBe(400);
    expect((await start(env, { title: "x", transcript: "a".repeat(129 * 1024) })).status).toBe(413);
    expect((await call(env, "/api/jobs")).jobs).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it("uses the provider and model that the workspace chose", async () => {
    const { env } = setup();
    state.orgId = `team:${TEAM}`;
    await setOrgModelKey(env, state.orgId, "anthropic", "sk-ant-team-key");
    await setOrgModelKey(env, state.orgId, "openrouter", "sk-or-team-key");
    await saveWorkspaceAiSettings(env, state.orgId, { provider: "openrouter", model: "vendor/reply-1", backgroundModel: "vendor/small-1", dailyReplyLimit: 300 }, "owner@agency.test");
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ id: "c1", object: "chat.completion", created: 1, model: "vendor/reply-1", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer) } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect((await start(env)).job?.status).toBe("ready");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(JSON.parse(init.body as string).model).toBe("vendor/reply-1");
  });

  it("uses only the team's own key in a team workspace", async () => {
    const { env, run } = setup();
    state.orgId = `team:${TEAM}`;
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ ...message, stop_reason: "end_turn", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: JSON.stringify(answer) }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const missing = await start(env);
    expect(missing.status).toBe(409);
    expect(missing.error).toContain("no AI key yet");
    // The page leads an owner or admin to the AI settings with this code.
    expect(missing.code).toBe("no_key");
    expect(fetchMock).not.toHaveBeenCalled();

    await setOrgModelKey(env, state.orgId, "anthropic", "sk-ant-team-key");
    expect((await start(env)).job?.status).toBe("ready");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("sk-ant-team-key");
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    [401, {}, 409, "refused", "bad_key"],
    [402, {}, 409, "out of credit", "no_credit"],
    [429, {}, 503, "busy"],
    [200, { ...message, stop_reason: "max_tokens", content: [{ type: "text", text: "{" }] }, 422, "cut off"],
    [200, { ...message, stop_reason: "refusal", content: [] }, 422, "declined"],
  ])("explains provider status %i", async (providerStatus, body, status, words, code?: string) => {
    const { env } = setup();
    state.orgId = `team:${TEAM}`;
    await setOrgModelKey(env, state.orgId, "anthropic", "sk-ant-team-key");
    vi.stubGlobal("fetch", async () => Response.json(body, { status: providerStatus }));
    const failed = await start(env);
    expect(failed.status).toBe(status);
    expect(failed.error).toContain(words);
    // Only a fault that the AI settings end has a code.
    expect(failed.code).toBe(code);
    expect(JSON.stringify(failed)).not.toContain("sk-ant-team-key");
  });
});

describe("SEO brief request", () => {
  beforeEach(() => {
    state.userId = "alice@agency.test";
    state.orgId = "self-hosted";
  });
  afterEach(() => vi.unstubAllGlobals());

  const brief = { question: "How?", title: "Clean a coat", description: "Brush it.", outline: [{ heading: "Brush", points: ["Use a soft brush."] }] };
  const ask = (env: Env, url: string, phrase = "clean a coat") => call(env, "/api/jobs/seo-brief", "POST", { url, phrase });

  it("reads the page and its search results, and saves the brief", async () => {
    const { env, run } = setup();
    env.WEB_SEARCH_API_KEY = "key";
    run.mockResolvedValue({ response: JSON.stringify(brief) });
    const fetchMock = vi.fn(async (url: string) =>
      url === "https://api.tavily.com/search"
        ? Response.json({ results: [{ title: "Wool guide", url: "https://wool.test/", content: "Air it." }] })
        : new Response("<title>Coats</title><h1>Coats</h1>", { headers: { "Content-Type": "text/html" } }));
    vi.stubGlobal("fetch", fetchMock);
    const { status, job } = await ask(env, "shop.test/coat");
    expect(status).toBe(201);
    expect(job).toMatchObject({ kind: "seo_brief", title: "Brief: clean a coat", result: { page: { url: "https://shop.test/coat", title: "Coats" }, results: [{ url: "https://wool.test/" }] } });
  });

  it("refuses a private address, and a new page without web search, before it uses a job", async () => {
    const { env, run } = setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await ask(env, "https://169.254.169.254/latest")).status).toBe(400);
    expect((await ask(env, "", " ")).status).toBe(400);
    expect(await ask(env, "")).toMatchObject({ status: 409, error: "Web search is not set up on this deployment, so Shiba needs the address of a page." });
    expect((await call(env, "/api/jobs")).jobs).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("meeting prep request", () => {
  beforeEach(() => {
    state.userId = "alice@agency.test";
    state.orgId = "self-hosted";
  });
  const prep = (env: Env, change: object = {}) =>
    call(env, "/api/jobs/meeting-prep", "POST", { invite: "Launch review\nLee", notes: "", callJobId: "", company: "", website: "", ...change });

  it("uses an earlier call of the same person, and refuses one of another person or workspace", async () => {
    const { env, run } = setup();
    const callJobId = (await start(env)).job!.id;
    run.mockResolvedValue({
      response: JSON.stringify({
        purpose: "You review the launch.",
        open: [{ text: "Send the logo files", quote: "Send the final logo files" }],
      }),
    });
    const { status, job } = await prep(env, { callJobId });
    expect(status).toBe(201);
    expect(job).toMatchObject({
      kind: "meeting_prep",
      title: "Prep: Launch review",
      result: {
        open: [
          { proof: { from: "call", quote: "Lee: I will send the final logo files by Friday." } },
        ],
      },
    });
    run.mockClear();
    state.orgId = `team:${TEAM}`;
    expect((await prep(env, { callJobId })).status).toBe(404);
    state.orgId = "self-hosted";
    state.userId = "bob@agency.test";
    expect(await prep(env, { callJobId })).toMatchObject({
      status: 404,
      error: "This earlier call is gone. Choose another one.",
    });
    expect((await prep(env, { website: "https://10.0.0.1/" })).status).toBe(400);
    expect((await prep(env, { invite: " " })).status).toBe(400);
    expect(run).not.toHaveBeenCalled();
    expect((await call(env, "/api/jobs")).jobs).toEqual([]);
  });
});
