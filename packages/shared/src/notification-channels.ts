import { z } from "zod";

/** Notification fanout contracts. APNs/FCM/Expo are reserved channel ids; only webpush, slack and email have Worker adapters now. */

export const notificationEventKindSchema = z.enum([
  "approval-needed",
  "run-finished",
  "question",
  "usage-alert",
  "check-in",
]);
export type NotificationEventKind = z.infer<typeof notificationEventKindSchema>;

export const notificationChannelIdSchema = z.enum([
  "webpush",
  "slack",
  "email",
  "apns",
  "fcm",
  "expo",
]);
export type NotificationChannelId = z.infer<typeof notificationChannelIdSchema>;

export const notificationPreferenceSchema = z
  .object({
    events: z.partialRecord(notificationEventKindSchema, z.boolean()).default({}),
    channels: z.partialRecord(notificationChannelIdSchema, z.boolean()).default({}),
  })
  .strict();
export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;

function privateIpv4(host: string): boolean | null {
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return null;
  const parts = ipv4.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function privateIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "::1" || h === "::" || h === "0:0:0:0:0:0:0:1") return true;
  if (h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) return true;
  const mapped = h.match(/::ffff:(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (mapped) return privateIpv4(mapped.slice(1).join(".")) !== false;
  // URL canonicalizes IPv4-mapped IPv6 bytes into hex hextets such as ::ffff:7f00:1.
  const hexMapped = h.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hexMapped) return false;
  const high = Number.parseInt(hexMapped[1]!, 16);
  const low = Number.parseInt(hexMapped[2]!, 16);
  return privateIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`) !== false;
}

function publicWebPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const rawHost = url.hostname.toLowerCase().replace(/\.+$/, "");
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".")
  ) {
    return false;
  }
  // Public push services are DNS-named. Refusing every IP literal closes
  // numeric-host and IPv6-mapped SSRF forms without narrowing real browser
  // push subscriptions; DNS rebinding remains documented as a non-goal here.
  if (privateIpv4(host) !== null || host.includes(":")) return false;
  return true;
}

function validEmailEndpoint(endpoint: string): boolean {
  if (endpoint.length > 320 || /[\s<>]/.test(endpoint)) return false;
  for (let index = 0; index < endpoint.length; index += 1) {
    if (endpoint.charCodeAt(index) < 32) return false;
  }
  const at = endpoint.indexOf("@");
  if (at <= 0 || at !== endpoint.lastIndexOf("@")) return false;
  const domain = endpoint.slice(at + 1);
  return domain.includes(".") && !domain.startsWith(".") && !domain.endsWith(".");
}

export const notificationEndpointInputSchema = z
  .object({
    channel: z.enum(["webpush", "slack", "email"]),
    endpoint: z.string().trim().min(3).max(4096),
    keys: z
      .object({
        auth: z.string().min(8).max(512),
        p256dh: z.string().min(16).max(1024),
      })
      .strict()
      .optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.channel === "webpush" && !publicWebPushEndpoint(value.endpoint)) {
      ctx.addIssue({
        code: "custom",
        path: ["endpoint"],
        message: "webpush endpoints must be public HTTPS URLs",
      });
    }
    if (value.channel === "slack" && !/^[CDG][A-Z0-9]{2,80}$/.test(value.endpoint)) {
      ctx.addIssue({
        code: "custom",
        path: ["endpoint"],
        message: "slack endpoints must be Slack channel or direct-message ids",
      });
    }
    // Same conservative shape as the transactional enrollment sender; SendEmail implementations own final validation.
    if (value.channel === "email" && !validEmailEndpoint(value.endpoint)) {
      ctx.addIssue({
        code: "custom",
        path: ["endpoint"],
        message: "email endpoints must be email addresses",
      });
    }
  });
export type NotificationEndpointInput = z.infer<typeof notificationEndpointInputSchema>;

export const notificationEndpointSchema = z
  .object({
    endpointId: z.string(),
    channel: notificationChannelIdSchema,
    endpoint: z.string(),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.number(),
    revokedAt: z.number().nullable(),
  })
  .strict();

export type ShibaNotification = {
  notificationId: string;
  kind: NotificationEventKind;
  userId: string;
  workspaceId: string;
  title: string;
  body: string;
  deepLink: string;
  entityId: string;
  createdAt: number;
};

export type NotificationDeliveryResult =
  | { status: "sent"; receipt?: string }
  | { status: "failed"; error: string; retryable: boolean }
  | { status: "revoked"; error?: string };

/** Implementations are transport adapters only; event selection and preference filtering stay in the fanout owner. */
export interface NotificationChannel {
  readonly id: NotificationChannelId;
  send(
    notification: ShibaNotification,
    endpoint: z.infer<typeof notificationEndpointSchema>,
    keys?: { auth: string; p256dh: string },
  ): Promise<NotificationDeliveryResult>;
}
