import {
  devicePairingCreateRequestSchema,
  shibaPairingSchemeLink,
  shibaPairingUniversalLink,
} from "@shiba/shared";
import {
  createPairingCode,
  DeviceAuthError,
  listDevices,
  redeemPairingCode,
  refreshDeviceToken,
  revokeDevice,
} from "../device-auth.js";
import type { V1Context } from "./context.js";

function error(error: unknown): Response {
  if (error instanceof DeviceAuthError)
    return Response.json({ ok: false, error: error.message }, { status: error.status });
  return Response.json({ ok: false, error: "invalid_request" }, { status: 400 });
}

async function json(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** Public pairing/refresh endpoints. The single-use code or rotating refresh token is the credential; no dashboard session is inherited. */
export async function handlePublicDeviceV1(
  request: Request,
  env: V1Context["env"],
): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method !== "POST") return null;
  try {
    if (url.pathname === "/api/v1/devices/pair") {
      return Response.json(await redeemPairingCode(env, await json(request)), {
        headers: { "cache-control": "no-store" },
      });
    }
    if (url.pathname === "/api/v1/devices/refresh") {
      const body = (await json(request)) as { refreshToken?: unknown } | null;
      if (!body || typeof body.refreshToken !== "string")
        return Response.json({ ok: false, error: "refreshToken is required." }, { status: 400 });
      return Response.json(await refreshDeviceToken(env, body.refreshToken), {
        headers: { "cache-control": "no-store" },
      });
    }
  } catch (cause) {
    return error(cause);
  }
  return null;
}

/** Authenticated device management and pairing-code creation. */
export async function handleDevicesV1(ctx: V1Context): Promise<Response | null> {
  const path = ctx.url.pathname;
  if (!path.startsWith("/api/v1/devices")) return null;
  try {
    if (path === "/api/v1/devices/pairing-codes" && ctx.request.method === "POST") {
      if (ctx.principal.apiKey || ctx.principal.device)
        return Response.json({ ok: false, error: "dashboard_session_required" }, { status: 403 });
      const parsed = devicePairingCreateRequestSchema.safeParse((await json(ctx.request)) ?? {});
      if (!parsed.success)
        return Response.json({ ok: false, error: "invalid_body" }, { status: 400 });
      const pairing = await createPairingCode(ctx.env, {
        userId: ctx.principal.principal,
        ...parsed.data,
      });
      const origin = ctx.url.origin;
      return Response.json(
        {
          ok: true,
          ...pairing,
          qrPayload: shibaPairingSchemeLink(pairing.code),
          universalLink: shibaPairingUniversalLink(origin, pairing.code),
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (path === "/api/v1/devices" && ctx.request.method === "GET") {
      return Response.json(
        { ok: true, devices: await listDevices(ctx.env, ctx.principal.principal) },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (path === "/api/v1/devices/me" && ctx.request.method === "GET") {
      if (!ctx.principal.device)
        return Response.json({ ok: false, error: "device_token_required" }, { status: 403 });
      return Response.json(
        { ok: true, deviceId: ctx.principal.device.deviceId, userId: ctx.principal.principal },
        { headers: { "cache-control": "no-store" } },
      );
    }
    const revoke = path.match(/^\/api\/v1\/devices\/([^/]+)\/revoke$/);
    if (revoke && ctx.request.method === "POST") {
      let deviceId = "";
      try {
        deviceId = decodeURIComponent(revoke[1]!);
      } catch {
        return Response.json({ ok: false, error: "invalid_device_id" }, { status: 400 });
      }
      const revoked = await revokeDevice(ctx.env, ctx.principal.principal, deviceId);
      return Response.json(
        { ok: revoked },
        { status: revoked ? 200 : 404, headers: { "cache-control": "no-store" } },
      );
    }
    return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  } catch (cause) {
    return error(cause);
  }
}
