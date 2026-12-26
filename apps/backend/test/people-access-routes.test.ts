import { describe, expect, it } from "vitest";
import { createPairingCode, redeemPairingCode, refreshDeviceToken, verifyDeviceAccessToken } from "../src/device-auth.js";
import type { Env } from "../src/env.js";
import { activeMcpGrantForClient, upsertOAuthMcpGrant } from "../src/mcp-grants.js";
import { handlePeopleAccess } from "../src/people-access-routes.js";
import { externalMcpD1 } from "./fixtures/external-mcp-schema.js";

const PATH = "/api/admin/people-access";
const left = "left@example.test";
const stays = "stays@example.test";

function call(env: Env, path = "", method = "GET", options: { host?: string; origin?: string } = {}) {
  const host = options.host ?? "http://localhost";
  return handlePeopleAccess(new Request(`${host}${PATH}${path}`, { method, headers: { Origin: options.origin ?? host } }), env) as Promise<Response>;
}

async function fixture() {
  const { database, sqlite } = externalMcpD1();
  const env = { AGENT_AUDIT: database, DEVICE_TOKEN_SECRET: "device-test-secret-at-least-32-characters" } as Env;
  const pair = async (userId: string) => {
    const { code } = await createPairingCode(env, { userId });
    return redeemPairingCode(env, { code, deviceName: `Phone of ${userId}`, platform: "ios" });
  };
  const connect = (userId: string) => upsertOAuthMcpGrant(env, { userId, clientId: "shc_test", clientName: "Inspector" });
  return {
    env, sqlite,
    phones: { left: await pair(left), stays: await pair(stays) },
    apps: { left: await connect(left), stays: await connect(stays) },
  };
}

describe("operator list of phones and connected apps", () => {
  it("refuses a person who is not an operator, and a request from another site", async () => {
    const { env, phones } = await fixture();
    const path = `/devices/${phones.left.device.deviceId}`;
    expect((await call(env, "", "GET", { host: "https://worker.test" })).status).toBe(403);
    expect((await call(env, path, "DELETE", { host: "https://worker.test" })).status).toBe(403);
    expect((await call(env, path, "DELETE", { origin: "https://evil.test" })).status).toBe(403);
    expect(await verifyDeviceAccessToken(env, phones.left.accessToken)).not.toBeNull();
  });

  it("lists every person's phones and apps without a token or a hash", async () => {
    const { env } = await fixture();
    const body = await (await call(env)).json() as Record<"devices" | "apps", { userId: string }[]>;
    expect(body.devices.map((item) => item.userId)).toEqual([left, stays]);
    expect(body.apps.map((item) => item.userId)).toEqual([left, stays]);
    expect(Object.keys({ ...body.devices[0], ...body.apps[0] }).sort()).toEqual(["detail", "id", "lastUsedAt", "name", "userId"]);
  });

  it("ends a phone at once, and leaves the other person alone", async () => {
    const { env, sqlite, phones } = await fixture();
    const path = `/devices/${phones.left.device.deviceId}`;
    expect((await call(env, path, "DELETE")).status).toBe(200);
    expect(await verifyDeviceAccessToken(env, phones.left.accessToken)).toBeNull();
    await expect(refreshDeviceToken(env, phones.left.refreshToken)).rejects.toMatchObject({ status: 401 });
    expect(await verifyDeviceAccessToken(env, phones.stays.accessToken)).not.toBeNull();
    expect((await call(env, path, "DELETE")).status).toBe(404);
    expect(sqlite.prepare("SELECT revoked_reason FROM mobile_devices WHERE user_id=?").get(left)).toEqual({ revoked_reason: "operator_revoked" });
    expect(sqlite.prepare("SELECT tool, detail FROM audit_log WHERE tool LIKE 'admin.%'").all()).toEqual([{ tool: "admin.device.revoke", detail: `owner=${left}` }]);
  });

  it("ends a connected app, and leaves the same app of the other person alone", async () => {
    const { env, apps } = await fixture();
    expect((await call(env, `/apps/${apps.left.id}`, "DELETE")).status).toBe(200);
    expect(await activeMcpGrantForClient(env, { userId: left, clientId: "shc_test" })).toBeNull();
    expect(await activeMcpGrantForClient(env, { userId: stays, clientId: "shc_test" })).not.toBeNull();
    expect((await call(env, `/apps/${apps.left.id}`, "DELETE")).status).toBe(404);
  });
});
