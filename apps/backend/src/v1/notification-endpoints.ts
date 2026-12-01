import { notificationEndpointInputSchema, notificationPreferenceSchema } from "@shiba/shared";
import {
  listNotificationEndpoints,
  registerNotificationEndpoint,
  revokeNotificationEndpoint,
} from "../notifications/channel-fanout.js";
import { verifySlackDestinationAuthority } from "../notifications/slack-destination.js";
import type { V1Context } from "./context.js";

async function json(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function handleNotificationEndpointsV1(ctx: V1Context): Promise<Response | null> {
  if (ctx.url.pathname === "/api/v1/notifications/webpush-key") {
    if (ctx.request.method !== "GET")
      return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
    const publicKey = ctx.env.WEBPUSH_VAPID_PUBLIC_KEY?.trim();
    if (!publicKey) {
      return Response.json(
        { ok: false, error: "webpush_not_configured" },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
    return Response.json(
      { ok: true, publicKey },
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (ctx.url.pathname === "/api/v1/notifications/endpoints") {
    if (ctx.request.method === "GET") {
      return Response.json(
        {
          ok: true,
          endpoints: await listNotificationEndpoints(
            ctx.env,
            ctx.principal.principal.trim().toLowerCase(),
          ),
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (ctx.request.method === "POST") {
      const parsed = notificationEndpointInputSchema.safeParse(await json(ctx.request));
      if (!parsed.success)
        return Response.json({ ok: false, error: "invalid_body" }, { status: 400 });
      if (parsed.data.channel === "slack") {
        // Slack delivery posts with deployment-bot authority; registration is
        // refused unless the principal's email identity verifiably belongs in
        // the target channel. Fail closed: storage of an unverified Slack
        // destination is never attempted.
        const verification = await verifySlackDestinationAuthority(
          ctx.env,
          ctx.principal.principal,
          parsed.data.endpoint,
        );
        if (!verification.ok) {
          return Response.json(
            { ok: false, error: verification.error },
            { status: 403 },
          );
        }
      }
      try {
        return Response.json(
          {
            ok: true,
            endpoint: await registerNotificationEndpoint(
              ctx.env,
              ctx.principal.principal.trim().toLowerCase(),
              parsed.data,
            ),
          },
          { headers: { "cache-control": "no-store" } },
        );
      } catch {
        return Response.json(
          { ok: false, error: "notification_endpoint_storage_unavailable" },
          { status: 503 },
        );
      }
    }
    return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  }
  const revoke = ctx.url.pathname.match(/^\/api\/v1\/notifications\/endpoints\/([^/]+)$/);
  if (revoke && ctx.request.method === "DELETE") {
    let endpointId = "";
    try {
      endpointId = decodeURIComponent(revoke[1]!);
    } catch {
      return Response.json({ ok: false, error: "invalid_endpoint" }, { status: 400 });
    }
    const ok = await revokeNotificationEndpoint(
      ctx.env,
      ctx.principal.principal.trim().toLowerCase(),
      endpointId,
    );
    return Response.json({ ok }, { status: ok ? 200 : 404 });
  }
  if (ctx.url.pathname === "/api/v1/notifications/preferences") {
    if (ctx.request.method === "GET") {
      const workspaceId = ctx.url.searchParams.get("workspaceId")?.trim() || "default";
      const row = await ctx.env.AGENT_AUDIT.prepare(
        "SELECT prefs_json FROM notification_preferences WHERE user_id=? AND workspace_id=?",
      )
        .bind(ctx.principal.principal.trim().toLowerCase(), workspaceId)
        .first<{ prefs_json: string }>();
      return Response.json(
        {
          ok: true,
          preferences: row ? (JSON.parse(row.prefs_json) as unknown) : { events: {}, channels: {} },
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (ctx.request.method === "PUT") {
      const raw = (await json(ctx.request)) as {
        workspaceId?: unknown;
        events?: unknown;
        channels?: unknown;
      } | null;
      const workspaceId =
        typeof raw?.workspaceId === "string" && raw.workspaceId.trim()
          ? raw.workspaceId.trim()
          : "default";
      const parsed = notificationPreferenceSchema.safeParse({
        events: raw?.events ?? {},
        channels: raw?.channels ?? {},
      });
      if (!parsed.success)
        return Response.json({ ok: false, error: "invalid_preferences" }, { status: 400 });
      const preferences = parsed.data;
      await ctx.env.AGENT_AUDIT.prepare(
        "INSERT INTO notification_preferences(user_id,workspace_id,prefs_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,workspace_id) DO UPDATE SET prefs_json=excluded.prefs_json,updated_at=excluded.updated_at",
      )
        .bind(
          ctx.principal.principal.trim().toLowerCase(),
          workspaceId,
          JSON.stringify(preferences),
          Date.now(),
        )
        .run();
      return Response.json({ ok: true, preferences });
    }
    return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  }
  return null;
}
