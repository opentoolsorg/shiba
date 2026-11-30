import { z } from "zod";

/** Notification fanout contracts. APNs/FCM/Expo are reserved channel ids; only webpush, slack and email have Worker adapters now. */

export const notificationEventKindSchema = z.enum(["approval-needed", "run-finished", "question"]);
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
  .strict();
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
