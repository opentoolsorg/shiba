import { z } from "zod";

export const slackSyncProviderSchema = z.enum(["slack", "teams"]);
export type SlackSyncProvider = z.infer<typeof slackSyncProviderSchema>;

export const slackSyncConnectionStatusSchema = z.enum(["connected", "paused", "disconnected", "revoked", "error"]);
export type SlackSyncConnectionStatus = z.infer<typeof slackSyncConnectionStatusSchema>;

export const slackSyncLinkStateSchema = z.enum(["syncing", "history", "catching-up", "paused", "error", "unlinked"]);
export type SlackSyncLinkState = z.infer<typeof slackSyncLinkStateSchema>;

export const slackSyncMemberStatusSchema = z.enum(["active", "disconnected", "revoked"]);
export type SlackSyncMemberStatus = z.infer<typeof slackSyncMemberStatusSchema>;

/** Browser-safe connection metadata. Installation ciphertext and bearer tokens are never included. */
export const slackSyncConnectionSchema = z.object({
  connectionId: z.string(),
  workspaceId: z.string(),
  provider: slackSyncProviderSchema,
  externalWorkspaceId: z.string(),
  status: slackSyncConnectionStatusSchema,
  autoLink: z.boolean(),
  connectedByUserId: z.string().email(),
  connectedAt: z.number().int(),
  updatedAt: z.number().int(),
  disconnectedAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
});
export type SlackSyncConnection = z.infer<typeof slackSyncConnectionSchema>;

/** Browser-safe channel link. Exactly one active external channel points at one room. */
export const slackSyncChannelLinkSchema = z.object({
  linkId: z.string(),
  connectionId: z.string(),
  externalChannelId: z.string(),
  externalChannelName: z.string().nullable(),
  roomId: z.string(),
  state: slackSyncLinkStateSchema,
  autoLinked: z.boolean(),
  historyPercent: z.number().int().min(0).max(100),
  historyComplete: z.boolean(),
  retryAfterAt: z.number().int().nullable(),
  lastEventAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  unlinkedAt: z.number().int().nullable(),
  externalTeamId: z.string().nullable().optional(),
  externalChannelType: z.string().nullable().optional(),
  graphSubscriptionExpiresAt: z.number().int().nullable().optional(),
  graphSubscriptionState: z.string().nullable().optional(),
});
export type SlackSyncChannelLink = z.infer<typeof slackSyncChannelLinkSchema>;

/** Browser-safe member identity metadata; never includes the user OAuth token. */
export const slackSyncMemberAccountSchema = z.object({
  memberAccountId: z.string(),
  externalUserId: z.string(),
  scopes: z.array(z.string()),
  status: slackSyncMemberStatusSchema,
  dmOptIn: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  revokedAt: z.number().int().nullable(),
});
export type SlackSyncMemberAccount = z.infer<typeof slackSyncMemberAccountSchema>;

/** Browser-safe DM mirror metadata. It identifies the private Shiba room, not the external participants. */
export const slackSyncDmLinkSchema = z.object({
  dmLinkId: z.string(),
  connectionId: z.string(),
  memberAccountId: z.string(),
  externalConversationId: z.string(),
  externalConversationName: z.string().nullable(),
  roomId: z.string(),
  state: slackSyncLinkStateSchema,
  historyPercent: z.number().int().min(0).max(100),
  historyComplete: z.boolean(),
  retryAfterAt: z.number().int().nullable(),
  lastEventAt: z.number().int().nullable(),
  lastPolledAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  unlinkedAt: z.number().int().nullable(),
});
export type SlackSyncDmLink = z.infer<typeof slackSyncDmLinkSchema>;

export const slackSyncHealthSchema = z.object({
  eventVolume24h: z.number().int().nonnegative(),
  inboundBacklog: z.number().int().nonnegative(),
  inboundDead: z.number().int().nonnegative(),
  outboundPending: z.number().int().nonnegative(),
  outboundUnknown: z.number().int().nonnegative(),
  outboundBlocked: z.number().int().nonnegative(),
  operationPending: z.number().int().nonnegative(),
  operationUnsupported: z.number().int().nonnegative(),
  rateLimitedLinks: z.number().int().nonnegative(),
  pausedLinks: z.number().int().nonnegative(),
  dmLinksTotal: z.number().int().nonnegative(),
  dmLinksPaused: z.number().int().nonnegative(),
  lastEventAt: z.number().int().nullable(),
  remediation: z.array(z.string()),
});
export type SlackSyncHealth = z.infer<typeof slackSyncHealthSchema>;

export const slackSyncOutboundStatusSchema = z.enum(["pending", "sending", "sent", "failed", "unknown", "blocked"]);
export type SlackSyncOutboundStatus = z.infer<typeof slackSyncOutboundStatusSchema>;
export const slackSyncOutboundSchema = z.object({
  outboundId: z.string(),
  roomId: z.string(),
  messageId: z.string(),
  externalChannelId: z.string(),
  status: slackSyncOutboundStatusSchema,
  externalMessageId: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type SlackSyncOutbound = z.infer<typeof slackSyncOutboundSchema>;

/** One copy of a Slack channel's history into a room. */
export const slackImportJobSchema = z.object({
  jobId: z.string(),
  roomId: z.string(),
  slackChannelId: z.string(),
  status: z.enum(["running", "completed", "cancelled", "failed"]),
  importedCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
  createdAt: z.number().int(),
});
export type SlackImportJob = z.infer<typeof slackImportJobSchema>;

export const slackSyncStateSchema = z.object({
  workspaceId: z.string(),
  actorId: z.string().email(),
  canManage: z.boolean(),
  connection: slackSyncConnectionSchema.nullable(),
  links: z.array(slackSyncChannelLinkSchema),
  imports: z.array(slackImportJobSchema).optional(),
  memberAccount: slackSyncMemberAccountSchema.nullable(),
  outbound: z.array(slackSyncOutboundSchema),
  dmLinks: z.array(slackSyncDmLinkSchema).optional(),
  health: slackSyncHealthSchema.optional(),
});
export type SlackSyncState = z.infer<typeof slackSyncStateSchema>;

export const slackSyncConnectSchema = z.object({
  requestId: z.string().min(1).max(64),
  autoLink: z.boolean().optional(),
});
export const slackSyncLinkCreateSchema = z.object({
  roomId: z.string().min(1).max(128),
  channelId: z.string().min(1).max(128),
  channelName: z.string().min(1).max(160).optional(),
  history: z.boolean().optional(),
});
export const slackSyncImportCreateSchema = z.object({
  roomId: z.string().min(1).max(128),
  /** A public or private channel. The ID of a direct message starts with D. */
  channelId: z.string().regex(/^[CG][A-Z0-9]{1,30}$/),
});
export const teamsSyncLinkCreateSchema = slackSyncLinkCreateSchema.extend({
  teamId: z.string().min(1).max(128),
});
export const slackSyncSettingsSchema = z.object({ autoLink: z.boolean() });
export const slackSyncBackfillSchema = z.object({ resume: z.boolean().optional() });
export const slackSyncMemberBeginSchema = z.object({
  requestId: z.string().min(1).max(64),
  consent: z.literal(true),
  dmConsent: z.boolean().optional(),
});
export const slackSyncMemberDecisionSchema = z.object({
  requestId: z.string().min(1).max(64),
  action: z.enum(["disconnect"]),
  consent: z.literal(true),
});
export const slackSyncDmConsentSchema = z.object({
  requestId: z.string().min(1).max(64),
  enabled: z.boolean(),
  consent: z.literal(true),
});
export type SlackSyncDmConsent = z.infer<typeof slackSyncDmConsentSchema>;

export type SlackSyncMemberBegin = z.infer<typeof slackSyncMemberBeginSchema>;
