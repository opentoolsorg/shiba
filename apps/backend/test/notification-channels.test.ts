import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import {
  listNotificationEndpoints,
  registerNotificationEndpoint,
  revokeNotificationEndpoint,
} from "../src/notifications/channel-fanout.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

describe("notification endpoint storage", () => {
  it("encrypts endpoint material and returns only redacted previews", async () => {
    const db = customAgentD1();
    const env = { AGENT_AUDIT: db.database, MODEL_CREDENTIAL_KEY: "ab".repeat(32) } as Env;
    const endpoint = "https://push.example.test/subscriptions/secret-endpoint-material";
    const registered = await registerNotificationEndpoint(env, "owner@example.test", {
      channel: "webpush",
      endpoint,
      keys: { auth: "auth-secret-material", p256dh: "p256dh-secret-material" },
    });
    expect(registered.endpoint).not.toContain("secret-endpoint-material");
    expect(registered.endpoint.startsWith("…")).toBe(true);
    const listed = await listNotificationEndpoints(env, "owner@example.test");
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain("secret-endpoint-material");
    expect(JSON.stringify(listed)).not.toContain("auth-secret-material");
    const raw = db.sqlite
      .prepare("SELECT endpoint_cipher,keys_cipher FROM notification_endpoints WHERE endpoint_id=?")
      .get(registered.endpointId) as { endpoint_cipher: string; keys_cipher: string };
    expect(raw.endpoint_cipher).not.toContain(endpoint);
    expect(raw.keys_cipher).not.toContain("auth-secret-material");
    expect(await revokeNotificationEndpoint(env, "owner@example.test", registered.endpointId)).toBe(
      true,
    );
    expect(await listNotificationEndpoints(env, "owner@example.test")).toEqual([]);
  });
});

describe("webpush delivery adapter", () => {
  const vapid = {
    WEBPUSH_VAPID_PUBLIC_KEY:
      "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
    WEBPUSH_VAPID_PRIVATE_KEY: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    WEBPUSH_VAPID_SUBJECT: "mailto:ops@example.test",
  };
  const keys = {
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
    p256dh:
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  };
  const notification = {
    notificationId: "ntf_1",
    kind: "approval-needed" as const,
    userId: "owner@example.test",
    workspaceId: "ws1",
    title: "Approval needed",
    body: "Review the deployment",
    deepLink: "shiba://approvals/a1",
    entityId: "a1",
    createdAt: Date.now(),
  };
  const endpoint = {
    endpointId: "nep_1",
    channel: "webpush" as const,
    endpoint: "https://push.example.test/subscription",
    metadata: {},
    createdAt: Date.now(),
    revokedAt: null,
  };

  it("sends RFC 8291 encrypted content when subscription keys exist", async () => {
    const { notificationChannels } = await import("../src/notifications/channel-fanout.js");
    const requests: { url: string; body: Uint8Array; headers: Headers }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        requests.push({
          url: String(url),
          body: new Uint8Array(init?.body as ArrayBuffer),
          headers: new Headers(init?.headers),
        });
        return new Response(null, { status: 201 });
      }),
    );
    const adapter = notificationChannels(vapid as unknown as Env).find(
      (item) => item.id === "webpush",
    )!;
    expect(await adapter.send(notification, endpoint, keys)).toEqual({ status: "sent" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.headers.get("content-encoding")).toBe("aes128gcm");
    expect(requests[0]!.headers.get("authorization")).toMatch(/^vapid t=.+,k=/);
    expect(requests[0]!.body.length).toBeGreaterThan(100);
    expect(new TextDecoder().decode(requests[0]!.body)).not.toContain("Review the deployment");
    vi.unstubAllGlobals();
  });

  it("keeps legacy keyless endpoints wake-only and marks invalid keys nonretryable", async () => {
    const { notificationChannels } = await import("../src/notifications/channel-fanout.js");
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        bodies.push(init?.body);
        return new Response(null, { status: 201 });
      }),
    );
    const adapter = notificationChannels(vapid as unknown as Env).find(
      (item) => item.id === "webpush",
    )!;
    expect(await adapter.send(notification, endpoint)).toEqual({ status: "sent" });
    expect(bodies).toEqual([undefined]);
    expect(
      await adapter.send(notification, endpoint, { auth: "short", p256dh: keys.p256dh }),
    ).toEqual({
      status: "failed",
      error: "webpush_payload_encryption_failed",
      retryable: false,
    });
    vi.unstubAllGlobals();
  });
});

describe("webpush endpoint admission", () => {
  it.each([
    "https://localhost/push",
    "https://localhost./push",
    "https://service.internal/push",
    "https://printer.local/push",
    "https://127.0.0.1/push",
    "https://2130706433/push",
    "https://[::ffff:127.0.0.1]/push",
    "https://push/push",
  ])("rejects internal or IP-literal endpoint %s", async (endpoint) => {
    const { notificationEndpointInputSchema } = await import("@shiba/shared");
    expect(
      notificationEndpointInputSchema.safeParse({ channel: "webpush", endpoint }).success,
    ).toBe(false);
  });
});

describe("webpush public key discovery", () => {
  it("returns only the configured public VAPID key and fails closed when absent", async () => {
    const { handleNotificationEndpointsV1 } = await import("../src/v1/notification-endpoints.js");
    const makeCtx = (env: Partial<Env>) => {
      const request = new Request("https://worker.test/api/v1/notifications/webpush-key");
      return {
        request,
        url: new URL(request.url),
        env: env as Env,
        forward: vi.fn(),
        principal: { principal: "owner@example.test", orgId: "self-hosted", scopes: ["api:read"] },
      } as never;
    };
    const configured = await handleNotificationEndpointsV1(makeCtx({ WEBPUSH_VAPID_PUBLIC_KEY: "public-only" }));
    expect(configured?.status).toBe(200);
    const body = await configured?.json();
    expect(body).toEqual({ ok: true, publicKey: "public-only" });
    expect(JSON.stringify(body)).not.toContain("private");
    const missing = await handleNotificationEndpointsV1(makeCtx({}));
    expect(missing?.status).toBe(503);
  });
});
