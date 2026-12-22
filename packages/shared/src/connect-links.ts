import { z } from "zod";
import { INTEGRATION_CATALOG } from "./integration-catalog.js";

/**
 * Connect-from-chat wire contract. When a chat run stops on a missing app
 * account, the Worker posts a single-use link in that thread. The link's
 * token travels in the URL fragment, so it never reaches server logs or a
 * Referer header; the dashboard reads it and redeems it once for the signed-in
 * person it was made for.
 */

/** Fragment key on `/integrations#connect-link=<token>`. */
export const CONNECT_LINK_FRAGMENT = "connect-link";

/** `ccl_<24 hex>.<43 base64url>`: the row id, then the secret whose digest is stored. */
export const CONNECT_LINK_TOKEN = /^ccl_[0-9a-f]{24}\.[A-Za-z0-9_-]{43}$/;

const providerKey = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

export const connectLinkRedeemResponseSchema = z.object({
  ok: z.literal(true),
  linkId: z.string().regex(/^ccl_[0-9a-f]{24}$/),
  providerKey,
  appLabel: z.string().min(1).max(100),
  /** True when the run paused on one exact call that finishing here can queue again. */
  hasPausedCall: z.boolean(),
  expiresAt: z.number().int(),
}).strict();
export type ConnectLinkRedeemResponse = z.infer<typeof connectLinkRedeemResponseSchema>;

/**
 * What happened to the paused call after the account connected. Queueing it
 * again never runs it: a write waits for a fresh exact-payload approval.
 */
export const CONNECT_LINK_RESUME_STATES = ["none", "awaiting_approval", "completed", "unknown", "needs_grant", "not_pending", "failed"] as const;
export type ConnectLinkResumeState = (typeof CONNECT_LINK_RESUME_STATES)[number];

export const connectLinkCompleteResponseSchema = z.object({
  ok: z.literal(true),
  providerKey,
  resume: z.enum(CONNECT_LINK_RESUME_STATES),
  /** Whether the chat thread was told. False when the channel is not configured here. */
  notified: z.boolean(),
}).strict();
export type ConnectLinkCompleteResponse = z.infer<typeof connectLinkCompleteResponseSchema>;

/** Read the token from a dashboard URL fragment; null when absent or malformed. */
export function connectLinkTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const token = params.get(CONNECT_LINK_FRAGMENT);
  return token && CONNECT_LINK_TOKEN.test(token) ? token : null;
}

/** Human name for an app service id ("gmail" → "Gmail"); the id itself when the catalog has none. */
export function connectAppLabel(serviceId: string): string {
  const entry = INTEGRATION_CATALOG.find((item) =>
    item.id === serviceId || item.openConnectorServiceIds?.includes(serviceId) || item.composioServiceIds?.includes(serviceId));
  return entry?.name ?? serviceId;
}
