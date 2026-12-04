import {
  devicePairingRedeemResponseSchema,
  deviceRefreshResponseSchema,
  deviceSchema,
  type DevicePlatform,
} from "@shiba/shared";
import { z } from "zod";

export const storedDeviceCredentialsSchema = z
  .object({
    version: z.literal(1),
    baseUrl: z.url(),
    device: deviceSchema,
    refreshToken: z.string().min(24).max(512),
    accessToken: z.string().min(24),
    accessTokenExpiresAt: z.number().int().positive(),
    refreshTokenExpiresAt: z.number().int().positive(),
  })
  .strict();

export type StoredDeviceCredentials = z.infer<typeof storedDeviceCredentialsSchema>;
export type DeviceTokenResponse =
  | z.infer<typeof devicePairingRedeemResponseSchema>
  | z.infer<typeof deviceRefreshResponseSchema>;

declare const __DEV__: boolean | undefined;

function isDevBuild(): boolean {
  return typeof __DEV__ !== "undefined" && __DEV__ === true;
}

/** Plain HTTP is a development-only escape hatch: 10.0.2.2 is a LAN address on a real device. */
function loopbackHttpAllowed(url: URL): boolean {
  if (!isDevBuild()) return false;
  const host = url.hostname.toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "10.0.2.2"
  );
}

/** Normalize the Worker origin accepted by @shiba/sdk. Production deployments must use HTTPS. */
export function normalizeBaseUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Enter the Shiba deployment URL.");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error("The Shiba deployment URL is not valid.");
  }
  if (url.username || url.password) throw new Error("Do not put credentials in the deployment URL.");
  if (url.search || url.hash) throw new Error("Enter only the deployment origin, without query text.");
  if (url.pathname !== "/") throw new Error("Enter only the deployment origin, without a path.");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopbackHttpAllowed(url))) {
    throw new Error("Use HTTPS for a Shiba deployment. HTTP is allowed only for local development.");
  }
  return url.origin;
}

/** Parse the credential-free pairing deep link emitted as qrPayload by the v1 pairing-code route. */
export function pairingCodeFromDeepLink(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "shiba:" || url.hostname !== "pair") return null;
  const code = url.searchParams.get("code")?.trim() ?? "";
  return validPairingCode(code);
}

function validPairingCode(code: string): string | null {
  return /^[^\s]{8,64}$/.test(code) ? code.toUpperCase() : null;
}

/** Accept either the raw single-use code or a pasted shiba://pair link. */
export function pairingCodeFromInput(input: string): string {
  const trimmed = input.trim();
  const fromLink = trimmed.toLowerCase().startsWith("shiba://")
    ? pairingCodeFromDeepLink(trimmed)
    : null;
  const code = fromLink ?? validPairingCode(trimmed);
  if (!code) throw new Error("Enter the single-use pairing code or paste its shiba://pair link.");
  return code;
}

export function devicePlatformFromOs(os: string): DevicePlatform {
  if (os === "ios" || os === "android" || os === "web") return os;
  if (os === "macos" || os === "windows") return "desktop";
  return "unknown";
}

export function credentialsNeedRefresh(
  credentials: Pick<StoredDeviceCredentials, "accessTokenExpiresAt">,
  now: number,
  skewMs = 30_000,
): boolean {
  return credentials.accessTokenExpiresAt <= now + skewMs;
}

export function parsePairingResponse(value: unknown): z.infer<typeof devicePairingRedeemResponseSchema> {
  return devicePairingRedeemResponseSchema.parse(value);
}

export function parseRefreshResponse(value: unknown): z.infer<typeof deviceRefreshResponseSchema> {
  return deviceRefreshResponseSchema.parse(value);
}

export function storedCredentialsFromTokenResponse(
  baseUrl: string,
  response: DeviceTokenResponse,
): StoredDeviceCredentials {
  return {
    version: 1,
    baseUrl,
    device: response.device,
    refreshToken: response.refreshToken,
    accessToken: response.accessToken,
    accessTokenExpiresAt: response.accessTokenExpiresAt,
    refreshTokenExpiresAt: response.refreshTokenExpiresAt,
  };
}

export function parseStoredCredentials(value: string): StoredDeviceCredentials | null {
  try {
    const parsed = storedDeviceCredentialsSchema.parse(JSON.parse(value));
    return normalizeBaseUrl(parsed.baseUrl) === parsed.baseUrl ? parsed : null;
  } catch {
    return null;
  }
}
