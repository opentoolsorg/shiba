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
    // A lost response/concurrent retry inside the short grace is not a replay.
    const retried = await refreshDeviceToken(e, redeemed.refreshToken);
    expect(retried.refreshToken).not.toBe(redeemed.refreshToken);
    // After the grace, the same predecessor is a replay signal and revokes the device.
    await expect(refreshDeviceToken(e, redeemed.refreshToken, Date.now() + 31_000)).rejects.toMatchObject({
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
