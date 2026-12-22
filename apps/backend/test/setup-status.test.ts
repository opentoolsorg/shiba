import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleMeta } from "../src/meta-routes.js";
import { cacheHealthyProbe } from "../src/probe-cache.js";
import { readSetupStatus } from "../src/setup-status.js";
import type { Connection } from "../src/model-connections.js";
import { kvGet } from "./fixtures/kv-get.js";

function setupStatusEnv(overrides: Partial<Env> = {}): Env {
  return {
    GATEWAY_ID: "default",
    ORCHESTRATOR_MODEL: "",
    CODING_MODEL: "",
    ...overrides,
  } as Env;
}

describe("readSetupStatus mailbox signals", () => {
  it("reports mailbox binding booleans without exposing the address", async () => {
    const status = await readSetupStatus(
      setupStatusEnv({ AGENT_MAILBOX: "private@example.test", SEND_EMAIL: {} as never }),
      false,
    );

    expect(status.mailbox).toEqual({ addressOverride: true, sendEnabled: true });
    expect(JSON.stringify(status)).not.toContain("private@example.test");
  });

  it("reports default address and absent sending binding honestly", async () => {
    const status = await readSetupStatus(setupStatusEnv(), false);

    expect(status.mailbox).toEqual({ addressOverride: false, sendEnabled: false });
  });

  it("reports Teams configuration presence without exposing app, tenant, workspace, approver, or secret values", async () => {
    const status = await readSetupStatus(setupStatusEnv({
      TEAMS_APP_ID: "11111111-2222-4333-8444-555555555555",
      TEAMS_APP_PASSWORD: "private-client-secret",
      TEAMS_APP_TENANT_ID: "66666666-7777-4888-8999-000000000000",
      TEAMS_WORKSPACE_ID: "ws_aaaaaaaaaaaaaaaaaaaaaaaa",
      TEAMS_APPROVERS: "user-one,user-two",
      TEAMS_CHANNEL_REPOS: '{"19:private@thread.tacv2":"https://github.com/acme/private"}',
    }), false);

    expect(status.teams).toEqual({
      appId: true,
      appPassword: true,
      tenantId: true,
      workspaceId: true,
      approvers: 2,
      channelRepos: true,
    });
    const serialized = JSON.stringify(status);
    for (const secret of ["11111111-2222-4333-8444-555555555555", "private-client-secret", "66666666-7777-4888-8999-000000000000", "ws_aaaaaaaaaaaaaaaaaaaaaaaa", "user-one", "19:private@thread.tacv2"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("does not report malformed Teams identifiers as configured", async () => {
    const status = await readSetupStatus(setupStatusEnv({
      TEAMS_APP_ID: "private-app-id",
      TEAMS_APP_PASSWORD: "private-client-secret",
      TEAMS_APP_TENANT_ID: "private-tenant-id",
      TEAMS_WORKSPACE_ID: "workspace-name",
      TEAMS_APPROVERS: "user-one",
    }), false);

    expect(status.teams).toEqual({
      appId: false,
      appPassword: true,
      tenantId: false,
      workspaceId: false,
      approvers: 1,
      channelRepos: false,
    });
  });

  it("reports transactional email booleans for auth mail", async () => {
    const status = await readSetupStatus(
      setupStatusEnv({
        BETTER_AUTH_VERIFICATION_FROM: "auth@example.test",
        EMAIL_QUEUE: {} as never,
      }),
      false,
    );
    expect(status.transactionalEmail).toEqual({ senderConfigured: true, queueBound: true });
    expect(JSON.stringify(status)).not.toContain("auth@example.test");
  });
});


describe("readSetupStatus channel setup truthfulness", () => {
  const mailboxNamespace = (addresses: string[]) => ({
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async () => Response.json({ mailboxes: addresses.map((address) => ({ address })) }),
    }),
  }) as unknown as Env["Mailbox"];

  it("reports Slack app credential presence as local setup, never live verification", async () => {
    const signingSecret = "private-slack-signing-secret";
    const botToken = "xoxb-private-slack-token";
    const status = await readSetupStatus(setupStatusEnv({
      SLACK_SIGNING_SECRET: signingSecret,
      SLACK_BOT_TOKEN: botToken,
      SLACK_APPROVERS: "U123,U456",
    }), false);

    expect(status.channels.slack).toEqual({
      localConfiguration: "configured",
      liveConnection: "unverified",
      credentialValuesPresent: true,
      approversConfigured: true,
      missingPieces: [],
      requirements: ["slack-app-credentials"],
    });
    expect(JSON.stringify(status)).not.toContain(signingSecret);
    expect(JSON.stringify(status)).not.toContain(botToken);
  });

  it("names missing Slack app and approver pieces without treating placeholders as connected", async () => {
    const status = await readSetupStatus(setupStatusEnv({ SLACK_BOT_TOKEN: "not-empty" }), false);

    expect(status.channels.slack).toMatchObject({
      localConfiguration: "partial",
      liveConnection: "unverified",
      credentialValuesPresent: false,
      approversConfigured: false,
      missingPieces: ["SLACK_SIGNING_SECRET", "SLACK_APPROVERS"],
    });
  });

  it("reports email as locally configured only when registry, intake, and outbound pieces exist", async () => {
    const status = await readSetupStatus(setupStatusEnv({
      Mailbox: mailboxNamespace(["dev@example.test"]),
      EMAIL_TASK_SENDERS: "owner@example.test",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "dev@example.test": "engineering" }),
      SEND_EMAIL: {} as never,
    }), false);

    expect(status.channels.email).toEqual({
      localConfiguration: "configured",
      liveDelivery: "unverified",
      registeredMailboxes: 1,
      registeredTaskMailbox: true,
      intakeConfigured: true,
      outboundConfigured: true,
      missingPieces: [],
      requirements: ["registered-mailbox", "cloudflare-email-routing"],
    });
    expect(JSON.stringify(status)).not.toContain("dev@example.test");
    expect(JSON.stringify(status)).not.toContain("owner@example.test");
  });

  it("keeps Cloudflare Email Routing external and unverified even for complete local email setup", async () => {
    const status = await readSetupStatus(setupStatusEnv({
      Mailbox: mailboxNamespace(["dev@example.test"]),
      EMAIL_TASK_SENDERS: "owner@example.test",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "dev@example.test": "engineering" }),
      SEND_EMAIL: {} as never,
    }), false);

    expect(status.channels.email.liveDelivery).toBe("unverified");
    expect(status.channels.email.requirements).toContain("cloudflare-email-routing");
    expect(JSON.stringify(status.channels.email)).not.toMatch(/"liveDelivery":"connected"/);
  });

  it("does not call email locally configured when intake maps an unregistered mailbox", async () => {
    const status = await readSetupStatus(setupStatusEnv({
      Mailbox: mailboxNamespace(["other@example.test"]),
      EMAIL_TASK_SENDERS: "owner@example.test",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "dev@example.test": "engineering" }),
      SEND_EMAIL: {} as never,
    }), false);

    expect(status.channels.email).toMatchObject({
      localConfiguration: "partial",
      registeredMailboxes: 1,
      registeredTaskMailbox: false,
      missingPieces: ["REGISTERED_TASK_MAILBOX"],
    });
  });

  it("does not count blank employee mappings or addresses the email transport rejects", async () => {
    const blank = await readSetupStatus(setupStatusEnv({
      Mailbox: mailboxNamespace(["dev@example.test"]),
      EMAIL_TASK_SENDERS: "owner@example.test",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "dev@example.test": "   " }),
      SEND_EMAIL: {} as never,
    }), false);
    expect(blank.channels.email).toMatchObject({
      localConfiguration: "partial",
      intakeConfigured: false,
      missingPieces: ["EMAIL_TASK_EMPLOYEES"],
    });

    const invalid = await readSetupStatus(setupStatusEnv({
      Mailbox: mailboxNamespace(["not-an-email"]),
      EMAIL_TASK_SENDERS: "not-an-email",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "also-not-an-email": "engineering" }),
      SEND_EMAIL: {} as never,
    }), false);
    expect(invalid.channels.email).toMatchObject({
      localConfiguration: "partial",
      intakeConfigured: false,
      missingPieces: ["EMAIL_TASK_SENDERS", "EMAIL_TASK_EMPLOYEES"],
    });
  });

  it("does not treat malformed or absent email intake configuration as configured", async () => {
    const status = await readSetupStatus(setupStatusEnv({
      Mailbox: mailboxNamespace([]),
      EMAIL_TASK_SENDERS: "owner@example.test",
      EMAIL_TASK_EMPLOYEES: "not-json",
      SEND_EMAIL: {} as never,
    }), false);

    expect(status.channels.email).toMatchObject({
      localConfiguration: "partial",
      registeredMailboxes: 0,
      intakeConfigured: false,
      outboundConfigured: true,
      missingPieces: ["EMAIL_TASK_EMPLOYEES", "REGISTERED_MAILBOX"],
    });
  });

  it("reports unknown rather than zero when the mailbox registry cannot be read", async () => {
    const status = await readSetupStatus(setupStatusEnv({
      EMAIL_TASK_SENDERS: "owner@example.test",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "dev@example.test": "engineering" }),
      SEND_EMAIL: {} as never,
    }), false);

    expect(status.channels.email).toMatchObject({
      localConfiguration: "unknown",
      registeredMailboxes: null,
      liveDelivery: "unverified",
    });
    expect(status.channels.email.missingPieces).not.toContain("REGISTERED_MAILBOX");
  });
});

describe("GET /api/setup/status subscription diagnostics", () => {
  it("offers the provider fix on a fresh workspace without a gateway", async () => {
    const response = await handleMeta(new Request("http://localhost/api/setup/status", {
      headers: { "CF-Access-Authenticated-User-Email": "new@example.com" },
    }), setupStatusEnv());
    expect(response?.status).toBe(200);
    const status = await response?.json() as Awaited<ReturnType<typeof readSetupStatus>>;
    expect(status.modelRoute).toMatchObject({ ready: false, via: null, fix: { href: "/settings/?section=providers" } });
  });
  it("checks each user's ChatGPT plan without a gateway token", async () => {
    const checkedUsers: string[] = [];
    const env = setupStatusEnv({
      AGENT_HARNESS: "codex-subscription",
      CODING_MODEL: "openai-subscription/gpt-5.3-codex",
      AI_GATEWAY_TOKEN: "",
      MODEL_CREDENTIAL_KEY: "ab".repeat(32),
      ChatGptAuth: {
        idFromName: (name: string) => { checkedUsers.push(name); return name; },
        get: (id: string) => ({ fetch: async () => Response.json({ connected: id === "ada@example.com", planUsageEnabled: true }) }),
      },
    } as unknown as Partial<Env>);
    const connectedResponse = await handleMeta(new Request("http://localhost/api/setup/status", {
      headers: { "CF-Access-Authenticated-User-Email": "ada@example.com" },
    }), env);
    const connectedStatus = await connectedResponse?.json() as Awaited<ReturnType<typeof readSetupStatus>>;
    const missingResponse = await handleMeta(new Request("http://localhost/api/setup/status", {
      headers: { "CF-Access-Authenticated-User-Email": "grace@example.com" },
    }), env);
    const missingStatus = await missingResponse?.json() as Awaited<ReturnType<typeof readSetupStatus>>;

    expect(connectedResponse?.status).toBe(200);
    expect(missingResponse?.status).toBe(200);
    expect(connectedStatus.modelRoute).toMatchObject({ ready: true, via: "personal-provider" });
    expect(missingStatus.modelRoute).toMatchObject({ ready: false });
    expect(checkedUsers).toContain("ada@example.com");
    expect(checkedUsers).toContain("grace@example.com");
    expect(connectedStatus.doctor.roles.find((row) => row.role === "fixer")).toMatchObject({
      harness: "codex-subscription", ok: true,
    });
    expect(missingStatus.doctor.roles.find((row) => row.role === "fixer")).toMatchObject({
      harness: "codex-subscription", ok: false,
    });
  });

  it("checks a registered ChatGPT connection for the signed-in user", async () => {
    const connection: Connection = {
      id: "conn_chatgpt",
      owner: "deployment",
      service: "openai-subscription",
      authMode: "user-subscription",
      status: "ready",
      displayName: "ChatGPT",
      credentialRef: null,
      createdAt: 1,
      updatedAt: 1,
      lastCheckedAt: 1,
    };
    const env = setupStatusEnv({
      AI_GATEWAY_TOKEN: "",
      INTERNAL_SIGNING_KEY: "fixture-internal-key-at-least-32-characters",
      MODEL_CREDENTIAL_KEY: "ab".repeat(32),
      AGENT_TOKENS: {
        get: kvGet(() => null),
        put: async () => undefined,
        delete: async () => undefined,
        list: async () => ({ keys: [] }),
      } as unknown as KVNamespace,
      ModelConfig: {
        idFromName: () => "default",
        get: () => ({
          fetch: async (request: Request) => Response.json(
            new URL(request.url).pathname === "/connections"
              ? { connections: [connection], connectionOrder: [connection.id] }
              : { policy: { version: 0, models: {}, updatedAt: 0 } },
          ),
        }),
      },
      ChatGptAuth: {
        idFromName: (userId: string) => userId,
        get: (userId: string) => ({
          fetch: async () => Response.json({ connected: userId === "ada@example.com", planUsageEnabled: true }),
        }),
      },
    } as unknown as Partial<Env>);

    const noInitiator = await readSetupStatus(env, false);
    const connected = await readSetupStatus(env, false, "ada@example.com");
    const disconnected = await readSetupStatus(env, false, "grace@example.com");
    const fixer = (status: Awaited<ReturnType<typeof readSetupStatus>>) =>
      status.doctor.roles.find((row) => row.role === "fixer");

    expect(fixer(noInitiator)).toMatchObject({
      connectionId: connection.id, ok: false, message: expect.stringMatching(/signed-in user/),
    });
    expect(fixer(connected)).toMatchObject({ connectionId: connection.id, ok: true });
    expect(fixer(disconnected)).toMatchObject({
      connectionId: connection.id, ok: false, message: expect.stringMatching(/Connect this provider in Settings/),
    });
    expect(connected.modelRoute).toMatchObject({ ready: true, via: "connection" });
    expect(disconnected.modelRoute).toMatchObject({ ready: false });
    expect(noInitiator.modelRoute).toMatchObject({ ready: false });
    expect(connected.doctor.ok).toBe(true);
    expect(disconnected.doctor.ok).toBe(false);
  });
});

describe("readSetupStatus SSO diagnostics", () => {
  const authSecret = "private-auth-secret-".padEnd(40, "x");
  const oidc = { SHIBA_SSO_ENABLED: "1", SSO_OIDC_CLIENT_ID: "private-client-id", SSO_OIDC_CLIENT_SECRET: "private-client-secret" };

  it("does not report SSO ready when the auth lane cannot mount it", async () => {
    const status = await readSetupStatus(setupStatusEnv({ ...oidc, SSO_OIDC_ISSUER: "https://identity.example.test", AGENT_AUDIT: {} as never }), false);
    expect(status.sso).toMatchObject({ enabled: false, missing: ["BETTER_AUTH_SECRET"] });
    const finding = status.doctor.findings.find(row => row.id === "sso.config");
    expect(finding).toMatchObject({ severity: "warn", message: expect.stringContaining("BETTER_AUTH_SECRET") });
    const short = await readSetupStatus(setupStatusEnv({ ...oidc, SSO_OIDC_ISSUER: "https://identity.example.test",
      BETTER_AUTH_SECRET: "too-short-secret", AGENT_AUDIT: {} as never }), false);
    expect(short.sso).toMatchObject({ enabled: false, missing: ["BETTER_AUTH_SECRET"] });
    expect(JSON.stringify(short)).not.toContain("too-short-secret");
  });

  it("reports the Google Workspace preset as ready by setting name", async () => {
    const status = await readSetupStatus(setupStatusEnv({ ...oidc, SSO_OIDC_PRESET: "google-workspace",
      BETTER_AUTH_SECRET: authSecret, AGENT_AUDIT: {} as never }), false);
    expect(status.sso).toEqual({ enabled: true,
      configured: ["SSO_OIDC_PRESET", "SSO_OIDC_CLIENT_ID", "SSO_OIDC_CLIENT_SECRET", "BETTER_AUTH_SECRET", "AGENT_AUDIT"],
      missing: [], conflicting: [] });
    expect(status.doctor.findings.find(row => row.id === "sso.config")).toMatchObject({
      severity: "ok", message: expect.stringContaining("google-workspace") });
    for (const value of [authSecret, "private-client-id", "private-client-secret"]) expect(JSON.stringify(status)).not.toContain(value);
  });

  it("reports a preset and a different explicit issuer as conflicting", async () => {
    const status = await readSetupStatus(setupStatusEnv({ ...oidc, SSO_OIDC_PRESET: "google-workspace",
      SSO_OIDC_ISSUER: "https://identity.example.test", BETTER_AUTH_SECRET: authSecret, AGENT_AUDIT: {} as never }), false);
    expect(status.sso).toMatchObject({ enabled: false, missing: [], conflicting: ["SSO_OIDC_PRESET", "SSO_OIDC_ISSUER"],
      configured: ["SSO_OIDC_CLIENT_ID", "SSO_OIDC_CLIENT_SECRET", "BETTER_AUTH_SECRET", "AGENT_AUDIT"] });
    expect(status.doctor.findings.find(row => row.id === "sso.config")).toMatchObject({
      severity: "warn", message: expect.stringContaining("Conflicting: SSO_OIDC_PRESET, SSO_OIDC_ISSUER") });
    expect(JSON.stringify(status)).not.toContain("identity.example.test");
  });

  it("keeps SSO disabled by default", async () => {
    const status = await readSetupStatus(setupStatusEnv(), false);
    expect(status.sso.enabled).toBe(false);
    expect(status.doctor.findings.some(row => row.id === "sso.config")).toBe(false);
  });

  it("reports missing setting names when SSO is requested", async () => {
    const status = await readSetupStatus(setupStatusEnv({ SHIBA_SSO_ENABLED: "1", SSO_OIDC_ISSUER: "https://identity.example.test" }), false);
    expect(status.sso).toMatchObject({ enabled: false,
      configured: ["SSO_OIDC_ISSUER"],
      missing: expect.arrayContaining(["SSO_OIDC_CLIENT_ID", "SSO_OIDC_CLIENT_SECRET"]),
    });
    expect(status.doctor.findings.find(row => row.id === "sso.config")).toMatchObject({
      severity: "warn", message: expect.stringContaining("SSO_OIDC_CLIENT_SECRET"),
    });
  });

  it("reports configured setting names without identity provider values", async () => {
    const configured = {
      SHIBA_SSO_ENABLED: "1", SSO_OIDC_ISSUER: "https://identity.example.test",
      SSO_OIDC_CLIENT_ID: "private-client-id", SSO_OIDC_CLIENT_SECRET: "private-client-secret",
      SSO_ALLOWED_DOMAINS: "example.test",
    };
    const status = await readSetupStatus(setupStatusEnv({ ...configured, BETTER_AUTH_SECRET: authSecret, AGENT_AUDIT: {} as never }), false);
    expect(status.sso).toEqual({ enabled: true,
      configured: ["SSO_OIDC_ISSUER", "SSO_OIDC_CLIENT_ID", "SSO_OIDC_CLIENT_SECRET", "BETTER_AUTH_SECRET", "AGENT_AUDIT"],
      missing: [], conflicting: [],
    });
    expect(JSON.stringify(status)).not.toContain(authSecret);
    expect(status.doctor.findings.find(row => row.id === "sso.config")).toMatchObject({ severity: "ok" });
    for (const name of ["SSO_OIDC_ISSUER", "SSO_OIDC_CLIENT_ID", "SSO_OIDC_CLIENT_SECRET"] as const) {
      expect(JSON.stringify(status)).not.toContain(configured[name]);
    }
  });
});

describe("cacheHealthyProbe", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function probe(results: boolean[]) {
    const run = vi.fn(async () => ({ ok: results.shift() ?? true }));
    return { run, read: cacheHealthyProbe(run, (result) => result.ok) };
  }

  it("reuses a passed check for one minute", async () => {
    const { run, read } = probe([true]);
    const env = {} as Env;
    expect(await read(env)).toEqual({ ok: true });
    vi.advanceTimersByTime(59_999);
    expect(await read(env)).toEqual({ ok: true });
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await read(env);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failed check", async () => {
    const { run, read } = probe([false, true]);
    const env = {} as Env;
    expect(await read(env)).toEqual({ ok: false });
    expect(await read(env)).toEqual({ ok: true });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not share a passed check with another environment", async () => {
    const { run, read } = probe([true, false]);
    await read({} as Env);
    expect(await read({} as Env)).toEqual({ ok: false });
    expect(run).toHaveBeenCalledTimes(2);
  });
});
