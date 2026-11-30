import { z } from "zod";

/** Device-pairing and mobile API authentication contracts shared by the Worker and headless clients. */

export const devicePlatformSchema = z.enum(["ios", "android", "web", "desktop", "unknown"]);
export type DevicePlatform = z.infer<typeof devicePlatformSchema>;

export const devicePairingCreateRequestSchema = z
  .object({
    deviceName: z.string().trim().min(1).max(120).optional(),
    platform: devicePlatformSchema.default("unknown"),
  })
  .strict();
export type DevicePairingCreateRequest = z.infer<typeof devicePairingCreateRequestSchema>;

export const devicePairingCreateResponseSchema = z
  .object({
    ok: z.literal(true),
    pairingId: z.string(),
    code: z.string(),
    qrPayload: z.string(),
    universalLink: z.string(),
    expiresAt: z.number(),
  })
  .strict();

export const devicePairingRedeemRequestSchema = z
  .object({
    code: z.string().trim().min(8).max(64),
    deviceName: z.string().trim().min(1).max(120),
    platform: devicePlatformSchema.default("unknown"),
  })
  .strict();
export type DevicePairingRedeemRequest = z.infer<typeof devicePairingRedeemRequestSchema>;

export const deviceSchema = z
  .object({
    deviceId: z.string(),
    name: z.string(),
    platform: devicePlatformSchema,
    createdAt: z.number(),
    lastSeenAt: z.number().nullable(),
    revokedAt: z.number().nullable(),
  })
  .strict();
export type ShibaDevice = z.infer<typeof deviceSchema>;

export const devicePairingRedeemResponseSchema = z
  .object({
    ok: z.literal(true),
    device: deviceSchema,
    refreshToken: z.string(),
    accessToken: z.string(),
    accessTokenExpiresAt: z.number(),
    refreshTokenExpiresAt: z.number(),
  })
  .strict();

export const deviceRefreshRequestSchema = z
  .object({
    refreshToken: z.string().min(24).max(512),
  })
  .strict();
export type DeviceRefreshRequest = z.infer<typeof deviceRefreshRequestSchema>;

export const deviceRefreshResponseSchema = z
  .object({
    ok: z.literal(true),
    device: deviceSchema,
    refreshToken: z.string(),
    accessToken: z.string(),
    accessTokenExpiresAt: z.number(),
    refreshTokenExpiresAt: z.number(),
  })
  .strict();

export const deviceListResponseSchema = z
  .object({
    ok: z.literal(true),
    devices: z.array(deviceSchema),
  })
  .strict();

export const deviceAccessTokenAudience = "shiba-api-v1";
export const deviceAccessTokenIssuer = "shiba-device-auth";
export const deviceAccessTokenPrefix = "shd_";
export const deviceRefreshTokenPrefix = "shdr_";
