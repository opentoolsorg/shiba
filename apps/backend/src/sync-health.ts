import type { SlackSyncHealth, SlackSyncProvider } from "@shiba/shared";
import type { Env } from "./env.js";

export type SyncInboundEventStatus = "received" | "processing" | "processed" | "ignored" | "failed" | "dead";
export type SyncOutboundMessageStatus = "pending" | "sending" | "sent" | "failed" | "unknown" | "blocked";
export type SyncOutboundOperationStatus = SyncOutboundMessageStatus | "unsupported";
export type SyncHealthLinkState = "syncing" | "history" | "catching-up" | "paused" | "error" | "unlinked";
export type SyncLinkReasonCategory =
  | "operator-paused"
  | "consent-revoked"
  | "installation-revoked"
  | "member-disconnected"
  | "rate-limited"
  | "subscription-repair"
  | "provider-error"
  | "unknown";

export interface SyncInboundStatusCounts extends Record<SyncInboundEventStatus, number> {}
export interface SyncOutboundMessageStatusCounts extends Record<SyncOutboundMessageStatus, number> {}
export interface SyncOutboundOperationStatusCounts extends Record<SyncOutboundOperationStatus, number> {}

export interface SyncCombinedOutboundStatusCounts {
  pending: number;
  sending: number;
  failed: number;
  unknown: number;
  blocked: number;
  unsupported: number;
}

export interface SyncLinkStateCounts {
  syncing: number;
  history: number;
  catchingUp: number;
  paused: number;
  error: number;
  unlinked: number;
}

/** Browser-safe link attention detail: ids, state, retry time, and a reason category only. */
export interface SyncLinkHealthDetail {
  kind: "channel" | "dm";
  linkId: string;
  state: SyncHealthLinkState;
  retryAfterAt: number | null;
  reasonCategory: SyncLinkReasonCategory;
}

/**
 * Browser-safe provider health. It extends the shared additive flat contract
 * with exact status breakdowns. It intentionally never selects payload_json,
 * token_key_id, token_cipher, verifier or clientState material, external bearer
 * URLs, or message bodies.
 */
export interface SyncProviderHealth extends SlackSyncHealth {
  provider: SlackSyncProvider;
  generatedAt: number;
  eventVolumeSinceStart: number;
  events24h: SyncInboundStatusCounts;
  eventsSinceStart: SyncInboundStatusCounts;
  inboundPending: number;
  inboundFailed: number;
  outboundSending: number;
  outboundFailed: number;
  outbound: {
    messages: SyncOutboundMessageStatusCounts;
    operations: SyncOutboundOperationStatusCounts;
    total: SyncCombinedOutboundStatusCounts;
  };
  channelLinkStates: SyncLinkStateCounts;
  dmLinkStates: SyncLinkStateCounts;
  rateLimitedDmLinks: number;
  rateLimited: SyncLinkHealthDetail[];
  rateLimitedTruncated: boolean;
  errorLinks: number;
  attentionLinks: SyncLinkHealthDetail[];
  attentionLinksTruncated: boolean;
  attentionReasonCounts: Record<SyncLinkReasonCategory, number>;
  lastInboundEventAt: number | null;
  lastSyncedEventAt: number | null;
}

export const SYNC_HEALTH_REMEDIATION = {
  inboundBacklog:
    "Inbound sync events are backlogged. Shiba will drain them automatically; if the count does not decrease, repair the provider connection and retry sync.",
  inboundDead:
    "Inspect dead provider events in operator diagnostics; resolve the provider/API error, then retry or re-link the affected channel.",
  outboundUnknown:
    "Unknown outbound deliveries may already exist in the provider. Check the external channel before reposting; do not retry blindly.",
  outboundBlocked:
    "Reconnect the revoked or disconnected member account, then resend blocked messages from the room if still needed.",
  outboundFailed:
    "Inspect the provider error for failed outbound deliveries, correct the connection or permission problem, and resend the room message if it is still needed.",
  rateLimited:
    "Wait until the displayed provider retry time; Shiba will resume rate-limited sync automatically.",
  connectionRepair:
    "Reconnect the provider installation or resume the connection, then resume the affected channel links.",
  consentRevoked:
    "Ask the member to opt in to DM sync again before direct messages can resume; existing private mirrors stay scoped to that member.",
  memberDisconnected:
    "Ask the affected member to reconnect their provider account before reply-as-self or DM sync can resume.",
  subscriptionRepair:
    "Repair the Teams Graph subscription, then resume or relink the affected channel.",
  linkError:
    "Inspect the linked channel error, repair the provider permission or connection problem, and run backfill for that link.",
  unsupportedOperations:
    "Reauthorize with the required provider scopes. Attachment operations may additionally require the documented drive/file flow.",
} as const;

const ATTENTION_DETAIL_LIMIT = 100;

type Db = Pick<Env, "AGENT_AUDIT">;

function zeroInboundCounts(): SyncInboundStatusCounts {
  return { received: 0, processing: 0, processed: 0, ignored: 0, failed: 0, dead: 0 };
}

function zeroOutboundMessageCounts(): SyncOutboundMessageStatusCounts {
  return { pending: 0, sending: 0, sent: 0, failed: 0, unknown: 0, blocked: 0 };
}

function zeroOutboundOperationCounts(): SyncOutboundOperationStatusCounts {
  return { pending: 0, sending: 0, sent: 0, failed: 0, unknown: 0, blocked: 0, unsupported: 0 };
}

function zeroLinkStateCounts(): SyncLinkStateCounts {
  return { syncing: 0, history: 0, catchingUp: 0, paused: 0, error: 0, unlinked: 0 };
}

function zeroReasonCounts(): Record<SyncLinkReasonCategory, number> {
  return {
    "operator-paused": 0,
    "consent-revoked": 0,
    "installation-revoked": 0,
    "member-disconnected": 0,
    "rate-limited": 0,
    "subscription-repair": 0,
    "provider-error": 0,
    unknown: 0,
  };
}

function numberValue(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : numberValue(value);
}

function stateCountKey(state: string): keyof SyncLinkStateCounts | null {
  switch (state) {
    case "syncing": return "syncing";
    case "history": return "history";
    case "catching-up": return "catchingUp";
    case "paused": return "paused";
    case "error": return "error";
    case "unlinked": return "unlinked";
    default: return null;
  }
}

/** Classify remediation without exposing raw provider error text to the browser health projection. */
export function categorizeSyncLinkReason(state: string, lastError: string | null): SyncLinkReasonCategory {
  const error = (lastError ?? "").toLowerCase();
  if (error.includes("consent")) return "consent-revoked";
  if (error.includes("rate limited") || error.includes("rate-limited") || error.includes("rate limit")) return "rate-limited";
  if (error.includes("graph subscription") || error.includes("subscription renewal") || error.includes("subscription removed")) {
    return "subscription-repair";
  }
  if (error.includes("installation revoked") || error.includes("installation or account disconnected") || error.includes("sync installation")) {
    return "installation-revoked";
  }
  if (
    error.includes("account disconnected") ||
    error.includes("member token") ||
    error.includes("token revoked") ||
    error.includes("credential unavailable")
  ) {
    return "member-disconnected";
  }
  if (error.length > 0 || state === "error") return "provider-error";
  if (state === "paused") return "operator-paused";
  return "unknown";
}

async function allRows(env: Db, sql: string, values: readonly unknown[]): Promise<Record<string, unknown>[]> {
  const rows = await env.AGENT_AUDIT.prepare(sql).bind(...values).all<Record<string, unknown>>();
  return rows.results ?? [];
}

async function firstRow(env: Db, sql: string, values: readonly unknown[]): Promise<Record<string, unknown> | null> {
  return await env.AGENT_AUDIT.prepare(sql).bind(...values).first<Record<string, unknown>>() ?? null;
}

function readInboundCounts(rows: readonly Record<string, unknown>[], totalKey: "last24h" | "sinceStart"): SyncInboundStatusCounts {
  const counts = zeroInboundCounts();
  for (const row of rows) {
    const status = String(row.status) as SyncInboundEventStatus;
    if (status in counts) counts[status] += numberValue(row[totalKey]);
  }
  return counts;
}

function countValues(counts: object): number {
  return Object.values(counts).reduce((total: number, value) => total + numberValue(value), 0);
}

function readOutboundMessageCounts(rows: readonly Record<string, unknown>[]): SyncOutboundMessageStatusCounts {
  const counts = zeroOutboundMessageCounts();
  for (const row of rows) {
    const status = String(row.status) as SyncOutboundMessageStatus;
    if (status in counts) counts[status] += numberValue(row.count);
  }
  return counts;
}

function readOutboundOperationCounts(rows: readonly Record<string, unknown>[]): SyncOutboundOperationStatusCounts {
  const counts = zeroOutboundOperationCounts();
  for (const row of rows) {
    const status = String(row.status) as SyncOutboundOperationStatus;
    if (status in counts) counts[status] += numberValue(row.count);
  }
  return counts;
}

function combineOutbound(
  messages: SyncOutboundMessageStatusCounts,
  operations: SyncOutboundOperationStatusCounts,
): SyncCombinedOutboundStatusCounts {
  return {
    pending: messages.pending + operations.pending,
    sending: messages.sending + operations.sending,
    failed: messages.failed + operations.failed,
    unknown: messages.unknown + operations.unknown,
    blocked: messages.blocked + operations.blocked,
    unsupported: operations.unsupported,
  };
}

function readLinkStateCounts(rows: readonly Record<string, unknown>[]): { counts: SyncLinkStateCounts; lastEventAt: number | null } {
  const counts = zeroLinkStateCounts();
  let lastEventAt: number | null = null;
  for (const row of rows) {
    const key = stateCountKey(String(row.state));
    if (key) counts[key] += numberValue(row.count);
    const candidate = nullableNumber(row.last_event_at);
    if (candidate !== null && (lastEventAt === null || candidate > lastEventAt)) lastEventAt = candidate;
  }
  return { counts, lastEventAt };
}

function detailFromRow(kind: "channel" | "dm", row: Record<string, unknown>): SyncLinkHealthDetail {
  const state = String(row.state) as SyncHealthLinkState;
  const lastError = row.last_error === null || row.last_error === undefined ? null : String(row.last_error);
  return {
    kind,
    linkId: String(row.id),
    state,
    retryAfterAt: nullableNumber(row.retry_after_at),
    reasonCategory: categorizeSyncLinkReason(state, lastError),
  };
}

function maxNullable(...values: Array<number | null>): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (value !== null && (result === null || value > result)) result = value;
  }
  return result;
}

function remediationFor(input: {
  inboundBacklog: number;
  inboundDead: number;
  outbound: SyncCombinedOutboundStatusCounts;
  operationUnsupported: number;
  rateLimitedCount: number;
  attentionReasonCounts: Record<SyncLinkReasonCategory, number>;
  connectionStatus: string | null;
  errorLinks: number;
}): string[] {
  const remediation = new Set<string>();
  if (input.inboundDead > 0) remediation.add(SYNC_HEALTH_REMEDIATION.inboundDead);
  if (input.connectionStatus === "paused" || input.connectionStatus === "disconnected" || input.connectionStatus === "revoked" || input.connectionStatus === "error") {
    remediation.add(SYNC_HEALTH_REMEDIATION.connectionRepair);
  }
  if ((input.attentionReasonCounts["installation-revoked"] ?? 0) > 0 || (input.attentionReasonCounts["operator-paused"] ?? 0) > 0) {
    remediation.add(SYNC_HEALTH_REMEDIATION.connectionRepair);
  }
  if ((input.attentionReasonCounts["consent-revoked"] ?? 0) > 0) remediation.add(SYNC_HEALTH_REMEDIATION.consentRevoked);
  if ((input.attentionReasonCounts["member-disconnected"] ?? 0) > 0) remediation.add(SYNC_HEALTH_REMEDIATION.memberDisconnected);
  if ((input.attentionReasonCounts["subscription-repair"] ?? 0) > 0) remediation.add(SYNC_HEALTH_REMEDIATION.subscriptionRepair);
  if (input.rateLimitedCount > 0) remediation.add(SYNC_HEALTH_REMEDIATION.rateLimited);
  if (input.inboundBacklog > 0) remediation.add(SYNC_HEALTH_REMEDIATION.inboundBacklog);
  if (input.outbound.unknown > 0) remediation.add(SYNC_HEALTH_REMEDIATION.outboundUnknown);
  if (input.outbound.blocked > 0) remediation.add(SYNC_HEALTH_REMEDIATION.outboundBlocked);
  if (input.outbound.failed > 0) remediation.add(SYNC_HEALTH_REMEDIATION.outboundFailed);
  if (input.operationUnsupported > 0) remediation.add(SYNC_HEALTH_REMEDIATION.unsupportedOperations);
  if (input.errorLinks > 0 || (input.attentionReasonCounts["provider-error"] ?? 0) > 0) remediation.add(SYNC_HEALTH_REMEDIATION.linkError);
  return [...remediation];
}

/**
 * Compute the provider-scoped browser health projection entirely from aggregate
 * state and redacted link metadata. `lastEventAt` is the newest durable inbound
 * receipt or successful link event, while the two more precise timestamps are
 * exposed separately for diagnostics.
 */
export async function computeSyncProviderHealth(
  env: Db,
  input: { tenantId: string; workspaceId: string; provider: SlackSyncProvider; now?: number },
): Promise<SyncProviderHealth> {
  const now = input.now ?? Date.now();
  const since24h = now - 24 * 60 * 60 * 1000;
  const scope = [input.tenantId, input.workspaceId, input.provider] as const;

  const [
    inboundRows,
    lastInboundRow,
    outboundMessageRows,
    outboundOperationRows,
    channelStateRows,
    dmStateRows,
    channelAttentionRows,
    dmAttentionRows,
    connectionRow,
  ] = await Promise.all([
    allRows(env,
      `SELECT status,COUNT(*) AS sinceStart,SUM(CASE WHEN received_at>=? THEN 1 ELSE 0 END) AS last24h
       FROM sync_inbound_events
       WHERE tenant_id=? AND workspace_id=? AND provider=?
       GROUP BY status`,
      [since24h, ...scope]),
    firstRow(env,
      `SELECT MAX(received_at) AS value FROM sync_inbound_events WHERE tenant_id=? AND workspace_id=? AND provider=?`,
      scope),
    allRows(env,
      `SELECT status,COUNT(*) AS count FROM sync_outbound_messages WHERE tenant_id=? AND workspace_id=? AND provider=? GROUP BY status`,
      scope),
    allRows(env,
      `SELECT status,COUNT(*) AS count FROM sync_outbound_operations WHERE tenant_id=? AND workspace_id=? AND provider=? GROUP BY status`,
      scope),
    allRows(env,
      `SELECT state,COUNT(*) AS count,MAX(last_event_at) AS last_event_at
       FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND provider=? AND active=1 GROUP BY state`,
      scope),
    allRows(env,
      `SELECT state,COUNT(*) AS count,MAX(last_event_at) AS last_event_at
       FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND provider=? AND active=1 GROUP BY state`,
      scope),
    allRows(env,
      `SELECT link_id AS id,state,retry_after_at,last_error
       FROM sync_channel_links
       WHERE tenant_id=? AND workspace_id=? AND provider=? AND active=1 AND
         (state IN ('paused','error') OR (retry_after_at IS NOT NULL AND retry_after_at>?))
       ORDER BY updated_at ASC`,
      [...scope, now]),
    allRows(env,
      `SELECT dm_link_id AS id,state,retry_after_at,last_error
       FROM sync_dm_links
       WHERE tenant_id=? AND workspace_id=? AND provider=? AND active=1 AND
         (state IN ('paused','error') OR (retry_after_at IS NOT NULL AND retry_after_at>?))
       ORDER BY updated_at ASC`,
      [...scope, now]),
    firstRow(env,
      `SELECT status FROM sync_connections WHERE tenant_id=? AND workspace_id=? AND provider=?`,
      scope),
  ]);

  const events24h = readInboundCounts(inboundRows, "last24h");
  const eventsSinceStart = readInboundCounts(inboundRows, "sinceStart");
  const eventVolume24h = countValues(events24h);
  const eventVolumeSinceStart = countValues(eventsSinceStart);
  const inboundPending = eventsSinceStart.received;
  const inboundBacklog = eventsSinceStart.received + eventsSinceStart.processing + eventsSinceStart.failed;
  const inboundDead = eventsSinceStart.dead;

  const messageCounts = readOutboundMessageCounts(outboundMessageRows);
  const operationCounts = readOutboundOperationCounts(outboundOperationRows);
  const outboundTotal = combineOutbound(messageCounts, operationCounts);

  const channelLinks = readLinkStateCounts(channelStateRows);
  const dmLinks = readLinkStateCounts(dmStateRows);
  const channelDetails = channelAttentionRows.map((row) => detailFromRow("channel", row));
  const dmDetails = dmAttentionRows.map((row) => detailFromRow("dm", row));
  const allDetails = [...channelDetails, ...dmDetails];
  const allAttentionLinks = allDetails.filter((detail) => detail.state === "paused" || detail.state === "error");
  const allRateLimited = allDetails.filter((detail) => detail.retryAfterAt !== null && detail.retryAfterAt > now);
  const attentionLinks = allAttentionLinks.slice(0, ATTENTION_DETAIL_LIMIT);
  const rateLimited = allRateLimited.slice(0, ATTENTION_DETAIL_LIMIT);
  const attentionReasonCounts = zeroReasonCounts();
  for (const detail of allAttentionLinks) attentionReasonCounts[detail.reasonCategory] += 1;

  const rateLimitedLinks = allRateLimited.filter((detail) => detail.kind === "channel").length;
  const rateLimitedDmLinks = allRateLimited.filter((detail) => detail.kind === "dm").length;
  const pausedLinks = channelLinks.counts.paused;
  const errorLinks = channelLinks.counts.error;
  const dmLinksTotal = countValues(dmLinks.counts);
  const dmLinksPaused = dmLinks.counts.paused;
  const lastInboundEventAt = nullableNumber(lastInboundRow?.value);
  const lastSyncedEventAt = maxNullable(channelLinks.lastEventAt, dmLinks.lastEventAt);
  const connectionStatus = connectionRow?.status === undefined || connectionRow?.status === null ? null : String(connectionRow.status);
  const remediation = remediationFor({
    inboundBacklog,
    inboundDead,
    outbound: outboundTotal,
    operationUnsupported: operationCounts.unsupported,
    rateLimitedCount: rateLimitedLinks + rateLimitedDmLinks,
    attentionReasonCounts,
    connectionStatus,
    errorLinks,
  });

  return {
    provider: input.provider,
    generatedAt: now,
    eventVolume24h,
    eventVolumeSinceStart,
    events24h,
    eventsSinceStart,
    inboundPending,
    inboundBacklog,
    inboundDead,
    inboundFailed: eventsSinceStart.failed,
    outboundPending: outboundTotal.pending,
    outboundSending: outboundTotal.sending,
    outboundUnknown: outboundTotal.unknown,
    outboundBlocked: outboundTotal.blocked,
    outboundFailed: outboundTotal.failed,
    operationPending: operationCounts.pending,
    operationUnsupported: operationCounts.unsupported,
    outbound: {
      messages: messageCounts,
      operations: operationCounts,
      total: outboundTotal,
    },
    channelLinkStates: channelLinks.counts,
    dmLinkStates: dmLinks.counts,
    rateLimitedLinks,
    rateLimitedDmLinks,
    rateLimited,
    rateLimitedTruncated: allRateLimited.length > ATTENTION_DETAIL_LIMIT,
    pausedLinks,
    errorLinks,
    attentionLinks,
    attentionLinksTruncated: allAttentionLinks.length > ATTENTION_DETAIL_LIMIT,
    attentionReasonCounts,
    dmLinksTotal,
    dmLinksPaused,
    lastEventAt: maxNullable(lastInboundEventAt, lastSyncedEventAt),
    lastInboundEventAt,
    lastSyncedEventAt,
    remediation,
  };
}

/** Compatibility-oriented settings helper used by the provider sync routes. */
export async function syncHealthSummary(
  env: Db,
  tenantId: string,
  workspaceId: string,
  provider: SlackSyncProvider,
  now?: number,
): Promise<SyncProviderHealth> {
  return await computeSyncProviderHealth(env, { tenantId, workspaceId, provider, now });
}
