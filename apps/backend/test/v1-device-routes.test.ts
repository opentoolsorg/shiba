import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import type { V1Principal } from "../src/v1-auth.js";
import { handleV1 } from "../src/v1-routes.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const SECRET = "device-test-secret-at-least-32-characters";

function kv() {
  const data = new Map<string, string>();
  return {
    get: async (key: string) => data.get(key) ?? null,
    put: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

function fixture() {
  const db = customAgentD1();
  const env = {
    AGENT_AUDIT: db.database,
    AGENT_TOKENS: kv(),
    DEVICE_TOKEN_SECRET: SECRET,
    MODEL_CREDENTIAL_KEY: "ab".repeat(32),
  } as unknown as Env;
  const principal: V1Principal = {
    principal: "owner@example.test",
    orgId: "self-hosted",
    scopes: ["api:read", "api:write", "api:keys:admin"],
  };
  const authorize = async () => principal;
  return { env, authorize };
}

describe("v1 device and notification routes", () => {
  it("returns the exact v1 version document", async () => {
    const { env } = fixture();
    const response = await handleV1(new Request("https://worker.test/api/v1"), env);
    expect(response?.status).toBe(200);
    expect(await response!.json()).toMatchObject({
      ok: true,
      version: "v1",
      openapi: "/api/v1/openapi.json",
    });
  });

  it("dispatches pairing-code creation, public redemption, listing, and revocation over HTTP", async () => {
    const { env, authorize } = fixture();
    const created = await handleV1(
      new Request("https://worker.test/api/v1/devices/pairing-codes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceName: "Owner iPhone", platform: "ios" }),
      }),
      env,
      { authorize },
    );
    expect(created?.status).toBe(200);
    const pairing = (await created!.json()) as { code: string; qrPayload: string };
    expect(pairing.qrPayload).toContain("shiba://pair?code=");

    const redeemed = await handleV1(
      new Request("https://worker.test/api/v1/devices/pair", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: pairing.code, deviceName: "Owner iPhone", platform: "ios" }),
      }),
      env,
    );
    expect(redeemed?.status).toBe(200);
    const credentials = (await redeemed!.json()) as {
      accessToken: string;
      device: { deviceId: string };
    };

    const listed = await handleV1(new Request("https://worker.test/api/v1/devices"), env, {
      authorize,
    });
    expect(listed?.status).toBe(200);
    expect(await listed!.json()).toMatchObject({
      ok: true,
      devices: [{ deviceId: credentials.device.deviceId }],
    });

    const revoked = await handleV1(
      new Request(`https://worker.test/api/v1/devices/${credentials.device.deviceId}/revoke`, {
        method: "POST",
      }),
      env,
      { authorize },
    );
    expect(revoked?.status).toBe(200);
    expect(credentials.accessToken.split(".")).toHaveLength(3);
  });

  it("dispatches exact-thread stream ticket minting over HTTP", async () => {
    const { env, authorize } = fixture();
    const response = await handleV1(
      new Request("https://worker.test/api/v1/threads/t1/stream-tickets", { method: "POST" }),
      env,
      {
        authorize,
        resolveTarget: async () => ({ agentName: "caller", userId: "u1" }),
        getStub: async () => ({ fetch: async () => Response.json({ run: { runId: "t1", status: "running" } }) }),
      },
    );
    expect(response?.status).toBe(200);
    const body = (await response!.json()) as { streamUrl: string };
    expect(new URL(body.streamUrl).pathname).toBe("/api/v1/threads/t1/stream");
  });

  it("dispatches notification endpoint registration and rejects non-public webpush endpoints", async () => {
    const { env, authorize } = fixture();
    const invalid = await handleV1(
      new Request("https://worker.test/api/v1/notifications/endpoints", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel: "webpush",
          endpoint: "https://127.0.0.1/push",
          keys: { auth: "a".repeat(16), p256dh: "b".repeat(32) },
        }),
      }),
      env,
      { authorize },
    );
    expect(invalid?.status).toBe(400);
    const ipv6Mapped = await handleV1(
      new Request("https://worker.test/api/v1/notifications/endpoints", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel: "webpush",
          endpoint: "https://[::ffff:127.0.0.1]/push",
          keys: { auth: "a".repeat(16), p256dh: "b".repeat(32) },
        }),
      }),
      env,
      { authorize },
    );
    expect(ipv6Mapped?.status).toBe(400);

    const valid = await handleV1(
      new Request("https://worker.test/api/v1/notifications/endpoints", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel: "webpush",
          endpoint: "https://fcm.googleapis.com/fcm/send/example",
          keys: { auth: "a".repeat(16), p256dh: "b".repeat(32) },
        }),
      }),
      env,
      { authorize },
    );
    expect(valid?.status).toBe(200);
    const listed = await handleV1(
      new Request("https://worker.test/api/v1/notifications/endpoints"),
      env,
      { authorize },
    );
    expect(((await listed!.json()) as { endpoints: unknown[] }).endpoints).toHaveLength(1);
  });

  it("rejects cross-site browser mutations before auth or dispatch", async () => {
    const { env, authorize } = fixture();
    const response = await handleV1(
      new Request("https://worker.test/api/v1/devices/pairing-codes", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site",
          "content-type": "application/json",
        },
        body: "{}",
      }),
      env,
      { authorize },
    );
    expect(response?.status).toBe(403);
  });
});
