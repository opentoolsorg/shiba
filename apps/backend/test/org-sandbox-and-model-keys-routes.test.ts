import { ORG_MODEL_PROVIDERS } from "@shiba/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiKey } from "../src/agent-tokens.js";
import type { Env } from "../src/env.js";
import { handleOrgModelKeys } from "../src/org-model-keys-routes.js";
import { getDecryptedOrgModelKey, setOrgModelKey } from "../src/org-model-keys-store.js";
import { handleOrgSandboxSettings } from "../src/org-sandbox-routes.js";
import { readTeamStart } from "../src/team-start.js";
import {
  acceptTeamWorkspaceInvitation,
  changeTeamWorkspaceMember,
  createTeamWorkspace,
  createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

describe("org sandbox and model keys routes security", () => {
  afterEach(() => vi.unstubAllGlobals());

  const hexKey = "ab".repeat(32);

  class FakeD1 {
    private rows = new Map<string, Record<string, unknown>>();

    prepare(sql: string) {
      return {
        run: async () => ({ success: true, results: [], meta: {} }),
        bind: (...params: unknown[]) => ({
          run: async () => {
            if (sql.includes("INSERT INTO org_secrets")) {
              const [orgId, kind, name, cipher, last4, updatedAt] = params;
              this.rows.set(`secret:${orgId}:${kind}:${name}`, {
                org_id: orgId,
                kind,
                name,
                cipher,
                last4,
                updated_at: updatedAt,
              });
            } else if (sql.includes("INSERT INTO org_sandbox_settings")) {
              const [orgId, providerId, backend, runnerUrl, updatedAt] = params;
              this.rows.set(`sandbox:${orgId}`, {
                org_id: orgId,
                provider_id: providerId,
                computesdk_backend: backend,
                runner_url: runnerUrl,
                updated_at: updatedAt,
              });
            }
            return { success: true, results: [], meta: {} };
          },
          first: async <T>() => {
            if (sql.includes("FROM org_secrets")) {
              const [orgId, kind, name] = params;
              return (this.rows.get(`secret:${orgId}:${kind}:${name}`) as T) ?? null;
            }
            if (sql.includes("FROM org_sandbox_settings")) {
              const [orgId] = params;
              return (this.rows.get(`sandbox:${orgId}`) as T) ?? null;
            }
            return null;
          },
          all: async () => ({ success: true, results: Array.from(this.rows.values()), meta: {} }),
        }),
      };
    }
  }

  it("returns 401 for org model keys when Access is required and identity is missing", async () => {
    const d1 = new FakeD1();
    const env = {
      AGENT_AUDIT: d1 as unknown as D1Database,
      MODEL_CREDENTIAL_KEY: hexKey,
      REQUIRE_ACCESS: "1",
    } as unknown as Env;

    const res = await handleOrgModelKeys(
      new Request("https://app.example.com/api/org/model-keys", { method: "GET" }),
      env,
    );
    expect(res?.status).toBe(401);
  });

  it("returns 401 for org sandbox when Access is required and identity is missing", async () => {
    const d1 = new FakeD1();
    const env = {
      AGENT_AUDIT: d1 as unknown as D1Database,
      MODEL_CREDENTIAL_KEY: hexKey,
      REQUIRE_ACCESS: "1",
    } as unknown as Env;

    const res = await handleOrgSandboxSettings(
      new Request("https://app.example.com/api/org/sandbox", { method: "GET" }),
      env,
    );
    expect(res?.status).toBe(401);
  });

  it("never echoes secret values in model keys responses", async () => {
    const d1 = new FakeD1();
    const env = {
      AGENT_AUDIT: d1 as unknown as D1Database,
      MODEL_CREDENTIAL_KEY: hexKey,
      SHIBA_SINGLE_USER: "1",
    } as unknown as Env;

    const secretKey = "sk-super-secret-key-1234";
    vi.stubGlobal("fetch", async () => Response.json({ data: [] }));

    // PUT key on loopback host
    const putReq = new Request("http://127.0.0.1/api/org/model-keys/anthropic", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey: secretKey }),
    });
    const putRes = await handleOrgModelKeys(putReq, env);
    expect(putRes?.status).toBe(200);
    const putJson = (await putRes?.json()) as Record<string, unknown>;
    const bodyStr = JSON.stringify(putJson);
    expect(bodyStr).not.toContain(secretKey);
    expect(bodyStr).not.toContain("super-secret");
    expect(putJson.key).toMatchObject({
      provider: "anthropic",
      configured: true,
      last4: "1234",
    });

    // GET key list on loopback host
    const getReq = new Request("http://127.0.0.1/api/org/model-keys", {
      method: "GET",
    });
    const getRes = await handleOrgModelKeys(getReq, env);
    expect(getRes?.status).toBe(200);
    const getJson = (await getRes?.json()) as Record<string, unknown>;
    const getStr = JSON.stringify(getJson);
    expect(getStr).not.toContain(secretKey);
    expect(getStr).not.toContain("super-secret");
  });

  it("never echoes secret token in sandbox settings responses", async () => {
    const d1 = new FakeD1();
    const env = {
      AGENT_AUDIT: d1 as unknown as D1Database,
      MODEL_CREDENTIAL_KEY: hexKey,
      SHIBA_SINGLE_USER: "1",
    } as unknown as Env;

    const runnerToken = "token-secret-runner-xyz-9876";

    // PATCH sandbox settings on loopback host
    const patchReq = new Request("http://127.0.0.1/api/org/sandbox", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providerId: "computesdk",
        computesdkBackend: "e2b",
        runnerUrl: "https://runner.example.com",
        runnerToken,
      }),
    });
    const patchRes = await handleOrgSandboxSettings(patchReq, env);
    expect(patchRes?.status).toBe(200);
    const patchJson = (await patchRes?.json()) as Record<string, unknown>;
    const patchStr = JSON.stringify(patchJson);
    expect(patchStr).not.toContain(runnerToken);
    expect(patchStr).not.toContain("xyz");
    expect(patchJson.settings).toMatchObject({
      runnerTokenMeta: {
        configured: true,
        last4: "9876",
      },
    });

    // GET sandbox settings on loopback host
    const getReq = new Request("http://127.0.0.1/api/org/sandbox", {
      method: "GET",
    });
    const getRes = await handleOrgSandboxSettings(getReq, env);
    expect(getRes?.status).toBe(200);
    const getJson = (await getRes?.json()) as Record<string, unknown>;
    const getStr = JSON.stringify(getJson);
    expect(getStr).not.toContain(runnerToken);
  });
});

describe("company AI key of a team workspace", () => {
  const OWNER_A = "owner-a@example.test";
  const OWNER_B = "owner-b@example.test";
  const MEMBER_A = "member-a@example.test";
  const KEY = "sk-company-a-secret-4321";
  /** What a provider can say about a key. None of it may reach a person. */
  const PROVIDER_TEXT = "Incorrect API key provided: sk-comp***4321, org-private";

  afterEach(() => vi.unstubAllGlobals());

  async function setup() {
    const { database, sqlite } = customAgentD1();
    const kv = new Map<string, string>();
    const env = {
      AGENT_AUDIT: database,
      MODEL_CREDENTIAL_KEY: "ab".repeat(32),
      AGENT_TOKENS: {
        get: async (key: string) => kv.get(key) ?? null,
        put: async (key: string, value: string) => void kv.set(key, value),
      },
    } as unknown as Env;
    const a = (await createTeamWorkspace(env, OWNER_A, { name: "A" })).workspaceId;
    const b = (await createTeamWorkspace(env, OWNER_B, { name: "B" })).workspaceId;
    sqlite
      .prepare(
        "INSERT INTO team_workspace_memberships (tenant_id, workspace_id, user_id, role, status, version, joined_at) VALUES ('self-hosted', ?, ?, 'member', 'active', 1, 1)",
      )
      .run(a, MEMBER_A);
    const call = async (
      method: string,
      path: string,
      options: { as?: string; workspace?: string; bearer?: string; body?: unknown } = {},
    ) => {
      const response = await handleOrgModelKeys(
        new Request(`http://127.0.0.1/api/org/model-keys${path}`, {
          method,
          headers: {
            "content-type": "application/json",
            ...(options.as ? { "CF-Access-Authenticated-User-Email": options.as } : {}),
            ...(options.workspace ? { "X-Shiba-Workspace": options.workspace } : {}),
            ...(options.bearer ? { authorization: `Bearer ${options.bearer}` } : {}),
          },
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        }),
        env,
      );
      const text = await response!.text();
      return { status: response!.status, text, body: JSON.parse(text) as Record<string, any> };
    };
    return { env, sqlite, a, b, call };
  }

  /** Answers provider calls by URL and records what was sent. */
  function provider(answer: (url: string) => Response) {
    const sent: { url: string; init: RequestInit | undefined }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), init });
      return answer(String(input));
    });
    return sent;
  }

  it("saves the key and the settings of every provider", async () => {
    const { a, call } = await setup();
    const owner = { as: OWNER_A, workspace: a };
    provider(() => Response.json({ content: [], output: [], candidates: [], choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }));
    for (const name of ORG_MODEL_PROVIDERS) {
      expect((await call("PUT", `/${name}`, { ...owner, body: { apiKey: KEY, model: "m-1" } })).status, name).toBe(200);
      const saved = await call("PUT", "/settings", { ...owner, body: { provider: name, model: "m-1", dailyReplyLimit: 7 } });
      expect(saved.body.settings, name).toMatchObject({ provider: name, model: "m-1", dailyReplyLimit: 7 });
    }
  });

  it("lets an owner save a key and settings, and shows a member the status only", async () => {
    const { a, call, sqlite } = await setup();
    const owner = { as: OWNER_A, workspace: a };
    const member = { as: MEMBER_A, workspace: a };
    provider(() => Response.json({ content: [] }));
    const choice = { provider: "anthropic", dailyReplyLimit: 50 };

    expect(await call("PUT", "/settings", { ...owner, body: choice })).toMatchObject({
      status: 400,
      body: { error: "Add a key for Anthropic first." },
    });
    expect((await call("PUT", "/anthropic", { ...owner, body: { apiKey: KEY } })).status).toBe(200);
    const saved = await call("PUT", "/settings", { ...owner, body: choice });
    expect(saved.body.settings).toMatchObject({
      configured: true,
      provider: "anthropic",
      model: "claude-sonnet-5-6",
      backgroundModel: "claude-haiku-5-5",
      dailyReplyLimit: 50,
      repliesToday: 0,
    });
    expect(saved.body.settings.keys).toContainEqual({ provider: "anthropic", configured: true, last4: "4321" });
    expect(sqlite.prepare("SELECT org_id, updated_by FROM workspace_ai_settings").all()).toEqual([
      { org_id: `team:${a}`, updated_by: OWNER_A },
    ]);

    const seen = await call("GET", "/settings", member);
    expect(seen.body.settings).toEqual({
      configured: true,
      provider: "anthropic",
      model: "claude-sonnet-5-6",
      backgroundModel: "claude-haiku-5-5",
      dailyReplyLimit: 50,
      repliesToday: 0,
      managers: [OWNER_A],
    });
    expect((await call("GET", "", member)).text).not.toContain("4321");
  });

  it("tells a member to ask the person who invited them, and Home names the same one", async () => {
    const { env, a, call } = await setup();
    const boss = "boss@example.test", hired = "hired@example.test";
    const invite = async (from: string, email: string, role: string) =>
      acceptTeamWorkspaceInvitation(env, email, (await createTeamWorkspaceInvitation(env, a, from, { email, role })).token);
    // The person who set the workspace up is its first owner, and not the boss of the people in it.
    await invite(OWNER_A, boss, "owner");
    await invite(boss, hired, "member");
    const asked = async (viewer: string) => {
      const { managers } = (await call("GET", "/settings", { as: viewer, workspace: a })).body.settings;
      expect((await readTeamStart(env, a, viewer)).managers).toEqual(managers);
      return managers;
    };
    expect(await asked(hired)).toEqual([boss]);
    expect(await asked(MEMBER_A)).toEqual([OWNER_A, boss]);
    await changeTeamWorkspaceMember(env, a, OWNER_A, boss, { role: "member", expectedVersion: 1 });
    expect(await asked(hired)).toEqual([OWNER_A]);
  });

  it("refuses every write and test from a member", async () => {
    const { a, call, env } = await setup();
    await setOrgModelKey(env, `team:${a}`, "openai", KEY);
    const sent = provider(() => Response.json({}));
    const member = { as: MEMBER_A, workspace: a };
    const attempts = [
      await call("PUT", "/openai", { ...member, body: { apiKey: "sk-member" } }),
      await call("DELETE", "/openai", member),
      await call("POST", "/test", { ...member, body: { provider: "openai" } }),
      await call("PUT", "/settings", { ...member, body: { provider: "openai" } }),
    ];
    expect(attempts.map((attempt) => attempt.status)).toEqual([403, 403, 403, 403]);
    expect(sent).toEqual([]);
    expect(await getDecryptedOrgModelKey(env, `team:${a}`, "openai")).toBe(KEY);
  });

  it("keeps one company away from another company's key", async () => {
    const { a, b, call, env } = await setup();
    await setOrgModelKey(env, `team:${a}`, "openai", KEY);
    const sent = provider(() => Response.json({}));
    const intruder = { as: OWNER_B, workspace: a };
    for (const [method, path, body] of [
      ["GET", ""],
      ["GET", "/settings"],
      ["PUT", "/openai", { apiKey: "sk-b" }],
      ["PUT", "/settings", { provider: "openai" }],
      ["POST", "/test", { provider: "openai" }],
      ["DELETE", "/openai"],
    ] as const) {
      expect((await call(method, path, { ...intruder, body })).status, `${method} ${path}`).toBe(404);
    }
    // In their own workspace nothing of company A shows, tests or goes away.
    const own = { as: OWNER_B, workspace: b };
    expect((await call("GET", "/settings", own)).body.settings).toMatchObject({ configured: false, provider: null });
    expect((await call("POST", "/test", { ...own, body: { provider: "openai" } })).status).toBe(400);
    expect((await call("DELETE", "/openai", own)).status).toBe(200);
    expect(sent).toEqual([]);
    expect(await getDecryptedOrgModelKey(env, `team:${a}`, "openai")).toBe(KEY);
  });

  it("keeps the scopes and the org of an API key", async () => {
    const { a, call, env } = await setup();
    const mint = async (scopes: string[], orgId?: string) =>
      (await createApiKey(env, { label: "bot", principal: "bot", scopes, ...(orgId ? { orgId } : {}) })).token;
    const reader = await mint(["api:read"], `team:${a}`);
    const body = { apiKey: KEY };
    expect((await call("GET", "/settings", { bearer: reader })).status).toBe(200);
    expect((await call("PUT", "/openai", { bearer: reader, body })).status).toBe(403);
    expect((await call("PUT", "/settings", { bearer: reader, body: {} })).status).toBe(403);
    const operator = await mint(["api:read", "api:write"]);
    expect((await call("PUT", "/openai", { bearer: operator, workspace: a, body })).status).toBe(403);
    expect((await call("GET", "/settings", { bearer: operator })).status).toBe(400);
  });

  it.each([
    [{ provider: "acme" }, "Choose a supported AI provider."],
    [{ provider: "xai" }, "Type the name of the model to use."],
    [{ provider: "google", model: "../../v1/files" }, "A model name can hold"],
    [{ provider: "openai", model: "a".repeat(129) }, "A model name can hold"],
    [{ provider: "openai", backgroundModel: 7 }, "A model name can hold"],
    [{ provider: "openai", dailyReplyLimit: 10_001 }, "from 0 to 10,000"],
    [{ provider: "openai", dailyReplyLimit: 1.5 }, "from 0 to 10,000"],
  ] as [unknown, string][])("refuses settings %j", async (body, message) => {
    const { a, call } = await setup();
    const answer = await call("PUT", "/settings", { as: OWNER_A, workspace: a, body });
    expect(answer.status).toBe(400);
    expect(answer.body.error).toContain(message);
  });

  it("refuses a value that is not a key, and says so without the value", async () => {
    const { a, call, env } = await setup();
    const owner = { as: OWNER_A, workspace: a };
    expect((await call("PUT", "/openai", { ...owner, body: null })).status).toBe(400);
    const pasted = await call("PUT", "/openai", { ...owner, body: { apiKey: "sk-one\nsk-two" } });
    expect(pasted.status).toBe(400);
    expect(pasted.text).not.toContain("sk-one");
    env.MODEL_CREDENTIAL_KEY = "";
    provider(() => Response.json({ output: [] }));
    const unsaved = await call("PUT", "/openai", { ...owner, body: { apiKey: KEY } });
    expect(unsaved.status).toBe(503);
    expect(unsaved.text).not.toContain("4321");
  });

  /** What each provider answers with, in the shape of its own documentation. */
  const ANSWERS = {
    anthropic: { content: [{ type: "text", text: "OK" }], stop_reason: "end_turn" },
    // A thinking model can use up the limit first. The account still works.
    openai: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, error: null, output: [] },
    google: { candidates: [{ content: { role: "model" }, finishReason: "MAX_TOKENS" }] },
    openrouter: { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] },
    xai: { choices: [{ message: { content: "" }, finish_reason: "length" }] },
    deepseek: { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] },
    mistral: { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] },
    opencode: { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] },
  } as const;
  const TEXT = "Reply with the word OK.";
  const MESSAGES = [{ role: "user", content: TEXT }];

  it.each([
    ["anthropic", "https://api.anthropic.com/v1/messages", "x-api-key", KEY, { model: "m-1", max_tokens: 64, messages: MESSAGES }],
    ["openai", "https://api.openai.com/v1/responses", "authorization", `Bearer ${KEY}`, { model: "m-1", input: TEXT, max_output_tokens: 64, store: false }],
    ["google", "https://generativelanguage.googleapis.com/v1beta/models/m-1:generateContent", "x-goog-api-key", KEY,
      { contents: [{ role: "user", parts: [{ text: TEXT }] }], generationConfig: { maxOutputTokens: 64 } }],
    ["openrouter", "https://openrouter.ai/api/v1/chat/completions", "authorization", `Bearer ${KEY}`, { model: "m-1", messages: MESSAGES, max_completion_tokens: 64 }],
    ["xai", "https://api.x.ai/v1/chat/completions", "authorization", `Bearer ${KEY}`, { model: "m-1", messages: MESSAGES, max_completion_tokens: 64 }],
    ["deepseek", "https://api.deepseek.com/chat/completions", "authorization", `Bearer ${KEY}`,
      { model: "m-1", messages: MESSAGES, max_tokens: 64, thinking: { type: "disabled" } }],
    ["mistral", "https://api.mistral.ai/v1/chat/completions", "authorization", `Bearer ${KEY}`, { model: "m-1", messages: MESSAGES, max_tokens: 64 }],
    ["opencode", "https://opencode.ai/inference/openai/v1/chat/completions", "authorization", `Bearer ${KEY}`, { model: "m-1", messages: MESSAGES, max_tokens: 64 }],
  ] as const)("asks the chosen %s model for one very short answer, once", async (name, url, header, value, body) => {
    const { a, call } = await setup();
    const sent = provider(() => Response.json(ANSWERS[name]));
    const answer = await call("POST", "/test", { as: OWNER_A, workspace: a, body: { provider: name, apiKey: KEY, model: "m-1", backgroundModel: "m-1" } });
    expect(answer.body).toEqual({ ok: true, message: expect.stringMatching(/ answered\. The key works\.$/) });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url, init: { method: "POST", redirect: "manual" } });
    const headers = new Headers(sent[0]?.init?.headers);
    expect(headers.get(header)).toBe(value);
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(sent[0]?.init?.body))).toEqual(body);
  });

  it("asks only if the background model exists, and checks a stored key", async () => {
    const { a, call, env } = await setup();
    await setOrgModelKey(env, `team:${a}`, "anthropic", KEY);
    let status = 404;
    const sent = provider((url) => url.endsWith("/messages") ? Response.json(ANSWERS.anthropic) : new Response(PROVIDER_TEXT, { status }));
    const test = () => call("POST", "/test", { as: OWNER_A, workspace: a, body: { provider: "anthropic", model: "claude-sonnet-5-6", backgroundModel: "gone" } });
    expect((await test()).body).toEqual({ ok: false, message: "The key works, but Anthropic does not offer gone for it. Choose another model." });
    expect(sent.map(({ url, init }) => [init?.method ?? "GET", url])).toEqual([
      ["POST", "https://api.anthropic.com/v1/messages"],
      ["GET", "https://api.anthropic.com/v1/models/gone"],
    ]);
    // A key that may not read the list still answers, so this is no reason to refuse it.
    status = 403;
    expect((await test()).body.ok).toBe(true);
  });

  it("reads the OpenRouter models that the account may use", async () => {
    const { a, call } = await setup();
    const sent = provider((url) => Response.json(url.endsWith("/completions") ? ANSWERS.openrouter : { data: [{ id: "acme/small" }] }));
    const test = (backgroundModel: string) =>
      call("POST", "/test", { as: OWNER_A, workspace: a, body: { provider: "openrouter", apiKey: KEY, model: "acme/large", backgroundModel } });
    expect((await test("acme/small:nitro")).body.ok).toBe(true);
    expect((await test("acme/none")).body.message).toBe("The key works, but OpenRouter does not offer acme/none for it. Choose another model.");
    expect(sent[1]?.url).toBe("https://openrouter.ai/api/v1/models/user?limit=1000");
    for (const { init } of sent) expect(init?.redirect).toBe("manual");
  });

  it("asks OpenCode for an answer, because its model list proves no key, and refuses a model of another protocol", async () => {
    const { a, call } = await setup();
    const list = { data: [{ id: "glm-small", api: { "chat-completions": {} } }, { id: "claude-small", api: { messages: {} } }] };
    const sent = provider((url) => Response.json(url.endsWith("/completions") ? ANSWERS.opencode : list));
    const test = (models: Record<string, string>) =>
      call("POST", "/test", { as: OWNER_A, workspace: a, body: { provider: "opencode", apiKey: KEY, ...models } });
    expect((await test({})).body.ok).toBe(true);
    expect(sent.map(({ url, init }) => [url, JSON.parse(String(init?.body)).model])).toEqual([["https://opencode.ai/inference/openai/v1/chat/completions", "glm-5.3"]]);
    expect((await test({ model: "glm-5.3", backgroundModel: "glm-small" })).body.ok).toBe(true);
    expect((await test({ model: "glm-5.3", backgroundModel: "claude-small" })).body.message).toBe("The key works, but OpenCode does not offer claude-small for it. Choose another model.");
  });

  const refusal = (message: string, more: Record<string, unknown> = {}) => ({ error: { message, ...more } });
  it.each([
    // A refusal: nothing is stored.
    ["openai", 401, refusal(PROVIDER_TEXT), "OpenAI refused this key. Check that you copied all of it.", false],
    ["google", 400, refusal("API key not valid. Please pass a valid API key.", { status: "INVALID_ARGUMENT" }), "Google Gemini refused this key.", false],
    ["xai", 400, { code: "invalid argument", error: PROVIDER_TEXT }, "xAI refused this key.", false],
    ["anthropic", 403, refusal("No access", { type: "permission_error" }), "or the key may not use m-1.", false],
    ["anthropic", 400, refusal("Your credit balance is too low to access the Anthropic API.", { type: "invalid_request_error" }), "The Anthropic account has no credit", false],
    ["openai", 429, refusal("No balance", { code: "credit_balance_exhausted" }), "The OpenAI account has no credit", false],
    ["google", 402, refusal("Pay first"), "The Google Gemini account has no credit", false],
    ["xai", 403, { code: "denied", error: "Your newly created team doesn't have any credits yet." }, "The xAI account has no credit", false],
    ["openrouter", 402, refusal("Insufficient credits", { code: 402 }), "The OpenRouter account has no credit", false],
    ["openrouter", 200, refusal("Insufficient credits", { code: 402 }), "The OpenRouter account has no credit", false],
    ["openai", 404, refusal("No such model", { code: "model_not_found" }), "The key works, but OpenAI does not offer m-1 for it.", false],
    ["openrouter", 400, refusal("m-1 is not a valid model ID"), "OpenRouter does not offer m-1 for it.", false],
    ["openai", 403, refusal("Country, region, or territory not supported"), "OpenAI gave no answer with m-1.", false],
    // The provider said nothing about the key.
    ["anthropic", 429, refusal("Slow down", { type: "rate_limit_error" }), "Anthropic is busy, or the account reached its limit.", true],
    ["anthropic", 529, refusal("Overloaded", { type: "overloaded_error" }), "Anthropic is busy", true],
    ["openrouter", 200, { choices: [{ finish_reason: "error", error: { code: 502, message: PROVIDER_TEXT } }] }, "OpenRouter is busy", true],
    ["openai", 500, refusal(PROVIDER_TEXT.replace("API key", "thing")), "OpenAI could not check the key.", true],
    ["openai", 302, refusal(PROVIDER_TEXT), "OpenAI could not check the key.", true],
    ["openai", 0, {}, "OpenAI did not answer.", true],
  ] as [string, number, unknown, string, boolean][])("explains a %s answer of %i in plain words: %j", async (name, status, body, message, open) => {
    const { a, call, env } = await setup();
    const log = vi.spyOn(console, "error");
    await setOrgModelKey(env, `team:${a}`, name as "openai", "sk-old-key");
    provider(() => {
      if (status === 0) throw new Error(`fetch failed for ${KEY}`);
      return Response.json(body, { status, headers: { location: "https://elsewhere.test/" } });
    });
    const owner = { as: OWNER_A, workspace: a };
    const tested = await call("POST", "/test", { ...owner, body: { provider: name, apiKey: KEY, model: "m-1" } });
    expect(tested.body).toEqual({ ok: false, message: expect.stringContaining(message), ...(open ? { open: true } : {}) });
    const saved = await call("PUT", `/${name}`, { ...owner, body: { apiKey: KEY, model: "m-1" } });
    if (open) {
      expect(saved).toMatchObject({ status: 200, body: { ok: true, check: tested.body } });
    } else {
      expect(saved).toMatchObject({ status: 400, body: { ok: false, error: `${tested.body.message} This key is not saved.` } });
    }
    // A refused key never takes the place of the old one.
    expect(await getDecryptedOrgModelKey(env, `team:${a}`, name as "openai")).toBe(open ? KEY : "sk-old-key");
    expect(tested.text).not.toMatch(/4321|org-private|sk-/);
    expect(saved.body.error ?? "").not.toMatch(/4321|org-private|sk-/);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("accepts an answer that OpenRouter reports as cut off", async () => {
    const { a, call } = await setup();
    provider(() => Response.json(refusal("Cut", { code: 400, metadata: { error_type: "max_tokens_exceeded" } }), { status: 400 }));
    expect((await call("POST", "/test", { as: OWNER_A, workspace: a, body: { provider: "openrouter", apiKey: KEY, model: "m-1" } })).body.ok).toBe(true);
  });

  it("tests a new key on the saved model, or on the default, when the request names none", async () => {
    const { a, call } = await setup();
    const owner = { as: OWNER_A, workspace: a };
    const sent = provider(() => Response.json(ANSWERS.anthropic));
    const asked = () => sent.flatMap(({ init }) => (init?.body ? [(JSON.parse(String(init.body)) as { model: string }).model] : []));
    expect((await call("PUT", "/anthropic", { ...owner, body: { apiKey: KEY } })).status).toBe(200);
    await call("PUT", "/settings", { ...owner, body: { provider: "anthropic", model: "claude-opus-5-6" } });
    await call("PUT", "/anthropic", { ...owner, body: { apiKey: KEY } });
    expect(asked()).toEqual(["claude-sonnet-5-6", "claude-opus-5-6"]);
    expect((await call("PUT", "/anthropic", { ...owner, body: { apiKey: KEY, model: "../files" } })).body.error).toBe("Check the model names.");
  });

  it("checks only the key when there is no model to ask", async () => {
    const { a, call } = await setup();
    const sent = provider(() => Response.json({ data: [] }));
    expect((await call("POST", "/test", { as: OWNER_A, workspace: a, body: { provider: "xai", apiKey: KEY } })).body).toEqual({ ok: true, message: "xAI accepted the key." });
    expect(sent.map(({ url, init }) => [init?.method ?? "GET", url])).toEqual([["GET", "https://api.x.ai/v1/models"]]);
  });
});
