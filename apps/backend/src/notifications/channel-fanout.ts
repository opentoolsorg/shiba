import type {
  NotificationChannel,
  NotificationEndpointInput,
  NotificationEventKind,
  ShibaNotification,
} from "@shiba/shared";
import type { Env } from "../env.js";
import { nativeEnrollmentEmailConfiguration } from "../native-enrollment-email.js";
import { decryptSecret, encryptSecret } from "../vault.js";

type StoreEnv = Pick<
  Env,
  | "AGENT_AUDIT"
  | "MODEL_CREDENTIAL_KEY"
  | "VAULT_KEYRING"
  | "VAULT_WRITE_V2"
  | "SLACK_BOT_TOKEN"
  | "SEND_EMAIL"
  | "WEBPUSH_VAPID_PUBLIC_KEY"
  | "WEBPUSH_VAPID_PRIVATE_KEY"
  | "WEBPUSH_VAPID_SUBJECT"
>;

type EndpointRow = {
  endpoint_id: string;
  user_id: string;
  channel: string;
  endpoint_cipher: string;
  endpoint_preview: string;
  keys_cipher: string | null;
  metadata_json: string;
  created_at: number;
  revoked_at: number | null;
};

function aad(userId: string, endpointId: string): { aad: Uint8Array<ArrayBuffer> } {
  return {
    aad: new TextEncoder().encode(JSON.stringify(["notification-endpoint-v1", userId, endpointId])),
  };
}

function preview(endpoint: string): string {
  return endpoint.length <= 16 ? "…" : `…${endpoint.slice(-12)}`;
}

async function decryptEndpoint(env: StoreEnv, row: EndpointRow) {
  const endpoint = await decryptSecret(
    row.endpoint_cipher,
    env,
    "notification-target",
    aad(row.user_id, row.endpoint_id),
  );
  const keys = row.keys_cipher
    ? (JSON.parse(
        await decryptSecret(
          row.keys_cipher,
          env,
          "notification-target",
          aad(row.user_id, row.endpoint_id),
        ),
      ) as { auth: string; p256dh: string })
    : undefined;
  return { endpoint, keys };
}

export async function registerNotificationEndpoint(
  env: StoreEnv,
  userId: string,
  input: NotificationEndpointInput,
) {
  if (!env.AGENT_AUDIT) throw new Error("Notification storage is unavailable.");
  const endpointId = `nep_${crypto.randomUUID()}`;
  const now = Date.now();
  const aadValue = aad(userId, endpointId);
  await env.AGENT_AUDIT.prepare(
    "INSERT INTO notification_endpoints(endpoint_id,user_id,channel,endpoint_cipher,endpoint_preview,keys_cipher,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
  )
    .bind(
      endpointId,
      userId,
      input.channel,
      await encryptSecret(input.endpoint, env, "notification-target", aadValue),
      preview(input.endpoint),
      input.keys
        ? await encryptSecret(JSON.stringify(input.keys), env, "notification-target", aadValue)
        : null,
      JSON.stringify(input.metadata ?? {}),
      now,
    )
    .run();
  return {
    endpointId,
    channel: input.channel,
    endpoint: preview(input.endpoint),
    metadata: input.metadata ?? {},
    createdAt: now,
    revokedAt: null,
  };
}

export async function listNotificationEndpoints(env: StoreEnv, userId: string) {
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM notification_endpoints WHERE user_id=? AND revoked_at IS NULL ORDER BY created_at DESC",
  )
    .bind(userId)
    .all<EndpointRow>();
  return (rows.results ?? []).map((row) => ({
    endpointId: row.endpoint_id,
    channel: row.channel,
    endpoint: row.endpoint_preview,
    metadata: JSON.parse(row.metadata_json || "{}") as Record<string, unknown>,
    createdAt: row.created_at,
    revokedAt: null,
  }));
}

export async function revokeNotificationEndpoint(
  env: StoreEnv,
  userId: string,
  endpointId: string,
) {
  const result = await env.AGENT_AUDIT.prepare(
    "UPDATE notification_endpoints SET revoked_at=? WHERE endpoint_id=? AND user_id=? AND revoked_at IS NULL",
  )
    .bind(Date.now(), endpointId, userId)
    .run();
  return Number(result.meta?.changes ?? 0) === 1;
}

class SlackNotificationChannel implements NotificationChannel {
  readonly id = "slack" as const;
  constructor(private readonly env: StoreEnv) {}
  async send(
    notification: ShibaNotification,
    endpoint: { endpoint: string },
  ): Promise<
    { status: "sent"; receipt?: string } | { status: "failed"; error: string; retryable: boolean }
  > {
    const token = this.env.SLACK_BOT_TOKEN?.trim();
    if (!token) return { status: "failed", error: "slack_not_configured", retryable: false };
    const response = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        channel: endpoint.endpoint,
        text: `${notification.title}\n${notification.body}\n${notification.deepLink}`,
      }),
    });
    const body = (await response.json().catch(() => null)) as {
      ok?: boolean;
      ts?: string;
      error?: string;
    } | null;
    return response.ok && body?.ok
      ? { status: "sent", receipt: body.ts }
      : {
          status: "failed",
          error: body?.error ?? `slack_http_${response.status}`,
          retryable: response.status >= 500,
        };
  }
}

class EmailNotificationChannel implements NotificationChannel {
  readonly id = "email" as const;
  constructor(private readonly env: StoreEnv) {}
  async send(notification: ShibaNotification, endpoint: { endpoint: string }) {
    if (!this.env.SEND_EMAIL)
      return { status: "failed" as const, error: "email_not_configured", retryable: false };
    const config = nativeEnrollmentEmailConfiguration(this.env as Env);
    if (!config) return { status: "failed" as const, error: "email_sender_not_configured", retryable: false };
    await this.env.SEND_EMAIL.send({
      from: config.from,
      to: endpoint.endpoint,
      subject: notification.title,
      text: `${notification.body}\n\n${notification.deepLink}`,
    } as never);
    return { status: "sent" as const };
  }
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Minimal standards-shaped Web Push wake adapter: VAPID-signed, no encrypted payload. Clients treat it as a wake signal and fetch details authenticated. */
class WebPushNotificationChannel implements NotificationChannel {
  readonly id = "webpush" as const;
  constructor(private readonly env: StoreEnv) {}
  async send(_notification: ShibaNotification, endpoint: { endpoint: string }) {
    const publicKey = this.env.WEBPUSH_VAPID_PUBLIC_KEY?.trim();
    const privateKey = this.env.WEBPUSH_VAPID_PRIVATE_KEY?.trim();
    if (!publicKey || !privateKey)
      return { status: "failed" as const, error: "webpush_not_configured", retryable: false };
    const { SignJWT, importJWK } = await import("jose");
    const publicBytes = decodeBase64Url(publicKey);
    const privateBytes = decodeBase64Url(privateKey);
    if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32) return { status: "failed" as const, error: "webpush_vapid_key_invalid", retryable: false };
    const key = await importJWK({
      kty: "EC",
      crv: "P-256",
      x: encodeBase64Url(publicBytes.slice(1, 33)),
      y: encodeBase64Url(publicBytes.slice(33, 65)),
      d: encodeBase64Url(privateBytes),
    }, "ES256");
    const audience = new URL(endpoint.endpoint).origin;
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", typ: "JWT" })
      .setAudience(audience)
      .setSubject(this.env.WEBPUSH_VAPID_SUBJECT ?? "mailto:ops@example.invalid")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    const response = await fetch(endpoint.endpoint, {
      method: "POST",
      headers: { authorization: `vapid t=${jwt},k=${publicKey}`, ttl: "60" },
    });
    if (response.status === 404 || response.status === 410)
      return { status: "revoked" as const, error: `webpush_http_${response.status}` };
    return response.status >= 200 && response.status < 300
      ? { status: "sent" as const }
      : {
          status: "failed" as const,
          error: `webpush_http_${response.status}`,
          retryable: response.status >= 500,
        };
  }
}

export function notificationChannels(env: StoreEnv): NotificationChannel[] {
  return [
    new WebPushNotificationChannel(env),
    new SlackNotificationChannel(env),
    new EmailNotificationChannel(env),
  ];
}

function eventKind(kind: string): NotificationEventKind | null {
  if (kind === "approval.requested") return "approval-needed";
  if (kind === "run.completed" || kind === "run.failed" || kind === "run.cancelled")
    return "run-finished";
  if (kind === "ui_block.asked" || kind === "ask_user.asked") return "question";
  return null;
}

/** Persist one logical notification per recipient/event, then fan out through enabled endpoint adapters. */
export async function fanoutWorkspaceNotification(
  env: StoreEnv,
  input: {
    workspaceId: string;
    kind: string;
    entityId: string;
    payload: unknown;
    userIds: string[];
  },
) {
  const kind = eventKind(input.kind);
  if (!kind || !env.AGENT_AUDIT || input.userIds.length === 0) return;
  const channels = notificationChannels(env);
  const payload =
    input.payload && typeof input.payload === "object"
      ? (input.payload as Record<string, unknown>)
      : {};
  for (const userId of input.userIds) {
    const prefRow = await env.AGENT_AUDIT.prepare(
      "SELECT prefs_json FROM notification_preferences WHERE user_id=? AND workspace_id=?",
    )
      .bind(userId, input.workspaceId)
      .first<{ prefs_json: string }>();
    const prefs = prefRow
      ? (JSON.parse(prefRow.prefs_json) as {
          events?: Record<string, boolean>;
          channels?: Record<string, boolean>;
        })
      : {};
    if (prefs.events?.[kind] === false) continue;
    const rows = await env.AGENT_AUDIT.prepare(
      "SELECT * FROM notification_endpoints WHERE user_id=? AND revoked_at IS NULL",
    )
      .bind(userId)
      .all<EndpointRow>();
    const endpoints = rows.results ?? [];
    if (endpoints.length === 0) continue;
    const notificationId = `ntf_${crypto.randomUUID()}`;
    const entityPath =
      kind === "approval-needed" ? "approvals" : kind === "question" ? "threads" : "threads";
    const notification: ShibaNotification = {
      notificationId,
      kind,
      userId,
      workspaceId: input.workspaceId,
      title:
        typeof payload.title === "string"
          ? payload.title.slice(0, 160)
          : kind === "approval-needed"
            ? "Approval needed"
            : kind === "run-finished"
              ? "Run finished"
              : "Question from Shiba",
      body:
        typeof payload.body === "string"
          ? payload.body.slice(0, 1000)
          : `Open Shiba to review ${input.entityId}.`,
      deepLink: `shiba://${entityPath}/${encodeURIComponent(input.entityId)}`,
      entityId: input.entityId,
      createdAt: Date.now(),
    };
    for (const row of endpoints) {
      if (prefs.channels?.[row.channel] === false) continue;
      const adapter = channels.find((channel) => channel.id === row.channel);
      if (!adapter) continue;
      const deliveryId = `ndl_${crypto.randomUUID()}`;
      const now = Date.now();
      await env.AGENT_AUDIT.prepare(
        "INSERT INTO notification_deliveries(delivery_id,notification_id,endpoint_id,channel,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
      )
        .bind(deliveryId, notificationId, row.endpoint_id, row.channel, "pending", now, now)
        .run();
      try {
        const target = await decryptEndpoint(env, row);
        const result = await adapter.send(
          notification,
          {
            ...row,
            endpointId: row.endpoint_id,
            channel: row.channel as never,
            endpoint: target.endpoint,
            metadata: {},
            createdAt: row.created_at,
            revokedAt: null,
          },
          target.keys,
        );
        const status =
          result.status === "sent" ? "sent" : result.status === "revoked" ? "revoked" : "failed";
        await env.AGENT_AUDIT.prepare(
          "UPDATE notification_deliveries SET status=?,error=?,updated_at=? WHERE delivery_id=?",
        )
          .bind(
            status,
            result.status === "sent" ? null : (result.error ?? null),
            Date.now(),
            deliveryId,
          )
          .run();
        if (result.status === "revoked")
          await env.AGENT_AUDIT.prepare(
            "UPDATE notification_endpoints SET revoked_at=? WHERE endpoint_id=?",
          )
            .bind(Date.now(), row.endpoint_id)
            .run();
      } catch (cause) {
        await env.AGENT_AUDIT.prepare(
          "UPDATE notification_deliveries SET status='failed',error=?,updated_at=? WHERE delivery_id=?",
        )
          .bind(
            (cause instanceof Error ? cause.message : String(cause)).slice(0, 240),
            Date.now(),
            deliveryId,
          )
          .run();
      }
    }
  }
}
