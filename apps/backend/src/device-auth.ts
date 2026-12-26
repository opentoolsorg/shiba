import {
  type DevicePlatform,
  deviceAccessTokenAudience,
  deviceAccessTokenIssuer,
  deviceAccessTokenPrefix,
  devicePairingRedeemRequestSchema,
  deviceRefreshTokenPrefix,
  deviceSchema,
  type ShibaDevice,
} from "@shiba/shared";
import { jwtVerify, SignJWT } from "jose";
import type { Env } from "./env.js";

const encoder = new TextEncoder();
const ACCESS_TTL_MS = 10 * 60_000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
const PAIRING_TTL_MS = 10 * 60_000;
const REFRESH_GRACE_MS = 30_000;

type StoreEnv = Pick<
  Env,
  "AGENT_AUDIT" | "BETTER_AUTH_SECRET" | "DEVICE_TOKEN_SECRET" | "INTERNAL_SIGNING_KEY"
>;

export class DeviceAuthError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "DeviceAuthError";
  }
}

function normalizeUser(userId: string): string {
  return userId.trim().toLowerCase();
}

function randomToken(prefix: string, bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return (
    prefix +
    btoa(String.fromCharCode(...raw))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "")
  );
}

function pairingCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
}

async function sha256(value: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function signingSecret(env: StoreEnv): Uint8Array {
  const secret =
    env.DEVICE_TOKEN_SECRET?.trim() ||
    env.BETTER_AUTH_SECRET?.trim() ||
    env.INTERNAL_SIGNING_KEY?.trim() ||
    "";
  if (secret.length < 32)
    throw new DeviceAuthError("Device authentication is not configured.", 503);
  return encoder.encode(secret);
}

type StoredDevice = ShibaDevice & { userId: string };

function rowDevice(row: Record<string, unknown>): StoredDevice {
  const device = deviceSchema.parse({
    deviceId: String(row.device_id),
    name: String(row.name),
    platform: String(row.platform),
    createdAt: Number(row.created_at),
    lastSeenAt: row.last_seen_at == null ? null : Number(row.last_seen_at),
    revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
  });
  return { ...device, userId: String(row.user_id) };
}

async function getDevice(env: StoreEnv, deviceId: string): Promise<StoredDevice | null> {
  const row = await env.AGENT_AUDIT.prepare("SELECT * FROM mobile_devices WHERE device_id=?")
    .bind(deviceId)
    .first<Record<string, unknown>>();
  return row ? rowDevice(row) : null;
}

async function issueAccess(
  env: StoreEnv,
  device: ShibaDevice,
  userId: string,
  now: number,
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = now + ACCESS_TTL_MS;
  const token = await new SignJWT({ device_id: device.deviceId, platform: device.platform })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(deviceAccessTokenIssuer)
    .setAudience(deviceAccessTokenAudience)
    .setSubject(userId)
    .setJti(`${deviceAccessTokenPrefix}${crypto.randomUUID()}`)
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .sign(signingSecret(env));
  return { token, expiresAt };
}

async function issueRefresh(
  env: StoreEnv,
  deviceId: string,
  now: number,
): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken(deviceRefreshTokenPrefix);
  const expiresAt = now + REFRESH_TTL_MS;
  await env.AGENT_AUDIT.prepare(
    "INSERT INTO device_refresh_tokens(token_hash,device_id,created_at,expires_at) VALUES(?,?,?,?)",
  )
    .bind(await sha256(token), deviceId, now, expiresAt)
    .run();
  return { token, expiresAt };
}

async function tokenResponse(env: StoreEnv, device: ShibaDevice, userId: string, now: number) {
  const access = await issueAccess(env, device, userId, now);
  const refresh = await issueRefresh(env, device.deviceId, now);
  return {
    ok: true as const,
    device,
    refreshToken: refresh.token,
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt,
    refreshTokenExpiresAt: refresh.expiresAt,
  };
}

export async function createPairingCode(
  env: StoreEnv,
  input: { userId: string; deviceName?: string; platform?: DevicePlatform; now?: number },
) {
  if (!env.AGENT_AUDIT) throw new DeviceAuthError("Device auth storage is unavailable.", 503);
  const now = input.now ?? Date.now();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = pairingCode();
    const pairingId = `pair_${crypto.randomUUID()}`;
    try {
      await env.AGENT_AUDIT.prepare(
        "INSERT INTO device_pairing_codes(code_hash,pairing_id,user_id,device_name,platform,created_at,expires_at) VALUES(?,?,?,?,?,?,?)",
      )
        .bind(
          await sha256(code),
          pairingId,
          normalizeUser(input.userId),
          input.deviceName ?? null,
          input.platform ?? "unknown",
          now,
          now + PAIRING_TTL_MS,
        )
        .run();
      return { pairingId, code, expiresAt: now + PAIRING_TTL_MS };
    } catch (error) {
      if (attempt === 4) throw error;
    }
  }
  throw new DeviceAuthError("Could not allocate a pairing code.", 503);
}

export async function redeemPairingCode(env: StoreEnv, rawInput: unknown, now = Date.now()) {
  if (!env.AGENT_AUDIT) throw new DeviceAuthError("Device auth storage is unavailable.", 503);
  const input = devicePairingRedeemRequestSchema.parse(rawInput);
  const hash = await sha256(input.code.trim().toUpperCase());
  const claimed = await env.AGENT_AUDIT.prepare(
    "UPDATE device_pairing_codes SET claimed_at=? WHERE code_hash=? AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at>?",
  )
    .bind(now, hash, now)
    .run();
  if (Number(claimed.meta?.changes ?? 0) !== 1)
    throw new DeviceAuthError("Pairing code is invalid, expired, or already used.", 401);
  const row = await env.AGENT_AUDIT.prepare("SELECT * FROM device_pairing_codes WHERE code_hash=?")
    .bind(hash)
    .first<Record<string, unknown>>();
  if (!row) throw new DeviceAuthError("Pairing code is invalid.", 401);
  const deviceId = `dev_${crypto.randomUUID()}`;
  await env.AGENT_AUDIT.prepare(
    "INSERT INTO mobile_devices(device_id,user_id,name,platform,created_at,last_seen_at) VALUES(?,?,?,?,?,?)",
  )
    .bind(deviceId, String(row.user_id), input.deviceName, input.platform, now, now)
    .run();
  const device = await getDevice(env, deviceId);
  if (!device) throw new DeviceAuthError("Device could not be created.", 503);
  return tokenResponse(env, device, String(row.user_id), now);
}

async function revokeDeviceTokens(
  env: StoreEnv,
  deviceId: string,
  now: number,
  reason = "refresh_replay",
): Promise<void> {
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      "UPDATE mobile_devices SET revoked_at=COALESCE(revoked_at,?),revoked_reason=COALESCE(revoked_reason,?) WHERE device_id=?",
    ).bind(now, reason, deviceId),
    env.AGENT_AUDIT.prepare(
      "UPDATE device_refresh_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE device_id=?",
    ).bind(now, deviceId),
  ]);
}

export async function refreshDeviceToken(env: StoreEnv, refreshToken: string, now = Date.now()) {
  if (!env.AGENT_AUDIT) throw new DeviceAuthError("Device auth storage is unavailable.", 503);
  if (!refreshToken.startsWith(deviceRefreshTokenPrefix))
    throw new DeviceAuthError("Invalid refresh token.", 401);
  const hash = await sha256(refreshToken);
  const row = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM device_refresh_tokens WHERE token_hash=?",
  )
    .bind(hash)
    .first<Record<string, unknown>>();
  if (!row) throw new DeviceAuthError("Refresh token is unknown.", 401);
  const deviceId = String(row.device_id);
  if (row.revoked_at !== null) {
    await revokeDeviceTokens(env, deviceId, now);
    throw new DeviceAuthError("Refresh token replay detected; device revoked.", 401);
  }
  if (Number(row.expires_at) <= now) throw new DeviceAuthError("Refresh token expired.", 401);
  const device = await getDevice(env, deviceId);
  if (!device || device.revokedAt !== null) throw new DeviceAuthError("Device is revoked.", 401);
  if (row.rotated_at !== null) {
    // Refresh tokens are single-use. Reusing any predecessor can never mint an
    // independent credential family; it is replay evidence and revokes the device.
    await revokeDeviceTokens(env, deviceId, now);
    throw new DeviceAuthError("Refresh token replay detected; device revoked.", 401);
  }
  const rotate = await env.AGENT_AUDIT.prepare(
    "UPDATE device_refresh_tokens SET rotated_at=?,grace_until=? WHERE token_hash=? AND rotated_at IS NULL AND revoked_at IS NULL",
  )
    .bind(now, now + REFRESH_GRACE_MS, hash)
    .run();
  if (Number(rotate.meta?.changes ?? 0) !== 1) {
    await revokeDeviceTokens(env, deviceId, now);
    throw new DeviceAuthError("Refresh token replay detected; device revoked.", 401);
  }
  await env.AGENT_AUDIT.prepare("UPDATE mobile_devices SET last_seen_at=? WHERE device_id=?")
    .bind(now, deviceId)
    .run();
  // Rotation is high-frequency; opportunistically bound credential/table growth.
  // A used token stays until it expires: without its row, a replay cannot revoke the device.
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare("DELETE FROM device_refresh_tokens WHERE expires_at<?").bind(now),
    env.AGENT_AUDIT.prepare("DELETE FROM device_pairing_codes WHERE expires_at<?").bind(
      now - 24 * 60 * 60_000,
    ),
  ]);
  return tokenResponse(env, { ...device, lastSeenAt: now }, device.userId, now);
}

/** Live-check a device revocation state for long-lived streams; fails closed on storage errors. */
export async function isDeviceActive(env: StoreEnv, deviceId: string): Promise<boolean> {
  try {
    const device = await getDevice(env, deviceId);
    return device !== null && device.revokedAt === null;
  } catch {
    return false;
  }
}

export async function verifyDeviceAccessToken(
  env: StoreEnv,
  token: string,
): Promise<{ userId: string; deviceId: string } | null> {
  try {
    const { payload } = await jwtVerify(token, signingSecret(env), {
      issuer: deviceAccessTokenIssuer,
      audience: deviceAccessTokenAudience,
      algorithms: ["HS256"],
    });
    if (typeof payload.sub !== "string" || typeof payload.device_id !== "string") return null;
    const device = await getDevice(env, payload.device_id);
    if (!device || device.revokedAt !== null || device.userId !== payload.sub) return null;
    return { userId: payload.sub, deviceId: payload.device_id };
  } catch {
    return null;
  }
}

export async function listDevices(env: StoreEnv, userId: string): Promise<ShibaDevice[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM mobile_devices WHERE user_id=? ORDER BY created_at DESC",
  )
    .bind(normalizeUser(userId))
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((row) => {
    const { userId: _userId, ...device } = rowDevice(row);
    return device;
  });
}

export async function revokeDevice(
  env: StoreEnv,
  userId: string,
  deviceId: string,
  now = Date.now(),
): Promise<boolean> {
  const device = await getDevice(env, deviceId);
  if (!device || device.userId !== normalizeUser(userId)) return false;
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      "UPDATE mobile_devices SET revoked_at=?,revoked_reason='user_revoked' WHERE device_id=?",
    ).bind(now, deviceId),
    env.AGENT_AUDIT.prepare(
      "UPDATE device_refresh_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE device_id=?",
    ).bind(now, deviceId),
  ]);
  return true;
}

/** The paired devices of every person that still work. The caller must be a deployment operator. */
export async function listAllActiveDevices(env: StoreEnv): Promise<StoredDevice[]> {
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM mobile_devices WHERE revoked_at IS NULL ORDER BY user_id, created_at DESC",
  ).all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowDevice);
}

/** Ends a device of any person. The caller must be a deployment operator. Returns its owner, or null when nothing changed. */
export async function revokeDeviceAsOperator(
  env: StoreEnv,
  deviceId: string,
  now = Date.now(),
): Promise<string | null> {
  const device = await getDevice(env, deviceId);
  if (!device || device.revokedAt !== null) return null;
  await revokeDeviceTokens(env, deviceId, now, "operator_revoked");
  return device.userId;
}
