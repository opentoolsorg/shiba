import type { DelegatedRun } from "@shiba/shared";
import { describe, expect, it, vi } from "vitest";
import { classifyRoute } from "../src/collaboration-router-rank.js";
import { type EgressEnv, forwardOpenAI } from "../src/egress.js";
import { dispatchOutboundRequest } from "../src/sandbox/outbound-dispatch.js";
import { defaultOutboundConfig } from "../src/sandbox/outbound-config.js";
import type { Env } from "../src/env.js";
import {
  CLIENT_MODEL_KEYS_ONLY_MESSAGE,
  clientModelKeysOnly,
  resolveModelFunding,
} from "../src/model-funding.js";
import { setOrgModelKey } from "../src/org-model-keys-store.js";
import { assertModelRunPreflight } from "../src/run-preflight.js";
import { requireTeamModelPolicy } from "../src/team-model-store.js";
import { putUserProviderSecret } from "../src/user-provider-keys.js";
import { runCreditCostUsd } from "../src/workspace-billing.js";

const HEX_KEY = "ab".repeat(32);
const TEAM_ORG = `team:ws_${"a1".repeat(12)}`;
const CLIENT_ONLY = { SHIBA_CLIENT_MODEL_KEYS_ONLY: "1" };

/** In-memory org_secrets table, the only D1 shape these paths read and write. */
class FakeD1 {
  private rows = new Map<string, Record<string, unknown>>();
  prepare(sql: string) {
    return {
      bind: (...params: unknown[]) => ({
        run: async () => {
          if (sql.includes("INSERT INTO org_secrets")) {
            const [orgId, kind, name, cipher, last4, updatedAt] = params;
            this.rows.set(`${orgId}:${kind}:${name}`, {
              org_id: orgId,
              kind,
              name,
              cipher,
              last4,
              updated_at: updatedAt,
            });
          }
          return { success: true, results: [], meta: {} };
        },
        first: async <T>() => {
          if (!sql.includes("FROM org_secrets")) return null;
          const [orgId, kind, name] = params;
          return (this.rows.get(`${orgId}:${kind}:${name}`) as T) ?? null;
        },
        all: async () => ({ success: true, results: [], meta: {} }),
      }),
    };
  }
}

function env(overrides: Partial<Env> = {}): Env {
  const records = new Map<string, string>();
  return {
    GATEWAY_ID: "default",
    INTERNAL_SIGNING_KEY: HEX_KEY,
    ORCHESTRATOR_MODEL: "",
    CODING_MODEL: "openai/gpt-5.3-codex",
    AI_GATEWAY_TOKEN: "gateway-token",
    MODEL_CREDENTIAL_KEY: HEX_KEY,
    AGENT_AUDIT: new FakeD1() as unknown as D1Database,
    AGENT_TOKENS: {
      get: async (key: string) => records.get(key) ?? null,
      put: async (key: string, value: string) => {
        records.set(key, value);
      },
      delete: async () => undefined,
      list: async () => ({ keys: [] }),
    } as unknown as KVNamespace,
    ...overrides,
  } as Env;
}

const route = (modelId: string, connectionId: string | null = null) => ({
  purpose: "coding" as const,
  connectionId,
  modelId,
  harness: "codex-acp",
  policyVersion: 0,
});

describe("client-owned model keys", () => {
  it("is off unless an admin sets 1, true or on", () => {
    expect(clientModelKeysOnly({})).toBe(false);
    expect(clientModelKeysOnly({ SHIBA_CLIENT_MODEL_KEYS_ONLY: "0" })).toBe(false);
    for (const value of ["1", "true", " ON "]) {
      expect(clientModelKeysOnly({ SHIBA_CLIENT_MODEL_KEYS_ONLY: value })).toBe(true);
    }
  });

  it("names who pays the model for each kind of access", async () => {
    const configured = env();
    const openai = route("openai/gpt-5.3-codex");
    // A plan subscription is the client's: a subscription harness, or a per-user
    // ChatGPT plan connection. A shared model connection is the deployment's.
    expect(
      await resolveModelFunding(configured, {
        route: { ...openai, harness: "codex-subscription" },
      }),
    ).toBe("client");
    expect(
      await resolveModelFunding(configured, {
        route: route("openai-subscription/gpt-5.3-codex", "conn_plan"),
      }),
    ).toBe("client");
    expect(await resolveModelFunding(configured, { route: openai, runtime: "local" })).toBe(
      "client",
    );
    expect(
      await resolveModelFunding(configured, {
        route: route("openai/gpt-5.3-codex", "conn_shared"),
      }),
    ).toBe("deployment");
    expect(
      await resolveModelFunding(configured, { route: openai, initiatorUserId: "member-1" }),
    ).toBe("deployment");

    await putUserProviderSecret(configured, "member-1", "openai-api", "sk-personal");
    expect(
      await resolveModelFunding(configured, { route: openai, initiatorUserId: "member-1" }),
    ).toBe("client");
    // OpenCode Go models use the member's own OpenCode key.
    await putUserProviderSecret(configured, "member-1", "opencode", "sk-opencode");
    expect(
      await resolveModelFunding(configured, {
        route: route("opencode-go/deepseek-v3.2"),
        initiatorUserId: "member-1",
      }),
    ).toBe("client");
  });

  it("counts a team workspace's own key as the client's, and the self-hosted org key as the deployment's", async () => {
    const configured = env();
    await setOrgModelKey(configured, TEAM_ORG, "xai", "xai-team-key");
    await setOrgModelKey(configured, "self-hosted", "xai", "xai-operator-key");
    const grok = route("xai/grok-4");
    expect(await resolveModelFunding(configured, { route: grok, orgId: TEAM_ORG })).toBe("client");
    expect(await resolveModelFunding(configured, { route: grok, orgId: "self-hosted" })).toBe(
      "deployment",
    );
    // Egress does not attach a company OpenRouter key to a sandbox run, so it pays for none.
    await setOrgModelKey(configured, TEAM_ORG, "openrouter", "sk-or-team-key");
    expect(
      await resolveModelFunding(configured, {
        route: route("openrouter/anthropic/claude-sonnet-5.6"),
        orgId: TEAM_ORG,
      }),
    ).toBe("deployment");
  });

  it("refuses a deployment-funded run at intake and keeps the client's own key working", async () => {
    const strict = env(CLIENT_ONLY);
    const snapshot = {
      connections: [],
      policy: { version: 0, models: {}, updatedAt: 0 },
      connectionOrder: [],
    };
    const params = {
      harness: "codex-acp",
      codingModel: "openai/gpt-5.3-codex",
      route: route("openai/gpt-5.3-codex"),
    };
    await expect(assertModelRunPreflight(env(), params, snapshot)).resolves.toBeUndefined();
    await expect(assertModelRunPreflight(strict, params, snapshot)).rejects.toThrow(
      CLIENT_MODEL_KEYS_ONLY_MESSAGE,
    );

    await putUserProviderSecret(strict, "member-1", "openai-api", "sk-personal");
    await expect(
      assertModelRunPreflight(strict, { ...params, initiatorUserId: "member-1" }, snapshot),
    ).resolves.toBeUndefined();

    // An OpenCode Go run with the member's own OpenCode key is the client's.
    const go = {
      harness: "opencode",
      codingModel: "opencode-go/deepseek-v3.2",
      route: { ...route("opencode-go/deepseek-v3.2"), harness: "opencode" },
      initiatorUserId: "member-1",
    };
    await putUserProviderSecret(strict, "member-1", "opencode", "sk-opencode");
    await expect(assertModelRunPreflight(strict, go, snapshot)).resolves.toBeUndefined();
  });

  it("refuses deployment-paid egress before the provider is called", async () => {
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const d1 = new FakeD1();
      const keyEnv = { AGENT_AUDIT: d1 as unknown as D1Database, MODEL_CREDENTIAL_KEY: HEX_KEY };
      await setOrgModelKey(keyEnv, TEAM_ORG, "openai", "sk-team-key");
      await setOrgModelKey(keyEnv, "self-hosted", "openai", "sk-operator-key");
      const egress = {
        AI: {
          gateway: () => ({ getUrl: async () => "https://gateway.example.com/openai" }),
        } as unknown as EgressEnv["AI"],
        GATEWAY_ID: "default",
        AI_GATEWAY_TOKEN: "gw-token",
        ...keyEnv,
        ...CLIENT_ONLY,
      } as EgressEnv;
      const request = () =>
        new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" });

      for (const ctx of [
        undefined,
        { orgId: "self-hosted" },
        { orgId: TEAM_ORG, gatewayByokAlias: "shared-openai" },
      ]) {
        const refused = await forwardOpenAI(request(), egress, ctx);
        expect(refused.status).toBe(503);
        expect(refused.headers.get("x-shiba-error")).toBe("client_model_keys_only");
      }
      expect(fetchMock).not.toHaveBeenCalled();

      expect((await forwardOpenAI(request(), egress, { orgId: TEAM_ORG })).status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // A key saved under the deployment-wide org is the operator's, so a
      // running shared sandbox cannot keep using it in strict mode.
      const saved = env(CLIENT_ONLY);
      await putUserProviderSecret(saved, "self-hosted", "openai-api", "sk-operator-saved");
      const refused = await forwardOpenAI(
        request(),
        {
          ...egress,
          AGENT_TOKENS: saved.AGENT_TOKENS,
          AGENT_AUDIT: saved.AGENT_AUDIT,
        } as EgressEnv,
        { orgId: "self-hosted" },
      );
      expect(refused.headers.get("x-shiba-error")).toBe("client_model_keys_only");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("records who paid each model call as it leaves the Worker", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("ok")),
    );
    try {
      const base = env();
      const keyEnv = { AGENT_AUDIT: base.AGENT_AUDIT, MODEL_CREDENTIAL_KEY: HEX_KEY };
      await setOrgModelKey(keyEnv, TEAM_ORG, "openai", "sk-team-key");
      await setOrgModelKey(keyEnv, "self-hosted", "openai", "sk-operator-key");
      await putUserProviderSecret(base, "member-1", "openai-api", "sk-personal");
      const egress = {
        ...base,
        AI: {
          gateway: () => ({ getUrl: async () => "https://gateway.example.com/openai" }),
        } as unknown as EgressEnv["AI"],
      } as EgressEnv;
      const call = async (ctx: Record<string, string>) => {
        const seen: string[] = [];
        const recordModelFunding = async (funding: string) => {
          seen.push(funding);
        };
        const request = new Request("https://api.openai.com/v1/responses", {
          method: "POST",
          body: "{}",
        });
        expect((await forwardOpenAI(request, egress, { ...ctx, recordModelFunding })).status).toBe(
          200,
        );
        return seen;
      };
      expect(await call({ orgId: TEAM_ORG })).toEqual(["client"]);
      expect(await call({ orgId: "self-hosted" })).toEqual(["deployment"]);
      expect(await call({ orgId: TEAM_ORG, gatewayByokAlias: "shared-openai" })).toEqual([
        "deployment",
      ]);
      expect(await call({ initiatorUserId: "member-1" })).toEqual(["client"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses any model call whose funding record failed", async () => {
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const egress = {
        ...env(),
        AI: {
          gateway: () => ({ getUrl: async () => "https://gateway.example.com/openai" }),
        } as unknown as EgressEnv["AI"],
      } as EgressEnv;
      const failed = await forwardOpenAI(
        new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }),
        egress,
        {
          recordModelFunding: async () => {
            throw new Error("sandbox unreachable");
          },
        },
      );
      expect(failed.status).toBe(503);
      // The client's own key is refused too: without a record, a key removed
      // later would bill this run as if the deployment paid.
      await putUserProviderSecret(egress as Env, "member-1", "openai-api", "sk-personal");
      const own = await forwardOpenAI(
        new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }),
        egress,
        {
          initiatorUserId: "member-1",
          recordModelFunding: async () => {
            throw new Error("sandbox unreachable");
          },
        },
      );
      expect(own.status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("records a plan subscription call as the client's, before its handler runs", async () => {
    const seen: string[] = [];
    const config = defaultOutboundConfig();
    config.allowedHosts.push("api.cursor.sh");
    config.outboundByHost["api.cursor.sh"] = { kind: "named", handler: "cursorSubscription" };
    await dispatchOutboundRequest(
      new Request("https://api.cursor.sh/v1/chat", { method: "POST", body: "{}" }),
      { SHIBA_CURSOR_SUBSCRIPTION: "0" } as EgressEnv,
      config,
      async (funding) => {
        seen.push(funding);
      },
    );
    expect(seen).toEqual(["client"]);
    const refused = await dispatchOutboundRequest(
      new Request("https://api.cursor.sh/v1/chat", { method: "POST", body: "{}" }),
      { SHIBA_CURSOR_SUBSCRIPTION: "0" } as EgressEnv,
      config,
      async () => {
        throw new Error("sandbox unreachable");
      },
    );
    expect(refused.status).toBe(503);
  });

  it("stops Worker-side model calls that use the deployment's access", async () => {
    expect(() =>
      requireTeamModelPolicy(env({ ...CLIENT_ONLY, SHIBA_TEAM_MODEL_SESSIONS: "1" })),
    ).toThrow("client_model_keys_only");
    expect(() => requireTeamModelPolicy(env({ SHIBA_TEAM_MODEL_SESSIONS: "1" }))).not.toThrow();

    const fetchMock = vi.fn(async () =>
      Response.json({ choices: [{ message: { content: "{}" } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const classifyEnv = env({
        ...CLIENT_ONLY,
        SHIBA_ROUTER_CLASSIFY: "1",
        AI: {
          gateway: () => ({ getUrl: async () => "https://gateway.example.com/grok" }),
        } as unknown as Env["AI"],
      });
      const bot = {
        actorId: "bot-a",
        userId: "u",
        name: "A",
        profileVersion: null,
        text: "",
        skills: [],
        recentSuccess: 0,
        score: 1,
        reason: "",
      };
      await expect(classifyRoute(classifyEnv, "who takes this?", [bot])).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("charges compute only when the client paid the model", () => {
    const run = {
      runId: "run-1",
      status: "completed",
      usage: { costUsd: 2 },
    } as unknown as DelegatedRun;
    const meter = () => ({ costUsd: 0.25 }) as ReturnType<Parameters<typeof runCreditCostUsd>[2]>;
    expect(runCreditCostUsd(run, 0, meter)).toBe(2.25);
    expect(runCreditCostUsd(run, 0, meter, true)).toBe(0.25);
  });
});
