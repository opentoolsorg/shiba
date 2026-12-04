import { afterEach, describe, expect, it, vi } from "vitest";
import {
  credentialsNeedRefresh,
  devicePlatformFromOs,
  normalizeBaseUrl,
  pairingCodeFromDeepLink,
  pairingCodeFromInput,
  parseStoredCredentials,
} from "../src/device/credentials";

describe("mobile device credentials", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes deployment origins and requires HTTPS outside loopback development", () => {
    vi.stubGlobal("__DEV__", true);
    expect(normalizeBaseUrl(" shiba.example.com/ ")).toBe("https://shiba.example.com");
    expect(normalizeBaseUrl("https://shiba.example.com")).toBe("https://shiba.example.com");
    expect(normalizeBaseUrl("http://localhost:8788")).toBe("http://localhost:8788");
    expect(normalizeBaseUrl("http://10.0.2.2:8788")).toBe("http://10.0.2.2:8788");
    expect(() => normalizeBaseUrl("http://shiba.example.com")).toThrow(/HTTPS/);
    expect(() => normalizeBaseUrl("https://user:pass@shiba.example.com")).toThrow(/credentials/);
    expect(() => normalizeBaseUrl("https://shiba.example.com/api/v1")).toThrow(/without a path/);
  });

  it("rejects loopback and emulator-host HTTP in release builds", () => {
    vi.stubGlobal("__DEV__", false);
    expect(() => normalizeBaseUrl("http://10.0.2.2:8788")).toThrow(/HTTPS/);
    expect(() => normalizeBaseUrl("http://localhost:8788")).toThrow(/HTTPS/);
  });

  it("parses raw codes and the canonical shiba pairing deep link", () => {
    expect(pairingCodeFromDeepLink("shiba://pair?code=abcd2345")).toBe("ABCD2345");
    expect(pairingCodeFromInput("shiba://pair?code=abcd2345")).toBe("ABCD2345");
    expect(pairingCodeFromInput(" abcd2345 ")).toBe("ABCD2345");
    expect(pairingCodeFromDeepLink("https://example.com/pair?code=abcd2345")).toBeNull();
    expect(pairingCodeFromDeepLink("shiba://other?code=abcd2345")).toBeNull();
    expect(() => pairingCodeFromInput("too short")).toThrow(/pairing code/);
  });

  it("maps native platforms without widening the wire enum", () => {
    expect(devicePlatformFromOs("ios")).toBe("ios");
    expect(devicePlatformFromOs("android")).toBe("android");
    expect(devicePlatformFromOs("macos")).toBe("desktop");
    expect(devicePlatformFromOs("visionos")).toBe("unknown");
  });

  it("refreshes inside the expiry skew and validates stored credential shape", () => {
    expect(credentialsNeedRefresh({ accessTokenExpiresAt: 10_000 }, 9_000, 1_500)).toBe(true);
    expect(credentialsNeedRefresh({ accessTokenExpiresAt: 10_000 }, 8_000, 1_500)).toBe(false);
    expect(parseStoredCredentials('{"version":1,"baseUrl":"https://shiba.example.com"}')).toBeNull();
    expect(
      parseStoredCredentials(
        JSON.stringify({
          version: 1,
          baseUrl: "http://shiba.example.com",
          device: { deviceId: "dev", name: "Phone", platform: "ios", createdAt: 1, lastSeenAt: 1, revokedAt: null },
          refreshToken: "shdr_valid_length_refresh_token",
          accessToken: "valid_length_access_token_value",
          accessTokenExpiresAt: 2_000,
          refreshTokenExpiresAt: 3_000,
        }),
      ),
    ).toBeNull();
  });
});
