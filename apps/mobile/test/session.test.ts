import { describe, expect, it } from "vitest";
import type { StoredDeviceCredentials } from "../src/device/credentials";
import { DeviceSessionRevokedError, MobileDeviceSession, redeemPairingCode } from "../src/device/session";
import type { DeviceCredentialStore } from "../src/device/store";

const device = {
  deviceId: "dev_test",
  name: "Test phone",
  platform: "ios" as const,
  createdAt: 1_000,
  lastSeenAt: 1_000,
  revokedAt: null,
};

function tokenResponse(accessToken: string, refreshToken: string, expiresAt = 60_000) {
  return {
    ok: true,
    device,
    refreshToken,
    accessToken,
    accessTokenExpiresAt: expiresAt,
    refreshTokenExpiresAt: 90_000,
  };
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function credentials(overrides: Partial<StoredDeviceCredentials> = {}): StoredDeviceCredentials {
  return {
    version: 1,
    baseUrl: "https://shiba.example.com",
    device,
    refreshToken: "shdr_old_refresh_token_value",
    accessToken: "old_access_token_value",
    accessTokenExpiresAt: 60_000,
    refreshTokenExpiresAt: 90_000,
    ...overrides,
  };
}

class MemoryStore implements DeviceCredentialStore {
  value: StoredDeviceCredentials | null = null;
  writes = 0;
  clears = 0;
  async read() { return this.value; }
  async write(credentials: StoredDeviceCredentials) { this.value = credentials; this.writes += 1; }
  async clear() { this.value = null; this.clears += 1; }
}

describe("mobile device session", () => {
  it("redeems a pairing code through the existing v1 endpoint", async () => {
    const requests: { url: string; body: unknown }[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      return json(tokenResponse("access", "shdr_new_refresh_token_value"));
    };
    const result = await redeemPairingCode({
      baseUrl: "shiba.example.com",
      pairingInput: "shiba://pair?code=abcd2345",
      deviceName: "Prince iPhone",
      platform: "ios",
      fetch: fetchImpl as typeof fetch,
    });
    expect(requests[0]?.url).toBe("https://shiba.example.com/api/v1/devices/pair");
    expect(requests[0]?.body).toEqual({ code: "ABCD2345", deviceName: "Prince iPhone", platform: "ios" });
    expect(result.baseUrl).toBe("https://shiba.example.com");
    expect(result.refreshToken).toBe("shdr_new_refresh_token_value");
  });


  it("rejects a malformed pairing input before any network call", async () => {
    let calls = 0;
    await expect(
      redeemPairingCode({
        baseUrl: "shiba.example.com",
        pairingInput: "bad code",
        deviceName: "Prince iPhone",
        platform: "ios",
        fetch: (async () => { calls += 1; return json({}); }) as typeof fetch,
      }),
    ).rejects.toThrow(/pairing code/);
    expect(calls).toBe(0);
  });

  it("shares one in-flight refresh across concurrent authenticated calls", async () => {
    let refreshCalls = 0;
    const authorization: string[] = [];
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve; });
    const store = new MemoryStore();
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/devices/refresh")) {
        refreshCalls += 1;
        await refreshGate;
        return json(tokenResponse("fresh_access_token_value", "shdr_rotated_refresh_token"));
      }
      authorization.push(String(new Headers(init?.headers).get("authorization")));
      return json({ ok: true });
    };
    const session = new MobileDeviceSession({
      credentials: credentials({ accessTokenExpiresAt: 10_000 }),
      store,
      fetch: fetchImpl as typeof fetch,
    });
    const pending = Promise.all([session.client.devices.me(), session.client.devices.me()]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshCalls).toBe(1);
    releaseRefresh();
    await pending;
    expect(refreshCalls).toBe(1);
    expect(store.writes).toBe(1);
    expect(store.value?.refreshToken).toBe("shdr_rotated_refresh_token");
    expect(authorization).toEqual(["Bearer fresh_access_token_value", "Bearer fresh_access_token_value"]);
  });

  it("clears local credentials when refresh proves the device was revoked", async () => {
    const store = new MemoryStore();
    const fetchImpl = async () => json({ error: "revoked" }, 401);
    const session = new MobileDeviceSession({
      credentials: credentials({ accessTokenExpiresAt: 10_000 }),
      store,
      fetch: fetchImpl as typeof fetch,
    });
    let revoked = 0;
    const observed = new MobileDeviceSession({
      credentials: credentials({ accessTokenExpiresAt: 10_000 }),
      store,
      fetch: fetchImpl as typeof fetch,
      onRevoked: () => { revoked += 1; },
    });
    await expect(session.ensureFresh(20_000)).rejects.toBeInstanceOf(DeviceSessionRevokedError);
    await expect(observed.ensureFresh(20_000)).rejects.toBeInstanceOf(DeviceSessionRevokedError);
    expect(store.clears).toBe(2);
    expect(revoked).toBe(1);
  });

  it("treats an already revoked device as a successful reverse action", async () => {
    const store = new MemoryStore();
    const fetchImpl = async () => json({ error: "revoked" }, 401);
    const session = new MobileDeviceSession({
      credentials: credentials({ accessTokenExpiresAt: 10_000 }),
      store,
      fetch: fetchImpl as typeof fetch,
    });
    await session.revokeAndForget();
    expect(store.clears).toBeGreaterThanOrEqual(1);
    expect(store.value).toBeNull();
  });

});
