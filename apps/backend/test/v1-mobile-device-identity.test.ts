import { describe, expect, it, vi } from "vitest";
import {
  deviceIdentityHeaders,
  stripDeviceIdentityHeaders,
  verifyDeviceIdentityHeaders,
} from "../src/device-identity.js";
import type { Env } from "../src/env.js";
import type { V1Context } from "../src/v1/context.js";

const captured: Request[] = [];
vi.mock("../src/approvals-routes.js", () => ({
  handleApprovals: async (request: Request) => {
    captured.push(request);
    return Response.json({ approvals: [], decided: [] });
  },
}));

import { handleMobileV1 } from "../src/v1/mobile.js";

describe("mobile facade device identity propagation", () => {
  it("removes the device bearer and propagates a signed short-lived internal identity", async () => {
    const env = { DEVICE_TOKEN_SECRET: "device-test-secret-at-least-32-characters" } as Env;
    const request = new Request("https://worker.test/api/v1/approvals", {
      headers: { authorization: "Bearer device.jwt.token" },
    });
    const ctx: V1Context = {
      request,
      url: new URL(request.url),
      env,
      forward: vi.fn(),
      principal: {
        principal: "owner@example.test",
        orgId: "self-hosted",
        scopes: ["api:read"],
        device: { deviceId: "dev_1" },
      },
    };
    const response = await handleMobileV1(ctx);
    expect(response?.status).toBe(200);
    const rewritten = captured.at(-1)!;
    expect(rewritten.headers.get("authorization")).toBeNull();
    expect(await verifyDeviceIdentityHeaders(rewritten, env)).toEqual({
      userId: "owner@example.test",
      deviceId: "dev_1",
    });
  });
});

describe("device identity propagation guard", () => {
  const env = { DEVICE_TOKEN_SECRET: "device-test-secret-at-least-32-characters" } as Env;

  it("strips client-supplied internal identity headers and rejects tampered or expired propagation", async () => {
    const forged = new Request("https://worker.test/api/approvals", {
      headers: {
        "x-shiba-device-user": "victim@example.test",
        "x-shiba-device-id": "dev_forge",
        "x-shiba-device-ts": String(Date.now()),
        "x-shiba-device-sig": "0".repeat(64),
      },
    });
    const stripped = stripDeviceIdentityHeaders(forged);
    expect(stripped.headers.get("x-shiba-device-user")).toBeNull();
    expect(await verifyDeviceIdentityHeaders(stripped, env)).toBeNull();

    const now = Date.now();
    const headers = await deviceIdentityHeaders(env, {
      userId: "owner@example.test",
      deviceId: "dev_1",
      now,
    });
    const valid = new Request("https://worker.test/api/approvals", { headers });
    expect(await verifyDeviceIdentityHeaders(valid, env, now)).toEqual({
      userId: "owner@example.test",
      deviceId: "dev_1",
    });
    expect(await verifyDeviceIdentityHeaders(valid, env, now + 61_000)).toBeNull();
    const tampered = new Request("https://worker.test/api/approvals", {
      headers: { ...headers, "x-shiba-device-user": "other@example.test" },
    });
    expect(await verifyDeviceIdentityHeaders(tampered, env, now)).toBeNull();
  });
});
