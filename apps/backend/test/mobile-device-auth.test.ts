import { describe, expect, it } from "vitest";
import {
  createPairingCode,
  redeemPairingCode,
  refreshDeviceToken,
  revokeDevice,
} from "../src/device-auth.js";
import type { Env } from "../src/env.js";
import { authorizeV1Request } from "../src/v1-auth.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const SECRET = "device-test-secret-at-least-32-characters";

function env() {
  const db = customAgentD1();
  return {
    env: { AGENT_AUDIT: db.database, DEVICE_TOKEN_SECRET: SECRET } as Env,
    sqlite: db.sqlite,
  };
}

describe("mobile paired-device auth", () => {
  it("redeems a single-use code into revocable JWT and rotating refresh credentials", async () => {
    const { env: e } = env();
    const pairing = await createPairingCode(e, {
      userId: "Owner@Example.test",
      deviceName: "Owner iPhone",
      platform: "ios",
    });
    const redeemed = await redeemPairingCode(e, {
      code: pairing.code,
      deviceName: "Owner iPhone",
      platform: "ios",
    });
    expect(redeemed.device.name).toBe("Owner iPhone");
    expect(redeemed.accessToken.split(".")).toHaveLength(3);
    await expect(
      redeemPairingCode(e, { code: pairing.code, deviceName: "Again", platform: "ios" }),
    ).rejects.toMatchObject({ status: 401 });

    const principal = await authorizeV1Request(
      new Request("https://worker.test/api/v1/devices/me", {
        headers: { authorization: `Bearer ${redeemed.accessToken}` },
      }),
      e,
    );
    expect(principal).toMatchObject({
      principal: "owner@example.test",
      device: { deviceId: redeemed.device.deviceId },
    });

    const rotated = await refreshDeviceToken(e, redeemed.refreshToken);
    expect(rotated.refreshToken).not.toBe(redeemed.refreshToken);
    // Refresh tokens are single-use: predecessor reuse never mints an
    // independent credential family; it is replay evidence and revokes the device.
    await expect(refreshDeviceToken(e, redeemed.refreshToken)).rejects.toMatchObject({
      status: 401,
      message: expect.stringContaining("replay"),
    });

    const replayedPrincipal = await authorizeV1Request(
      new Request("https://worker.test/api/v1/devices/me", {
        headers: { authorization: `Bearer ${rotated.accessToken}` },
      }),
      e,
    );
    expect(replayedPrincipal).toBeNull();
  });

  it("still sees a replay days after the token was used", async () => {
    const { env: e } = env();
    const day = 24 * 60 * 60_000, start = Date.now();
    const pairing = await createPairingCode(e, { userId: "owner@example.test", platform: "ios" });
    const paired = await redeemPairingCode(e, { code: pairing.code, deviceName: "Phone", platform: "ios" }, start);
    const second = await refreshDeviceToken(e, paired.refreshToken, start);
    const third = await refreshDeviceToken(e, second.refreshToken, start + 2 * day);
    await expect(refreshDeviceToken(e, paired.refreshToken, start + 3 * day)).rejects.toMatchObject({
      message: expect.stringContaining("replay"),
    });
    await expect(refreshDeviceToken(e, third.refreshToken, start + 3 * day)).rejects.toMatchObject({ status: 401 });
  });

  it("revocation invalidates future access tokens", async () => {
    const { env: e } = env();
    const pairing = await createPairingCode(e, {
      userId: "owner@example.test",
      platform: "android",
    });
    const redeemed = await redeemPairingCode(e, {
      code: pairing.code,
      deviceName: "Pixel",
      platform: "android",
    });
    expect(await revokeDevice(e, "owner@example.test", redeemed.device.deviceId)).toBe(true);
    const principal = await authorizeV1Request(
      new Request("https://worker.test/api/v1/devices/me", {
        headers: { authorization: `Bearer ${redeemed.accessToken}` },
      }),
      e,
    );
    expect(principal).toBeNull();
  });

  it("keeps device bearer auth independent of dashboard session fallback", async () => {
    const { env: e } = env();
    // Self-hosted loopback deployments may still authorize a dashboard principal;
    // device assertions here prove a bearer never inherits that fallback identity.
    const unauthenticated = await authorizeV1Request(
      new Request("https://worker.test/api/v1/devices"),
      e,
    );
    expect(unauthenticated?.device).toBeUndefined();
    const malformedJwt = await authorizeV1Request(
      new Request("https://worker.test/api/v1/devices", {
        headers: { authorization: "Bearer aaa.bbb.ccc" },
      }),
      e,
    );
    expect(malformedJwt).toBeNull();
  });
});

describe("mobile paired-device token hardening", () => {
  it("stores only hashes and grants no API-key administration scope", async () => {
    const { env: e, sqlite } = env();
    const pairing = await createPairingCode(e, { userId: "owner@example.test", platform: "ios" });
    const redeemed = await redeemPairingCode(e, {
      code: pairing.code,
      deviceName: "Phone",
      platform: "ios",
    });
    const rows = sqlite.prepare("SELECT * FROM device_pairing_codes").all() as Record<
      string,
      unknown
    >[];
    const refreshRows = sqlite.prepare("SELECT * FROM device_refresh_tokens").all() as Record<
      string,
      unknown
    >[];
    expect(JSON.stringify(rows)).not.toContain(pairing.code);
    expect(JSON.stringify(refreshRows)).not.toContain(redeemed.refreshToken);
    const principal = await authorizeV1Request(
      new Request("https://worker.test/api/v1/devices", {
        headers: { authorization: `Bearer ${redeemed.accessToken}` },
      }),
      e,
    );
    expect(principal?.scopes).toEqual(["api:read", "api:write"]);
    expect(principal?.scopes).not.toContain("api:keys:admin");
  });

  it("rejects pairing codes at expiry and malformed tampered access tokens", async () => {
    const { env: e } = env();
    const pairing = await createPairingCode(e, { userId: "owner@example.test", platform: "ios" });
    await expect(
      redeemPairingCode(
        e,
        { code: pairing.code, deviceName: "Phone", platform: "ios" },
        pairing.expiresAt,
      ),
    ).rejects.toMatchObject({ status: 401 });
    const validPairing = await createPairingCode(e, {
      userId: "owner@example.test",
      platform: "ios",
    });
    const redeemed = await redeemPairingCode(e, {
      code: validPairing.code,
      deviceName: "Phone",
      platform: "ios",
    });
    const [head, payload, sig] = redeemed.accessToken.split(".");
    const tamperedPayload = Buffer.from(JSON.stringify({ sub: "attacker@example.test" })).toString(
      "base64url",
    );
    const principal = await authorizeV1Request(
      new Request("https://worker.test/api/v1/devices", {
        headers: { authorization: `Bearer ${head}.${tamperedPayload}.${sig}` },
      }),
      e,
    );
    expect(principal).toBeNull();
  });
});
