import type {
  NotificationChannel,
  NotificationEndpointInput,
  NotificationEventKind,
  ShibaNotification,
} from "@shiba/shared";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { nativeEnrollmentEmailConfiguration } from "../native-enrollment-email.js";
import { decryptSecret, encryptSecret } from "../vault.js";
import { encryptWebPushPayload } from "./webpush-crypto.js";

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
  const normalizedUserId = userId.trim().toLowerCase();
  const endpointId = `nep_${crypto.randomUUID()}`;
  const now = Date.now();
  const aadValue = aad(normalizedUserId, endpointId);
  await env.AGENT_AUDIT.prepare(
    "INSERT INTO notification_endpoints(endpoint_id,user_id,channel,endpoint_cipher,endpoint_preview,keys_cipher,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
  )
    .bind(
      endpointId,
      normalizedUserId,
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
    .bind(userId.trim().toLowerCase())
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
    .bind(Date.now(), endpointId, userId.trim().toLowerCase())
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
      signal: AbortSignal.timeout(10_000),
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
    if (!config)
      return { status: "failed" as const, error: "email_sender_not_configured", retryable: false };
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
  const base64 = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** Standards-shaped Web Push adapter: VAPID-signed; endpoints with subscription keys receive an RFC 8291 encrypted payload, while legacy keyless rows remain wake-only. */
class WebPushNotificationChannel implements NotificationChannel {
  readonly id = "webpush" as const;
  constructor(private readonly env: StoreEnv) {}
  async send(
    notification: ShibaNotification,
    endpoint: { endpoint: string },
    keys?: { auth: string; p256dh: string },
  ) {
    const publicKey = this.env.WEBPUSH_VAPID_PUBLIC_KEY?.trim();
    const privateKey = this.env.WEBPUSH_VAPID_PRIVATE_KEY?.trim();
    if (!publicKey || !privateKey)
      return { status: "failed" as const, error: "webpush_not_configured", retryable: false };
    const { SignJWT, importJWK } = await import("jose");
    const publicBytes = decodeBase64Url(publicKey);
    const privateBytes = decodeBase64Url(privateKey);
    if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32)
      return { status: "failed" as const, error: "webpush_vapid_key_invalid", retryable: false };
    const key = await importJWK(
      {
        kty: "EC",
        crv: "P-256",
        x: encodeBase64Url(publicBytes.slice(1, 33)),
        y: encodeBase64Url(publicBytes.slice(33, 65)),
        d: encodeBase64Url(privateBytes),
      },
      "ES256",
    );
    const audience = new URL(endpoint.endpoint).origin;
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", typ: "JWT" })
      .setAudience(audience)
      .setSubject(this.env.WEBPUSH_VAPID_SUBJECT ?? "mailto:ops@example.invalid")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    let body: Uint8Array<ArrayBuffer> | undefined;
    if (keys) {
      try {
        body = (
          await encryptWebPushPayload({
            plaintext: JSON.stringify({
              v: 1,
              notificationId: notification.notificationId,
              kind: notification.kind,
              title: notification.title,
              body: notification.body,
              deepLink: notification.deepLink,
              entityId: notification.entityId,
            }),
            authSecret: keys.auth,
            userPublicKey: keys.p256dh,
          })
        ).body;
      } catch {
        return {
          status: "failed" as const,
          error: "webpush_payload_encryption_failed",
          retryable: false,
        };
      }
    }
    const response = await fetch(endpoint.endpoint, {
      method: "POST",
      headers: {
        authorization: `vapid t=${jwt},k=${publicKey}`,
        ttl: "60",
        ...(body ? { "content-encoding": "aes128gcm" } : {}),
      },
      ...(body ? { body } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status >= 300 && response.status < 400)
      return {
        status: "failed" as const,
        error: `webpush_redirect_${response.status}`,
        retryable: false,
      };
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
  if (kind === "usage.alert") return "usage-alert";
  if (kind === "checkin.digest") return "check-in";
  return null;
}

type QueuedNotificationInput = {
  workspaceId: string;
  kind: string;
  entityId: string;
  payload: unknown;
  userIds: string[];
  notificationId?: string;
};

/** Hot-path write: store exactly one durable fanout job. External delivery is cron-owned. */
export async function queueWorkspaceNotification(
  env: StoreEnv,
  input: QueuedNotificationInput,
): Promise<void> {
  const userIds = [
    ...new Set(input.userIds.map((userId) => userId.trim().toLowerCase()).filter(Boolean)),
  ];
  if (!env.AGENT_AUDIT || !eventKind(input.kind) || userIds.length === 0) return;
  const payload =
    input.payload && typeof input.payload === "object" && !Array.isArray(input.payload)
      ? (input.payload as Record<string, unknown>)
      : {};
  const safePayload = {
    ...(typeof payload.title === "string" ? { title: payload.title.slice(0, 160) } : {}),
    ...(typeof payload.body === "string" ? { body: payload.body.slice(0, 1000) } : {}),
  };
  const now = Date.now();
  await env.AGENT_AUDIT.prepare(
    "INSERT OR IGNORE INTO notification_outbox(notification_id,workspace_id,kind,entity_id,payload_json,user_ids_json,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      input.notificationId ?? `ntfjob_${crypto.randomUUID()}`,
      input.workspaceId,
      input.kind,
      input.entityId,
      JSON.stringify(safePayload),
      JSON.stringify(userIds.slice(0, 100)),
      "pending",
      now,
      now,
    )
    .run();
}

/** Cron/queue owner: claim pending notification jobs one at a time, then deliver with per-endpoint isolation. */
export async function processNotificationOutbox(env: StoreEnv, limit = 10): Promise<number> {
  if (!env.AGENT_AUDIT) return 0;
  await env.AGENT_AUDIT.prepare(
    "UPDATE notification_outbox SET status='pending',updated_at=? WHERE status='processing' AND updated_at<?",
  )
    .bind(Date.now(), Date.now() - 2 * 60_000)
    .run();
  const rows = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM notification_outbox WHERE status='pending' ORDER BY created_at LIMIT ?",
  )
    .bind(limit)
    .all<Record<string, unknown>>();
  let processed = 0;
  for (const row of rows.results ?? []) {
    const id = String(row.notification_id);
    const claimed = await env.AGENT_AUDIT.prepare(
      "UPDATE notification_outbox SET status='processing',attempts=attempts+1,updated_at=? WHERE notification_id=? AND status='pending'",
    )
      .bind(Date.now(), id)
      .run();
    if (Number(claimed.meta?.changes ?? 0) !== 1) continue;
    try {
      const userIds = JSON.parse(String(row.user_ids_json)) as string[];
      const outcome = await fanoutWorkspaceNotification(env, {
        workspaceId: String(row.workspace_id),
        kind: String(row.kind),
        entityId: String(row.entity_id),
        payload: JSON.parse(String(row.payload_json)),
        notificationId: id,
        userIds: Array.isArray(userIds) ? userIds.filter((value) => typeof value === "string") : [],
      });
      await env.AGENT_AUDIT.prepare(
        outcome && outcome.failed > 0 && outcome.sent === 0 && outcome.revoked === 0
          ? "UPDATE notification_outbox SET status='dead',updated_at=? WHERE notification_id=?"
          : "UPDATE notification_outbox SET status='sent',updated_at=? WHERE notification_id=?",
      )
        .bind(Date.now(), id)
        .run();
      processed += 1;
    } catch (cause) {
      const attempts = Number(row.attempts ?? 0) + 1;
      await env.AGENT_AUDIT.prepare(
        "UPDATE notification_outbox SET status=?,updated_at=? WHERE notification_id=?",
      )
        .bind(attempts >= 3 ? "dead" : "pending", Date.now(), id)
        .run();
      console.error(
        `notification fanout ${id} failed`,
        cause instanceof Error ? cause.message.slice(0, 240) : "unknown",
      );
    }
  }
  await env.AGENT_AUDIT.prepare(
    "DELETE FROM notification_outbox WHERE status IN ('sent','dead') AND updated_at<?",
  )
    .bind(Date.now() - 7 * 24 * 60 * 60_000)
    .run();
  return processed;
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
    notificationId?: string;
  },
): Promise<{ sent: number; failed: number; revoked: number } | undefined> {
  const kind = eventKind(input.kind);
  const userIds = [
    ...new Set(input.userIds.map((userId) => userId.trim().toLowerCase()).filter(Boolean)),
  ];
  if (!kind || !env.AGENT_AUDIT || userIds.length === 0) return;
  const channels = notificationChannels(env);
  const payload =
    input.payload && typeof input.payload === "object"
      ? (input.payload as Record<string, unknown>)
      : {};
  let retryableFailures = 0;
  const outcomes = { sent: 0, failed: 0, revoked: 0 };
  const collaborationWorkspaceId = input.workspaceId.startsWith("team:")
    ? input.workspaceId.slice(5)
    : input.workspaceId === COLLAB_TENANT_ID
      ? COLLAB_WORKSPACE_ID
      : input.workspaceId;
  for (const userId of userIds) {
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
    const workspacePrefRow = await env.AGENT_AUDIT.prepare(
      "SELECT prefs_json FROM workspace_notification_prefs WHERE tenant_id=? AND workspace_id=? AND user_id=?",
    )
      .bind(COLLAB_TENANT_ID, collaborationWorkspaceId, userId)
      .first<{ prefs_json: string }>();
    const workspacePrefs = workspacePrefRow
      ? (JSON.parse(workspacePrefRow.prefs_json) as { agentApprovals?: boolean })
      : {};
    if (kind === "approval-needed" && workspacePrefs.agentApprovals === false) continue;
    const rows = await env.AGENT_AUDIT.prepare(
      "SELECT * FROM notification_endpoints WHERE user_id=? AND revoked_at IS NULL",
    )
      .bind(userId)
      .all<EndpointRow>();
    const endpoints = rows.results ?? [];
    if (endpoints.length === 0) continue;
    const notificationId = input.notificationId ?? `ntf_${crypto.randomUUID()}`;
    const entityPath =
      kind === "approval-needed"
        ? "approvals"
        : kind === "question"
          ? "threads"
          : kind === "usage-alert"
            ? "usage"
          : kind === "check-in"
            ? "checkins"
            : "runs";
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
              : kind === "usage-alert"
                ? "Workspace spend alert"
              : kind === "check-in"
                ? "Shiba check-in"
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
      try {
        if (prefs.channels?.[row.channel] === false) continue;
        const adapter = channels.find((channel) => channel.id === row.channel);
        if (!adapter) continue;
        const prior = await env.AGENT_AUDIT.prepare(
          "SELECT status,retryable FROM notification_deliveries WHERE notification_id=? AND endpoint_id=? ORDER BY created_at DESC LIMIT 1",
        )
          .bind(notificationId, row.endpoint_id)
          .first<{ status: string; retryable: number }>();
        if (
          prior &&
          (prior.status === "sent" ||
            prior.status === "revoked" ||
            (prior.status === "failed" && prior.retryable === 0))
        )
          continue;
        const deliveryId = `ndl_${crypto.randomUUID()}`;
        const now = Date.now();
        if (prior) {
          await env.AGENT_AUDIT.prepare(
            "UPDATE notification_deliveries SET status='pending',error=NULL,updated_at=? WHERE notification_id=? AND endpoint_id=?",
          )
            .bind(now, notificationId, row.endpoint_id)
            .run();
        } else {
          await env.AGENT_AUDIT.prepare(
            "INSERT INTO notification_deliveries(delivery_id,notification_id,endpoint_id,channel,status,retryable,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
          )
            .bind(deliveryId, notificationId, row.endpoint_id, row.channel, "pending", 0, now, now)
            .run();
        }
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
          const retryable = result.status === "failed" && result.retryable ? 1 : 0;
          outcomes[status] += 1;
          retryableFailures += retryable;
          await env.AGENT_AUDIT.prepare(
            "UPDATE notification_deliveries SET status=?,error=?,retryable=?,updated_at=? WHERE notification_id=? AND endpoint_id=?",
          )
            .bind(
              status,
              result.status === "sent" ? null : (result.error ?? null),
              retryable,
              Date.now(),
              notificationId,
              row.endpoint_id,
            )
            .run();
          if (result.status === "revoked")
            await env.AGENT_AUDIT.prepare(
              "UPDATE notification_endpoints SET revoked_at=? WHERE endpoint_id=?",
            )
              .bind(Date.now(), row.endpoint_id)
              .run();
        } catch (cause) {
          outcomes.failed += 1;
          retryableFailures += 1;
          await env.AGENT_AUDIT.prepare(
            "UPDATE notification_deliveries SET status='failed',error=?,retryable=1,updated_at=? WHERE notification_id=? AND endpoint_id=?",
          )
            .bind(
              (cause instanceof Error ? cause.message : String(cause)).slice(0, 240),
              Date.now(),
              notificationId,
              row.endpoint_id,
            )
            .run();
        }
      } catch (cause) {
        // Endpoint isolation: even a D1/decryption failure for one row must not
        // prevent other endpoints or recipients. The owning outbox remains
        // retryable because this path is counted below.
        outcomes.failed += 1;
        retryableFailures += 1;
        console.error(
          `notification endpoint ${row.endpoint_id} delivery failed`,
          cause instanceof Error ? cause.message.slice(0, 160) : "unknown",
        );
      }
    }
  }
  if (retryableFailures > 0)
    throw new Error(`notification delivery incomplete: ${retryableFailures} retryable failure(s)`);
  return outcomes;
}
