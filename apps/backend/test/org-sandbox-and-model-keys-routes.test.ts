import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiKey } from "../src/agent-tokens.js";
import type { Env } from "../src/env.js";
import { handleOrgModelKeys } from "../src/org-model-keys-routes.js";
import { getDecryptedOrgModelKey, setOrgModelKey } from "../src/org-model-keys-store.js";
import { handleOrgSandboxSettings } from "../src/org-sandbox-routes.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

describe("org sandbox and model keys routes security", () => {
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

  it("lets an owner save a key and settings, and shows a member the status only", async () => {
    const { a, call, sqlite } = await setup();
    const owner = { as: OWNER_A, workspace: a };
    const member = { as: MEMBER_A, workspace: a };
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
    });
    expect((await call("GET", "", member)).text).not.toContain("4321");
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
    const pasted = await call("PUT", "/openai", { ...owner, body: { apiKey: "sk-one\nsk-two" } });
    expect(pasted.status).toBe(400);
    expect(pasted.text).not.toContain("sk-one");
    env.MODEL_CREDENTIAL_KEY = "";
    const unsaved = await call("PUT", "/openai", { ...owner, body: { apiKey: KEY } });
    expect(unsaved.status).toBe(503);
    expect(unsaved.text).not.toContain("4321");
  });

  it("checks a stored OpenRouter key and the models that the account may use", async () => {
    const { a, call, env } = await setup();
    await setOrgModelKey(env, `team:${a}`, "openrouter", KEY);
    const sent = provider((url) =>
      url.endsWith("/key") ? Response.json({ data: { label: PROVIDER_TEXT } }) : Response.json({ data: [{ id: "anthropic/claude-sonnet-5.6" }] }),
    );
    const test = (backgroundModel: string) =>
      call("POST", "/test", {
        as: OWNER_A,
        workspace: a,
        body: { provider: "openrouter", model: "anthropic/claude-sonnet-5.6:nitro", backgroundModel },
      });
    expect((await test("anthropic/claude-sonnet-5.6")).body).toEqual({ ok: true, message: "OpenRouter accepted the key and the models." });
    expect((await test("acme/none")).body).toEqual({
      ok: false,
      message: "The key works, but OpenRouter does not offer acme/none for it. Choose another model.",
    });
    expect(sent[0]?.url).toBe("https://openrouter.ai/api/v1/key");
    expect(sent[1]?.url).toBe("https://openrouter.ai/api/v1/models/user?limit=1000");
    for (const { init } of sent) {
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${KEY}`);
      expect(init?.redirect).toBe("manual");
    }
  });

  it("asks the provider for each chosen model", async () => {
    const { a, call } = await setup();
    const sent = provider((url) => new Response(PROVIDER_TEXT, { status: url.endsWith("/gone") ? 404 : 200 }));
    const answer = await call("POST", "/test", {
      as: OWNER_A,
      workspace: a,
      body: { provider: "anthropic", apiKey: KEY, model: "claude-sonnet-5-6", backgroundModel: "gone" },
    });
    expect(answer.body).toEqual({ ok: false, message: "The key works, but Anthropic does not offer gone for it. Choose another model." });
    expect(sent.map((request) => request.url)).toEqual([
      "https://api.anthropic.com/v1/models",
      "https://api.anthropic.com/v1/models/claude-sonnet-5-6",
      "https://api.anthropic.com/v1/models/gone",
    ]);
  });

  it.each([
    ["openai", 401, "OpenAI refused this key."],
    ["google", 400, "Google Gemini refused this key."],
    ["openai", 403, "or the key may not read the model list."],
    ["openrouter", 402, "The OpenRouter account is out of credit."],
    ["xai", 429, "xAI is busy"],
    ["openai", 302, "OpenAI could not check the key."],
    ["openai", 0, "OpenAI did not answer."],
  ])("explains a %s answer of %i in plain words", async (name, status, message) => {
    const { a, call } = await setup();
    const log = vi.spyOn(console, "error");
    provider(() => {
      if (status === 0) throw new Error(`fetch failed for ${KEY}`);
      return new Response(PROVIDER_TEXT, { status, headers: { location: "https://elsewhere.test/" } });
    });
    const answer = await call("POST", "/test", { as: OWNER_A, workspace: a, body: { provider: name, apiKey: KEY } });
    expect(answer.body.ok).toBe(false);
    expect(answer.body.message).toContain(message);
    expect(answer.text).not.toMatch(/4321|org-private|sk-/);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
