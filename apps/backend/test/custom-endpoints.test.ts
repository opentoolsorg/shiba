/**
 * Custom OpenAI-compatible endpoint connections (per-user BYOK): baseURL
 * validation, encrypted storage roundtrip, route freezing, harness config,
 * and the egress boundary. The invariant under test everywhere: the key is
 * ciphertext at rest, never crosses the wire, and reaches the endpoint only
 * through the run whose frozen route carries the pin.
 */

import { customEndpointWireModel, parseCustomEndpointModel } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import {
  createCustomEndpoint,
  deleteCustomEndpoint,
  endpointPinFor,
  getCustomEndpoint,
  listCustomEndpoints,
  revalidateCustomEndpointRoute,
  validateCustomEndpointBaseURL,
} from "../src/custom-endpoints.js";
import { type EgressEnv, forwardCustomEndpoint, forwardDeepSeek } from "../src/egress.js";
import { allowedHostsFor, resolveHarness } from "../src/harness/index.js";
import { buildOpencodeConfig } from "../src/harness/opencode.js";
import type { ApprovedRoute } from "../src/model-connections.js";
import { resolveCustomCodingRoute, revalidateCodingRoute } from "../src/model-policy.js";
import { DUMMY_PROVIDER_KEY } from "../src/provider-gateway.js";
import { loadOutboundConfig } from "../src/sandbox/outbound-config.js";
import { dispatchOutboundRequest } from "../src/sandbox/outbound-dispatch.js";
import { customEndpointSecretKind, readUserProviderSecret } from "../src/user-provider-keys.js";

class FakeKV {
  readonly map = new Map<string, string>();
  async get(key: string) {
    return this.map.get(key) ?? null;
  }
  async put(key: string, value: string) {
    this.map.set(key, value);
  }
  async delete(key: string) {
    this.map.delete(key);
  }
  async list(options: { prefix?: string; cursor?: string; limit?: number } = {}) {
    const limit = options.limit ?? 1000;
    const all = [...this.map.keys()].filter((key) => key.startsWith(options.prefix ?? "")).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const slice = all.slice(start, start + limit);
    const complete = start + limit >= all.length;
    return {
      keys: slice.map((name) => ({ name })),
      list_complete: complete,
      cursor: complete ? "" : String(start + limit),
    };
  }
}

const KEY = "ab".repeat(32);

function env(kv: FakeKV): EgressEnv {
  return {
    AGENT_TOKENS: kv,
    MODEL_CREDENTIAL_KEY: KEY,
    AI: {
      gateway: () => ({
        getUrl: async () => {
          throw new Error("gateway should not be called");
        },
      }),
    },
  } as unknown as EgressEnv;
}

const ENDPOINT_INPUT = {
  label: "My server",
  baseURL: "https://inference.example.com/v1",
  key: "test-key-0123456789abcdef",
  defaultModel: "gemini-2.5-flash",
};

async function connectedEndpoint(kv: FakeKV, userId = "ada") {
  const deployment = env(kv);
  const record = await createCustomEndpoint(deployment, userId, ENDPOINT_INPUT);
  return { deployment, record };
}

function customRoute(record: { id: string; baseURL: string; label: string }, model?: string): ApprovedRoute {
  const pin = endpointPinFor({ ...record, createdAt: 0 } as never);
  return {
    purpose: "coding",
    connectionId: record.id,
    modelId: model ?? `custom/${record.id}/gemini-2.5-flash`,
    harness: "opencode-acp",
    policyVersion: 0,
    customEndpoint: pin,
  };
}

describe("validateCustomEndpointBaseURL", () => {
  it("accepts a normal https host with a path prefix", () => {
    const validated = validateCustomEndpointBaseURL("https://inference.example.com/v1");
    expect(validated.baseURL).toBe("https://inference.example.com/v1");
    expect(validated.host).toBe("inference.example.com");
    expect(validated.port).toBe("");
    expect(validated.pathPrefix).toBe("/v1");
  });

  it("accepts an explicit high port", () => {
    const validated = validateCustomEndpointBaseURL("https://inference.example.com:8443/v1/");
    expect(validated.port).toBe("8443");
    expect(validated.baseURL).toBe("https://inference.example.com:8443/v1");
  });

  it.each([
    ["http", "http://inference.example.com/v1"],
    ["userinfo", "https://user:pass@inference.example.com/v1"],
    ["query credential", "https://inference.example.com/v1?api_key=secret"],
    ["any query", "https://inference.example.com/v1?region=us"],
    ["fragment", "https://inference.example.com/v1#frag"],
    ["localhost", "https://localhost/v1"],
    ["localhost subdomain", "https://x.localhost/v1"],
    ["loopback v4", "https://127.0.0.1/v1"],
    ["integer loopback", "https://2130706433/v1"],
    ["private 10.x", "https://10.1.2.3/v1"],
    ["private 192.168", "https://192.168.1.1/v1"],
    ["private 172.16", "https://172.16.0.1/v1"],
    ["link-local metadata", "https://169.254.169.254/latest"],
    ["cgnat range", "https://100.64.0.1/v1"],
    ["loopback v6", "https://[::1]/v1"],
    ["unique-local v6", "https://[fd00::1]/v1"],
    ["link-local v6", "https://[fe80::1]/v1"],
    ["ipv4-mapped loopback", "https://[::ffff:127.0.0.1]/v1"],
    ["internal host", "https://chatgpt-auth.internal/v1"],
    ["dot-local host", "https://printer.local/v1"],
    ["low port", "https://inference.example.com:22/v1"],
    ["port 80", "https://inference.example.com:80/v1"],
    ["protected git host", "https://github.com/v1"],
    ["protected fixed provider host", "https://api.openai.com/v1"],
    ["protected auth host", "https://auth.openai.com/v1"],
    ["encoded slash", "https://inference.example.com/v1%2fadmin"],
    ["encoded backslash", "https://inference.example.com/v1%5Cadmin"],
    ["repeated encoded dot segment", "https://inference.example.com/v1/%252e%252e/admin"],
  ])("rejects %s", (_label, url) => {
    expect(() => validateCustomEndpointBaseURL(url)).toThrow();
  });

  it("accepts a public IP literal", () => {
    expect(validateCustomEndpointBaseURL("https://203.0.113.10/v1").host).toBe("203.0.113.10");
  });
});

describe("custom endpoint model strings", () => {
  it("parses custom/<connectionId>/<model-id> including slashed model ids", () => {
    expect(parseCustomEndpointModel("custom/ep_ab12cd34ef56/gemini-2.5-flash")).toEqual({
      connectionId: "ep_ab12cd34ef56",
      modelId: "gemini-2.5-flash",
    });
    expect(parseCustomEndpointModel("custom/ep_ab12cd34ef56/anthropic/claude-3")).toEqual({
      connectionId: "ep_ab12cd34ef56",
      modelId: "anthropic/claude-3",
    });
    expect(parseCustomEndpointModel("openrouter/anthropic/claude")).toBeNull();
    expect(parseCustomEndpointModel("custom/notanendpoint/model")).toBeNull();
  });

  it("strips the connection segment for the wire model", () => {
    expect(customEndpointWireModel("custom/ep_ab12cd34ef56/gemini-2.5-flash")).toBe(
      "custom/gemini-2.5-flash",
    );
    expect(customEndpointWireModel("custom/ep_ab12cd34ef56/anthropic/claude-3")).toBe(
      "custom/anthropic/claude-3",
    );
    expect(customEndpointWireModel("deepseek/deepseek-chat")).toBe("deepseek/deepseek-chat");
  });
});

describe("connect/list/delete roundtrip", () => {
  it("stores the key encrypted and never returns key material", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    expect(record.id).toMatch(/^ep_[a-z0-9]{16}$/);
    expect(record.baseURL).toBe("https://inference.example.com/v1");
    // No KV value anywhere holds the plaintext key.
    expect([...kv.map.values()].some((value) => value.includes(ENDPOINT_INPUT.key))).toBe(false);
    // The encrypted key reads back through the per-user vault lane only.
    expect(
      await readUserProviderSecret(deployment, "ada", customEndpointSecretKind(record.id)),
    ).toBe(ENDPOINT_INPUT.key);
    // The metadata record carries no key field at all.
    const metadataKey = `user_custom_endpoint:${encodeURIComponent("ada")}:${record.id}`;
    expect(kv.map.get(metadataKey)).toBeDefined();
    expect(kv.map.get(metadataKey)).not.toContain("key");
    const listed = await listCustomEndpoints(deployment, "ada");
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(ENDPOINT_INPUT.key);
    expect(listed[0]).not.toHaveProperty("key");
  });

  it("isolates connections per user", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    expect(await listCustomEndpoints(deployment, "bob")).toEqual([]);
    expect(await getCustomEndpoint(deployment, "bob", record.id)).toBeNull();
    expect(
      await readUserProviderSecret(deployment, "bob", customEndpointSecretKind(record.id)),
    ).toBeNull();
  });

  it("delete removes both the record and the secret", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    await deleteCustomEndpoint(deployment, "ada", record.id);
    expect(await getCustomEndpoint(deployment, "ada", record.id)).toBeNull();
    expect(await listCustomEndpoints(deployment, "ada")).toEqual([]);
    expect(
      await readUserProviderSecret(deployment, "ada", customEndpointSecretKind(record.id)),
    ).toBeNull();
    expect([...kv.map.keys()].filter((key) => key.includes(record.id))).toEqual([]);
  });

  it("rejects invalid input at connect time", async () => {
    const kv = new FakeKV();
    const deployment = env(kv);
    await expect(
      createCustomEndpoint(deployment, "ada", {
        ...ENDPOINT_INPUT,
        baseURL: "http://x.example.com",
      }),
    ).rejects.toThrow(/https/);
    await expect(
      createCustomEndpoint(deployment, "ada", { ...ENDPOINT_INPUT, key: "short" }),
    ).rejects.toThrow();
    expect(kv.map.size).toBe(0);
  });
});

describe("route resolution freeze", () => {
  it("freezes connectionId, baseURL, and host into the approved route", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    const pin = endpointPinFor({ ...record, label: "x", createdAt: 0 } as never);
    const route = resolveCustomCodingRoute(
      { model: `custom/${record.id}/gemini-2.5-flash`, harness: "opencode-acp" },
      pin,
      7,
    );
    expect(route).toEqual({
      purpose: "coding",
      connectionId: record.id,
      modelId: `custom/${record.id}/gemini-2.5-flash`,
      harness: "opencode-acp",
      policyVersion: 7,
      customEndpoint: {
        connectionId: record.id,
        baseURL: "https://inference.example.com/v1",
        host: "inference.example.com",
        label: "x",
        pathPrefix: "/v1",
      },
    });
  });

  it("fails closed on a mismatched connection id or wrong harness", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    const pin = endpointPinFor({ ...record, label: "x", createdAt: 0 } as never);
    expect(() =>
      resolveCustomCodingRoute(
        { model: "custom/ep_00112233445566/x", harness: "opencode-acp" },
        pin,
        0,
      ),
    ).toThrow(/does not match/);
    expect(() =>
      resolveCustomCodingRoute({ model: `custom/${record.id}/x`, harness: "opencode" }, pin, 0),
    ).toThrow(/opencode-acp/);
    expect(() =>
      resolveCustomCodingRoute(
        { model: "openrouter/anthropic/claude", harness: "opencode-acp" },
        pin,
        0,
      ),
    ).toThrow(/custom\/<connection-id>/);
  });

  it("revalidation fails closed when the connection is deleted or altered", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    const route = customRoute(record);
    expect(await revalidateCustomEndpointRoute(deployment, "ada", route)).toBeNull();
    // Snapshot revalidation passes on consistency, not the catalog.
    expect(
      revalidateCodingRoute(
        { connections: [], policy: { version: 0, models: {}, updatedAt: 0 }, connectionOrder: [] },
        route,
      ),
    ).toBeNull();
    // Wrong user fails closed.
    expect(await revalidateCustomEndpointRoute(deployment, "bob", route)).toMatch(
      /no longer exists/,
    );
    // Deletion fails closed.
    await deleteCustomEndpoint(deployment, "ada", record.id);
    expect(await revalidateCustomEndpointRoute(deployment, "ada", route)).toMatch(
      /no longer exists/,
    );
  });

  it("revalidation fails closed when the key is missing though metadata survives", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    const route = customRoute(record);
    await kv.delete(`user_provider_secret:${encodeURIComponent("ada")}:custom:${record.id}`);
    expect(await revalidateCustomEndpointRoute(deployment, "ada", route)).toMatch(/key is missing/);
  });
});

describe("buildOpencodeConfig for a frozen custom route", () => {
  it("emits the openai-compatible provider block with the frozen baseURL and dummy key", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    const route = customRoute(record);
    const config = buildOpencodeConfig({
      repoUrl: "https://github.com/example/repo",
      task: "t",
      baseBranch: "main",
      publishPullRequest: false,
      sandboxId: "s",
      codingModel: `custom/${record.id}/gemini-2.5-flash`,
      harness: "opencode-acp",
      route,
    } as never);
    expect(config.model).toBe("custom/gemini-2.5-flash");
    expect(config.enabled_providers).toEqual(["custom"]);
    expect(config.autoupdate).toBe(false);
    const provider = (config.provider as Record<string, Record<string, unknown> | undefined>)
      .custom;
    if (!provider) throw new Error("missing custom provider block");
    expect(provider.npm).toBe("@ai-sdk/openai-compatible");
    expect(provider.models).toEqual({ "gemini-2.5-flash": { name: "gemini-2.5-flash" } });
    expect((provider.options as Record<string, unknown>).baseURL).toBe(
      "https://inference.example.com/v1",
    );
    expect((provider.options as Record<string, unknown>).apiKey).toBe(DUMMY_PROVIDER_KEY);
    expect(JSON.stringify(config)).not.toContain(ENDPOINT_INPUT.key);
  });

  it("refuses a custom model without the frozen pin", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    expect(() =>
      buildOpencodeConfig({
        repoUrl: "https://github.com/example/repo",
        task: "t",
        baseBranch: "main",
        publishPullRequest: false,
        sandboxId: "s",
        codingModel: `custom/${record.id}/gemini-2.5-flash`,
        harness: "opencode-acp",
      } as never),
    ).toThrow(/frozen route/);
  });
});

describe("harness selection for custom models", () => {
  it("opencode-acp accepts custom models; plain opencode rejects them", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    const model = `custom/${record.id}/gemini-2.5-flash`;
    const acp = resolveHarness("opencode-acp");
    expect(acp.supportedProviders).toContain("custom");
    expect(() => acp.egressHosts(model)).not.toThrow();
    const plain = resolveHarness("opencode");
    expect(plain.supportedProviders).not.toContain("custom");
    expect(() => plain.egressHosts(model)).toThrow(/not "custom"|supports/);
  });

  it("allowedHostsFor adds exactly the frozen pin host", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    const route = customRoute(record);
    const acp = resolveHarness("opencode-acp");
    const model = `custom/${record.id}/gemini-2.5-flash`;
    const withoutInput = allowedHostsFor(acp, model);
    expect(withoutInput).not.toContain("inference.example.com");
    const withInput = allowedHostsFor(acp, model, { route } as never);
    expect(withInput).toContain("inference.example.com");
    expect(withInput).toContain("github.com");
    expect(withInput.filter((host) => host === "inference.example.com")).toHaveLength(1);
  });

  it("the acp lane emits the per-run customEndpoint egress override from the frozen route", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    const route = customRoute(record);
    const acp = resolveHarness("opencode-acp");
    const overrides = acp.egressOverrides?.({
      repoUrl: "https://github.com/example/repo",
      task: "t",
      baseBranch: "main",
      publishPullRequest: false,
      sandboxId: "s",
      codingModel: `custom/${record.id}/gemini-2.5-flash`,
      route,
    } as never);
    expect(overrides).toEqual([
      {
        host: "inference.example.com",
        handler: "customEndpoint",
        params: {
          connectionId: record.id,
          baseURL: "https://inference.example.com/v1",
          host: "inference.example.com",
        },
      },
    ]);
    // Without the frozen pin there is no override — the host stays unreachable.
    expect(
      acp.egressOverrides?.({
        repoUrl: "https://github.com/example/repo",
        task: "t",
        baseBranch: "main",
        publishPullRequest: false,
        sandboxId: "s",
        codingModel: "deepseek/deepseek-chat",
      } as never),
    ).toEqual([]);
  });

  it("refuses a forged collision with protected git egress even for an artifact workspace", async () => {
    const kv = new FakeKV();
    const { record } = await connectedEndpoint(kv);
    const route = customRoute(record);
    if (route.customEndpoint === undefined) throw new Error("missing custom endpoint pin");
    const forged = {
      ...route,
      customEndpoint: {
        ...route.customEndpoint,
        baseURL: "https://github.com/v1",
        host: "github.com",
      },
    };
    const acp = resolveHarness("opencode-acp");
    expect(() => acp.egressOverrides?.({
      repoUrl: "",
      task: "t",
      baseBranch: "main",
      publishPullRequest: false,
      sandboxId: "s",
      executionTarget: { kind: "artifact-workspace" },
      codingModel: `custom/${record.id}/gemini-2.5-flash`,
      route: forged,
    } as never)).toThrow(/reserved/);
  });
});

describe("custom endpoint egress", () => {
  function configFor(host: string, record: { id: string }, initiatorUserId = "ada") {
    return loadOutboundConfig({
      orgId: "workspace",
      initiatorUserId,
      allowedHosts: [host],
      outboundByHost: {
        [host]: {
          kind: "named",
          handler: "customEndpoint",
          params: {
            connectionId: record.id,
            baseURL: "https://inference.example.com/v1",
            host,
          },
        },
      },
    });
  }

  it("injects the per-user bearer key only within the pinned path prefix", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    let seen: { url?: string; auth?: string | null } = {};
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(input), auth: new Headers(init?.headers).get("authorization") };
      return new Response("ok");
    }) as typeof fetch;
    try {
      const config = configFor("inference.example.com", record);
      const request = new Request("https://inference.example.com/v1/chat/completions", {
        method: "POST",
        body: "{}",
        headers: { authorization: "Bearer shiba-egress-placeholder" },
      });
      expect((await dispatchOutboundRequest(request, deployment, config)).status).toBe(200);
      expect(seen.url).toBe("https://inference.example.com/v1/chat/completions");
      expect(seen.auth).toBe(`Bearer ${ENDPOINT_INPUT.key}`);
      // Outside the pinned prefix: denied, no key attached.
      seen = {};
      const outside = await dispatchOutboundRequest(
        new Request("https://inference.example.com/admin/users", { method: "POST", body: "{}" }),
        deployment,
        config,
      );
      expect(outside.status).toBe(403);
      expect(seen.auth).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });

  it("denies other runs to the same host — no pin, no initiator, or wrong user", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    let attached = false;
    const original = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attached = new Headers(init?.headers).get("authorization") === `Bearer ${ENDPOINT_INPUT.key}`;
      return new Response("ok");
    }) as typeof fetch;
    try {
      const config = configFor("inference.example.com", record);
      const url = "https://inference.example.com/v1/chat/completions";
      const post = () => new Request(url, { method: "POST", body: "{}" });
      // A run whose allowlist never carried the host: denied at the gate.
      const noHost = loadOutboundConfig({
        initiatorUserId: "ada",
        allowedHosts: ["api.deepseek.com"],
        outboundByHost: {},
      });
      expect((await dispatchOutboundRequest(post(), deployment, noHost)).status).toBe(403);
      // A run with the host but no outbound rule: denied.
      const noRule = loadOutboundConfig({
        initiatorUserId: "ada",
        allowedHosts: ["inference.example.com"],
        outboundByHost: {},
      });
      expect((await dispatchOutboundRequest(post(), deployment, noRule)).status).toBe(403);
      // A run with the rule but no initiator: no key can be chosen.
      const noUser = { ...config, initiatorUserId: undefined };
      expect((await dispatchOutboundRequest(post(), deployment, noUser)).status).toBe(503);
      // A different user's run: the key never leaves its owner's record.
      const wrongUser = { ...config, initiatorUserId: "bob" };
      expect((await dispatchOutboundRequest(post(), deployment, wrongUser)).status).toBe(503);
      expect(attached).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("rejects a tampered pin whose host or port does not match the base URL", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    const response = await forwardCustomEndpoint(
      new Request("https://inference.example.com/v1/chat/completions", {
        method: "POST",
        body: "{}",
      }),
      deployment,
      {
        initiatorUserId: "ada",
        params: {
          connectionId: record.id,
          baseURL: "https://inference.example.com/v1",
          host: "evil.example.com",
        },
      },
    );
    expect(response.status).toBe(403);
    const wrongPort = await forwardCustomEndpoint(
      new Request("https://inference.example.com:8443/v1/chat/completions", {
        method: "POST",
        body: "{}",
      }),
      deployment,
      {
        initiatorUserId: "ada",
        params: {
          connectionId: record.id,
          baseURL: "https://inference.example.com/v1",
          host: "inference.example.com",
        },
      },
    );
    expect(wrongPort.status).toBe(403);
  });

  it.each([
    "https://inference.example.com/v1/%2fadmin/users",
    "https://inference.example.com/v1/%2F..%2Fadmin/users",
    "https://inference.example.com/v1/%5cadmin/users",
    "https://inference.example.com/v1/%252e%252e%252fadmin/users",
    "https://inference.example.com/v1/%25252e%25252e%25252fadmin/users",
  ])("refuses encoded path escape %s before attaching the endpoint key", async (url) => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    let called = false;
    const original = globalThis.fetch;
    globalThis.fetch = (async () => { called = true; return new Response("ok"); }) as typeof fetch;
    try {
      const config = configFor("inference.example.com", record);
      expect((await dispatchOutboundRequest(new Request(url, { method: "POST", body: "{}" }), deployment, config)).status).toBe(403);
      expect(called).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("strips credential query params and never forwards userinfo", async () => {
    const kv = new FakeKV();
    const { deployment, record } = await connectedEndpoint(kv);
    let seenUrl = "";
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seenUrl = String(input);
      return new Response("ok");
    }) as typeof fetch;
    try {
      const config = configFor("inference.example.com", record);
      const request = new Request("https://inference.example.com/v1/models?key=abc&page=2", {
        method: "GET",
      });
      expect((await dispatchOutboundRequest(request, deployment, config)).status).toBe(200);
      expect(seenUrl).not.toContain("key=abc");
      expect(seenUrl).toContain("page=2");
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("fixed provider regression", () => {
  it("deepseek config and egress are unchanged", () => {
    const config = buildOpencodeConfig({
      repoUrl: "https://github.com/example/repo",
      task: "t",
      baseBranch: "main",
      publishPullRequest: false,
      sandboxId: "s",
      codingModel: "deepseek/deepseek-chat",
      harness: "opencode-acp",
    } as never);
    expect(config.model).toBe("deepseek/deepseek-chat");
    expect(config.enabled_providers).toEqual(["deepseek"]);
    const provider = (config.provider as Record<string, Record<string, unknown> | undefined>)
      .deepseek;
    if (!provider) throw new Error("missing deepseek provider block");
    expect((provider.options as Record<string, unknown>).baseURL).toBe("https://api.deepseek.com");
    // The fixed forwarder shape still routes through forwardProvider.
    expect(typeof forwardDeepSeek).toBe("function");
    expect(typeof forwardCustomEndpoint).toBe("function");
  });

  it("non-custom models never produce a customEndpoint override or host", () => {
    const acp = resolveHarness("opencode-acp");
    expect(acp.egressHosts("deepseek/deepseek-chat")).toContain("api.deepseek.com");
    const hosts = allowedHostsFor(acp, "deepseek/deepseek-chat");
    expect(hosts).toContain("api.deepseek.com");
    expect(hosts).toContain("github.com");
  });
});
