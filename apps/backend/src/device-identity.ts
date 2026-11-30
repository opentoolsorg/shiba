import type { Env } from "./env.js";

/** Internal, short-lived propagation of an already verified paired-device identity inside one Worker request. */

export const DEVICE_USER_HEADER = "x-shiba-device-user";
export const DEVICE_ID_HEADER = "x-shiba-device-id";
export const DEVICE_TS_HEADER = "x-shiba-device-ts";
export const DEVICE_SIG_HEADER = "x-shiba-device-sig";

const encoder = new TextEncoder();
const MAX_AGE_MS = 60_000;

function secret(
  env: Pick<Env, "DEVICE_TOKEN_SECRET" | "BETTER_AUTH_SECRET" | "INTERNAL_SIGNING_KEY">,
): string | null {
  const value =
    env.DEVICE_TOKEN_SECRET?.trim() ||
    env.BETTER_AUTH_SECRET?.trim() ||
    env.INTERNAL_SIGNING_KEY?.trim() ||
    "";
  return value.length >= 32 ? value : null;
}

function canonical(userId: string, deviceId: string, timestamp: string): string {
  return ["shiba/device-identity/v1", userId, deviceId, timestamp].join("\n");
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function key(
  env: Pick<Env, "DEVICE_TOKEN_SECRET" | "BETTER_AUTH_SECRET" | "INTERNAL_SIGNING_KEY">,
  usage: KeyUsage,
): Promise<CryptoKey | null> {
  const value = secret(env);
  if (!value) return null;
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(value),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

export async function deviceIdentityHeaders(
  env: Pick<Env, "DEVICE_TOKEN_SECRET" | "BETTER_AUTH_SECRET" | "INTERNAL_SIGNING_KEY">,
  input: { userId: string; deviceId: string; now?: number },
): Promise<Record<string, string>> {
  const timestamp = String(input.now ?? Date.now());
  const signingKey = await key(env, "sign");
  if (!signingKey) throw new Error("Device identity propagation is not configured.");
  const signature = hex(
    await crypto.subtle.sign(
      "HMAC",
      signingKey,
      encoder.encode(canonical(input.userId, input.deviceId, timestamp)),
    ),
  );
  return {
    [DEVICE_USER_HEADER]: input.userId,
    [DEVICE_ID_HEADER]: input.deviceId,
    [DEVICE_TS_HEADER]: timestamp,
    [DEVICE_SIG_HEADER]: signature,
  };
}

export async function verifyDeviceIdentityHeaders(
  request: Request,
  env: Pick<Env, "DEVICE_TOKEN_SECRET" | "BETTER_AUTH_SECRET" | "INTERNAL_SIGNING_KEY">,
  now = Date.now(),
): Promise<{ userId: string; deviceId: string } | null> {
  const userId = request.headers.get(DEVICE_USER_HEADER)?.trim().toLowerCase() ?? "";
  const deviceId = request.headers.get(DEVICE_ID_HEADER)?.trim() ?? "";
  const timestamp = request.headers.get(DEVICE_TS_HEADER) ?? "";
  const signature = request.headers.get(DEVICE_SIG_HEADER) ?? "";
  if (!userId || !deviceId || !/^\d+$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature))
    return null;
  const age = Math.abs(now - Number(timestamp));
  if (!Number.isFinite(age) || age > MAX_AGE_MS) return null;
  const verifyKey = await key(env, "verify");
  if (!verifyKey) return null;
  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  const valid = await crypto.subtle.verify(
    "HMAC",
    verifyKey,
    bytes,
    encoder.encode(canonical(userId, deviceId, timestamp)),
  );
  return valid ? { userId, deviceId } : null;
}

export function stripDeviceIdentityHeaders(request: Request): Request {
  if (
    !request.headers.has(DEVICE_USER_HEADER) &&
    !request.headers.has(DEVICE_ID_HEADER) &&
    !request.headers.has(DEVICE_TS_HEADER) &&
    !request.headers.has(DEVICE_SIG_HEADER)
  )
    return request;
  const headers = new Headers(request.headers);
  headers.delete(DEVICE_USER_HEADER);
  headers.delete(DEVICE_ID_HEADER);
  headers.delete(DEVICE_TS_HEADER);
  headers.delete(DEVICE_SIG_HEADER);
  return new Request(request, { headers });
}
