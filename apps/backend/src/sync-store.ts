import type {
  SlackSyncChannelLink,
  SlackSyncConnection,
  SlackSyncDmLink,
  SlackSyncMemberAccount,
  SlackSyncOutbound,
} from "@shiba/shared";
import { randomHex } from "./mailbox-store.js";
import type { Env } from "./env.js";

type Db = Pick<Env, "AGENT_AUDIT">;
export class SyncStoreError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "SyncStoreError"; }
}
const bool = (value: unknown) => Number(value) === 1;
const nullable = (value: unknown) => value === null || value === undefined ? null : String(value);
const num = (value: unknown) => Number(value);

function connectionRow(row: Record<string, unknown>): SlackSyncConnection {
  return {
    connectionId: String(row.connection_id), workspaceId: String(row.workspace_id),
    provider: row.provider === "teams" ? "teams" : "slack", externalWorkspaceId: String(row.external_workspace_id),
    status: String(row.status) as SlackSyncConnection["status"], autoLink: bool(row.auto_link),
    connectedByUserId: String(row.connected_by_user_id), connectedAt: num(row.connected_at), updatedAt: num(row.updated_at),
    disconnectedAt: row.disconnected_at === null ? null : num(row.disconnected_at), lastError: nullable(row.last_error),
  };
}
function linkRow(row: Record<string, unknown>): SlackSyncChannelLink {
  return {
    linkId: String(row.link_id), connectionId: String(row.connection_id), externalChannelId: String(row.external_channel_id),
    externalChannelName: nullable(row.external_channel_name), roomId: String(row.room_id),
    state: String(row.state) as SlackSyncChannelLink["state"], autoLinked: bool(row.auto_linked),
    historyPercent: num(row.history_percent), historyComplete: bool(row.history_complete),
    retryAfterAt: row.retry_after_at === null ? null : num(row.retry_after_at),
    lastEventAt: row.last_event_at === null ? null : num(row.last_event_at), lastError: nullable(row.last_error),
    createdAt: num(row.created_at), updatedAt: num(row.updated_at), unlinkedAt: row.unlinked_at === null ? null : num(row.unlinked_at),
  };
}
function memberRow(row: Record<string, unknown>): SlackSyncMemberAccount {
  return {
    memberAccountId: String(row.member_account_id), externalUserId: String(row.external_user_id),
    scopes: JSON.parse(String(row.scopes_json)) as string[], status: String(row.status) as SlackSyncMemberAccount["status"],
    dmOptIn: bool(row.dm_opt_in), createdAt: num(row.created_at), updatedAt: num(row.updated_at),
    revokedAt: row.revoked_at === null ? null : num(row.revoked_at),
  };
}

function dmLinkRow(row: Record<string, unknown>): SlackSyncDmLink {
  return {
    dmLinkId: String(row.dm_link_id), connectionId: String(row.connection_id), memberAccountId: String(row.member_account_id),
    externalConversationId: String(row.external_conversation_id), externalConversationName: nullable(row.external_conversation_name),
    roomId: String(row.room_id), state: String(row.state) as SlackSyncDmLink["state"],
    historyPercent: num(row.history_percent), historyComplete: bool(row.history_complete),
    retryAfterAt: row.retry_after_at === null ? null : num(row.retry_after_at),
    lastEventAt: row.last_event_at === null ? null : num(row.last_event_at),
    lastPolledAt: row.last_polled_at === null ? null : num(row.last_polled_at),
    lastError: nullable(row.last_error), createdAt: num(row.created_at), updatedAt: num(row.updated_at),
    unlinkedAt: row.unlinked_at === null ? null : num(row.unlinked_at),
  };
}
function outboundRow(row: Record<string, unknown>): SlackSyncOutbound {
  return {
    outboundId: String(row.outbound_id), roomId: String(row.room_id), messageId: String(row.message_id),
    externalChannelId: String(row.external_channel_id), status: String(row.status) as SlackSyncOutbound["status"],
    externalMessageId: nullable(row.external_message_id), error: nullable(row.error), createdAt: num(row.created_at), updatedAt: num(row.updated_at),
  };
}
async function one<T extends Record<string, unknown>>(env: Db, sql: string, values: unknown[]): Promise<T | null> {
  return await env.AGENT_AUDIT.prepare(sql).bind(...values).first<T>() ?? null;
}
async function all<T extends Record<string, unknown>>(env: Db, sql: string, values: unknown[]): Promise<T[]> {
  const rows = await env.AGENT_AUDIT.prepare(sql).bind(...values).all<T>();
  return rows.results ?? [];
}

export async function connectionForWorkspace(env: Db, tenantId: string, workspaceId: string, provider = "slack") {
  const row = await one(env, "SELECT * FROM sync_connections WHERE tenant_id=? AND workspace_id=? AND provider=?", [tenantId, workspaceId, provider]);
  return row ? connectionRow(row) : null;
}
export async function connectionForExternalWorkspace(env: Db, provider: string, externalWorkspaceId: string) {
  const row = await one(env, "SELECT * FROM sync_connections WHERE provider=? AND external_workspace_id=?", [provider, externalWorkspaceId]);
  return row ? { connection: connectionRow(row), tenantId: String(row.tenant_id) } : null;
}
export async function connectWorkspaceSlackInstallation(env: Db, input: {
  tenantId: string; workspaceId: string; userId: string; installationId: string; teamId: string; autoLink?: boolean; now: number;
}): Promise<SlackSyncConnection> {
  const existingExternal = await connectionForExternalWorkspace(env, "slack", input.teamId);
  if (existingExternal && (existingExternal.tenantId !== input.tenantId || existingExternal.connection.workspaceId !== input.workspaceId))
    throw new SyncStoreError("Slack workspace is already connected to another Shiba workspace.", 409);
  const existing = await connectionForWorkspace(env, input.tenantId, input.workspaceId);
  if (existing && existing.externalWorkspaceId !== input.teamId)
    throw new SyncStoreError("This Shiba workspace is connected to a different Slack workspace.", 409);
  const id = existing?.connectionId ?? `sconn_${randomHex(12)}`;
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_connections (connection_id,tenant_id,workspace_id,provider,external_workspace_id,installation_id,status,auto_link,connected_by_user_id,connected_at,updated_at,disconnected_at,last_error)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL)
     ON CONFLICT(provider,external_workspace_id) DO UPDATE SET installation_id=excluded.installation_id,status='connected',
       auto_link=excluded.auto_link,updated_at=excluded.updated_at,disconnected_at=NULL,last_error=NULL`,
  ).bind(id, input.tenantId, input.workspaceId, "slack", input.teamId, input.installationId, "connected",
    input.autoLink === undefined ? (existing?.autoLink ? 1 : 0) : input.autoLink ? 1 : 0,
    input.userId, existing?.connectedAt ?? input.now, input.now).run();
  const row = await one(env, "SELECT * FROM sync_connections WHERE provider=? AND external_workspace_id=?", ["slack", input.teamId]);
  return row ? connectionRow(row) : Promise.reject(new SyncStoreError("Connection was not persisted.", 500));
}
export async function updateConnection(env: Db, tenantId: string, workspaceId: string, connectionId: string, patch: {
  status?: SlackSyncConnection["status"]; autoLink?: boolean; lastError?: string | null; now: number; disconnectedAt?: number | null;
}) {
  const current = await connectionForWorkspace(env, tenantId, workspaceId);
  if (!current || current.connectionId !== connectionId) throw new SyncStoreError("Connection not found.", 404);
  await env.AGENT_AUDIT.prepare(
    `UPDATE sync_connections SET status=?, auto_link=?, last_error=?, updated_at=?, disconnected_at=? WHERE connection_id=?`,
  ).bind(patch.status ?? current.status, (patch.autoLink ?? current.autoLink) ? 1 : 0,
    patch.lastError === undefined ? current.lastError : patch.lastError, patch.now,
    patch.disconnectedAt === undefined ? current.disconnectedAt : patch.disconnectedAt, connectionId).run();
}
export async function pauseLinksForConnection(env: Db, connectionId: string, now: number, state: "paused" | "error" = "paused", error: string | null = null) {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_channel_links SET state=?, last_error=?, updated_at=? WHERE connection_id=? AND active=1 AND state<>'unlinked'",
  ).bind(state, error, now, connectionId).run();
}
export async function resumeLinksForConnection(env: Db, connectionId: string, now: number) {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_channel_links SET state=CASE WHEN history_complete=1 THEN 'syncing' ELSE 'history' END, last_error=NULL, updated_at=? WHERE connection_id=? AND active=1 AND state='paused'",
  ).bind(now, connectionId).run();
}

export async function createChannelLink(env: Db, input: {
  tenantId: string; workspaceId: string; connectionId: string; channelId: string; channelName: string | null; roomId: string;
  userId: string; autoLinked?: boolean; history?: boolean; now: number; provider?: "slack" | "teams"; externalTeamId?: string | null; externalChannelType?: string | null;
}): Promise<SlackSyncChannelLink> {
  const id = `slink_${randomHex(12)}`;
  try {
    await env.AGENT_AUDIT.prepare(
      `INSERT INTO sync_channel_links (link_id,tenant_id,workspace_id,provider,connection_id,external_channel_id,external_channel_name,room_id,state,active,auto_linked,history_percent,history_complete,created_by_user_id,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,1,?,0,0,?,?,?)`,
    ).bind(id, input.tenantId, input.workspaceId, input.provider ?? "slack", input.connectionId, input.channelId, input.channelName, input.roomId,
      input.history === false ? "syncing" : "history", input.autoLinked ? 1 : 0, input.userId, input.now, input.now).run();
  } catch (error) {
    throw new SyncStoreError("That external channel or Shiba room is already linked.", 409);
  }
  if (input.externalTeamId !== undefined || input.externalChannelType !== undefined) {
    await env.AGENT_AUDIT.prepare("UPDATE sync_channel_links SET external_team_id=?, external_channel_type=? WHERE link_id=?")
      .bind(input.externalTeamId ?? null, input.externalChannelType ?? null, id).run().catch(() => undefined);
  }
  return (await linkById(env, input.tenantId, input.workspaceId, id))!;
}
export async function linkById(env: Db, tenantId: string, workspaceId: string, linkId: string) {
  const row = await one(env, "SELECT * FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND link_id=?", [tenantId, workspaceId, linkId]);
  return row ? linkRow(row) : null;
}
export async function activeLinkForChannel(env: Db, tenantId: string, workspaceId: string, connectionId: string, channelId: string) {
  const row = await one(env, "SELECT * FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND connection_id=? AND external_channel_id=? AND active=1", [tenantId, workspaceId, connectionId, channelId]);
  return row ? linkRow(row) : null;
}
export async function listChannelLinks(env: Db, tenantId: string, workspaceId: string, connectionId?: string) {
  const rows = connectionId
    ? await all(env, "SELECT * FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND connection_id=? ORDER BY created_at", [tenantId, workspaceId, connectionId])
    : await all(env, "SELECT * FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? ORDER BY created_at", [tenantId, workspaceId]);
  return rows.map(linkRow);
}
export async function updateChannelLink(env: Db, tenantId: string, workspaceId: string, linkId: string, patch: Partial<{
  state: SlackSyncChannelLink["state"]; historyCursor: string | null; historyPercent: number; historyComplete: boolean;
  retryAfterAt: number | null; lastEventAt: number | null; lastError: string | null; now: number;
}>): Promise<void> {
  const current = await linkById(env, tenantId, workspaceId, linkId);
  if (!current) throw new SyncStoreError("Channel link not found.", 404);
  await env.AGENT_AUDIT.prepare(
    `UPDATE sync_channel_links SET state=?, history_cursor=?, history_percent=?, history_complete=?, retry_after_at=?, last_event_at=?, last_error=?, updated_at=? WHERE tenant_id=? AND workspace_id=? AND link_id=?`,
  ).bind(patch.state ?? current.state,
    patch.historyCursor === undefined ? await rawLinkColumn(env, linkId, "history_cursor") : patch.historyCursor,
    patch.historyPercent ?? current.historyPercent, (patch.historyComplete ?? current.historyComplete) ? 1 : 0,
    patch.retryAfterAt === undefined ? current.retryAfterAt : patch.retryAfterAt,
    patch.lastEventAt === undefined ? current.lastEventAt : patch.lastEventAt,
    patch.lastError === undefined ? current.lastError : patch.lastError,
    patch.now ?? Date.now(), tenantId, workspaceId, linkId).run();
}
async function rawLinkColumn(env: Db, linkId: string, column: "history_cursor"): Promise<string | null> {
  const row = await one(env, `SELECT ${column} AS value FROM sync_channel_links WHERE link_id=?`, [linkId]);
  return row?.value === null || row?.value === undefined ? null : String(row.value);
}
export async function unlinkChannel(env: Db, tenantId: string, workspaceId: string, linkId: string, now: number) {
  const result = await env.AGENT_AUDIT.prepare(
    "UPDATE sync_channel_links SET state='unlinked', active=0, unlinked_at=?, updated_at=? WHERE tenant_id=? AND workspace_id=? AND link_id=? AND active=1",
  ).bind(now, now, tenantId, workspaceId, linkId).run();
  if (Number(result.meta?.changes ?? 0) !== 1) throw new SyncStoreError("Channel link not found.", 404);
}

export async function upsertSyncIdentity(env: Db, input: {
  tenantId: string; workspaceId: string; connectionId: string; externalUserId: string; shibaUserId?: string | null; displayName?: string | null; avatarUrl?: string | null; now: number; provider?: "slack" | "teams";
}) {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_identities (tenant_id,workspace_id,provider,connection_id,external_user_id,shiba_user_id,display_name,avatar_url,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,provider,connection_id,external_user_id)
     DO UPDATE SET shiba_user_id=COALESCE(excluded.shiba_user_id,sync_identities.shiba_user_id),display_name=COALESCE(excluded.display_name,sync_identities.display_name),avatar_url=COALESCE(excluded.avatar_url,sync_identities.avatar_url),updated_at=excluded.updated_at`,
  ).bind(input.tenantId, input.workspaceId, input.provider ?? "slack", input.connectionId, input.externalUserId, input.shibaUserId ?? null, input.displayName ?? null, input.avatarUrl ?? null, input.now).run();
}
export async function syncIdentityMap(env: Db, tenantId: string, workspaceId: string, connectionId: string) {
  const rows = await all(env, "SELECT external_user_id,shiba_user_id,display_name FROM sync_identities WHERE tenant_id=? AND workspace_id=? AND connection_id=?", [tenantId, workspaceId, connectionId]);
  return new Map(rows.map((row) => [String(row.external_user_id), { shibaUserId: nullable(row.shiba_user_id), displayName: nullable(row.display_name) }]));
}

export async function recordInboundEvent(env: Db, input: {
  provider: string; externalWorkspaceId: string; eventId: string; connectionId: string | null; tenantId: string | null; workspaceId: string | null; payloadJson: string; now: number;
}): Promise<"new" | "duplicate"> {
  const result = await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO sync_inbound_events (provider,external_workspace_id,event_id,connection_id,tenant_id,workspace_id,payload_json,status,attempts,received_at)
     VALUES (?,?,?,?,?,?,?,'received',0,?)`,
  ).bind(input.provider, input.externalWorkspaceId, input.eventId, input.connectionId, input.tenantId, input.workspaceId, input.payloadJson, input.now).run();
  return Number(result.meta?.changes ?? 0) === 1 ? "new" : "duplicate";
}
export async function inboundEvent(env: Db, provider: string, externalWorkspaceId: string, eventId: string) {
  return await one(env, "SELECT * FROM sync_inbound_events WHERE provider=? AND external_workspace_id=? AND event_id=?", [provider, externalWorkspaceId, eventId]);
}
/** Atomically claim one retryable delivery. A crashed processor becomes eligible after its lease. */
export async function claimInboundEvent(env: Db, provider: string, externalWorkspaceId: string, eventId: string, now: number, leaseMs = 60_000): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare(
    `UPDATE sync_inbound_events SET status='processing', attempts=attempts+1, processing_at=?, error=NULL
     WHERE provider=? AND external_workspace_id=? AND event_id=? AND attempts<8 AND
       (status IN ('received','failed') OR (status='processing' AND COALESCE(processing_at,0)< ?))`,
  ).bind(now, provider, externalWorkspaceId, eventId, now - leaseMs).run();
  return Number(result.meta?.changes ?? 0) === 1;
}
export async function markInboundEvent(env: Db, provider: string, externalWorkspaceId: string, eventId: string, status: "processed" | "ignored" | "failed" | "dead", error: string | null = null) {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_inbound_events SET status=?, error=?, processing_at=NULL, processed_at=CASE WHEN ? IN ('processed','ignored') THEN ? ELSE processed_at END WHERE provider=? AND external_workspace_id=? AND event_id=?",
  ).bind(status, error, status, Date.now(), provider, externalWorkspaceId, eventId).run();
}
export async function retryableInboundEvents(env: Db, now: number, limit = 10) {
  return await all(env,
    `SELECT provider,external_workspace_id,event_id FROM sync_inbound_events
     WHERE attempts<8 AND (status IN ('received','failed') OR (status='processing' AND COALESCE(processing_at,0)< ?))
     ORDER BY received_at LIMIT ?`, [now - 60_000, limit]);
}
export async function revokeSyncForExternalWorkspace(env: Db, externalWorkspaceId: string, now: number, status: "revoked" | "paused" = "revoked", error = "Slack installation revoked.") {
  const rows = await all(env, "SELECT connection_id,tenant_id,workspace_id FROM sync_connections WHERE provider='slack' AND external_workspace_id=?", [externalWorkspaceId]);
  for (const row of rows) {
    const connectionId = String(row.connection_id);
    await env.AGENT_AUDIT.batch([
      env.AGENT_AUDIT.prepare("UPDATE sync_connections SET status=?, last_error=?, updated_at=?, disconnected_at=? WHERE connection_id=?").bind(status, error, now, now, connectionId),
      env.AGENT_AUDIT.prepare("UPDATE sync_channel_links SET state='paused', last_error=?, updated_at=? WHERE connection_id=? AND active=1 AND state<>'unlinked'").bind(error, now, connectionId),
      env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET status='revoked', token_cipher=NULL, token_key_id=NULL, revoked_at=?, updated_at=? WHERE connection_id=? AND status='active'").bind(now, now, connectionId),
      env.AGENT_AUDIT.prepare("UPDATE sync_outbound_messages SET status='blocked', error=?, updated_at=? WHERE connection_id=? AND status IN ('pending','sending')").bind(error, now, connectionId),
    ]);
  }
}
export async function revokeSyncMemberExternalUsers(env: Db, externalWorkspaceId: string, externalUserIds: readonly string[], now: number): Promise<number> {
  if (externalUserIds.length === 0) return 0;
  const rows = await all(env,
    `SELECT member_account_id,tenant_id,workspace_id FROM sync_member_accounts
     WHERE provider='slack' AND external_workspace_id=? AND status='active' AND external_user_id IN (SELECT value FROM json_each(?))`,
    [externalWorkspaceId, JSON.stringify(externalUserIds)]);
  for (const row of rows) {
    await env.AGENT_AUDIT.batch([
      env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET status='revoked', token_cipher=NULL, token_key_id=NULL, revoked_at=?, updated_at=? WHERE member_account_id=?").bind(now, now, String(row.member_account_id)),
      env.AGENT_AUDIT.prepare("UPDATE sync_outbound_messages SET status='blocked', error='Slack member token revoked.', updated_at=? WHERE member_account_id=? AND status IN ('pending','sending')").bind(now, String(row.member_account_id)),
    ]);
  }
  return rows.length;
}
export async function syncConnectionInstallationActive(env: Db, connectionId: string): Promise<boolean> {
  const row = await one(env,
    `SELECT 1 AS active FROM sync_connections c JOIN slack_installations i ON i.id=c.installation_id
     WHERE c.connection_id=? AND c.status='connected' AND i.state='active' AND i.token_cipher IS NOT NULL`, [connectionId]);
  return row !== null;
}

export async function findMappedMessage(env: Db, tenantId: string, workspaceId: string, channelId: string, externalTs: string, provider: "slack" | "teams" = "slack") {
  return await one(env, "SELECT * FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND provider=? AND external_channel_id=? AND external_message_id=?", [tenantId, workspaceId, provider, channelId, externalTs]);
}
export async function recordMappedMessage(env: Db, input: {
  tenantId: string; workspaceId: string; connectionId: string; linkId: string; channelId: string; externalTs: string; threadTs: string | null;
  externalUserId: string | null; roomId: string; messageId: string; direction: "inbound" | "outbound"; now: number; provider?: "slack" | "teams";
}) {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_message_map (tenant_id,workspace_id,provider,connection_id,link_id,external_channel_id,external_message_id,external_thread_ts,external_user_id,room_id,message_id,direction,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,provider,external_channel_id,external_message_id) DO UPDATE SET updated_at=excluded.updated_at`,
  ).bind(input.tenantId, input.workspaceId, input.provider ?? "slack", input.connectionId, input.linkId, input.channelId, input.externalTs, input.threadTs,
    input.externalUserId, input.roomId, input.messageId, input.direction, input.now, input.now).run();
  if (!input.threadTs && input.direction === "inbound") {
    await env.AGENT_AUDIT.prepare(
      `UPDATE collaboration_messages SET thread_root_id=?
       WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id IN
         (SELECT message_id FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND provider=? AND external_channel_id=? AND external_thread_ts=? AND message_id<>'')
         AND (thread_root_id IS NULL OR thread_root_id<>?)`,
    ).bind(input.messageId, input.tenantId, input.workspaceId, input.roomId, input.tenantId, input.workspaceId, input.provider ?? "slack", input.channelId, input.externalTs, input.messageId).run();
  }
}
export async function markMappedMessageDeleted(env: Db, tenantId: string, workspaceId: string, channelId: string, externalTs: string, now: number, provider: "slack" | "teams" = "slack") {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_message_map SET deleted_at=?, updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider=? AND external_channel_id=? AND external_message_id=?",
  ).bind(now, now, tenantId, workspaceId, provider, channelId, externalTs).run();
}

export async function memberAccountForUser(env: Db, tenantId: string, workspaceId: string, userId: string, provider: "slack" | "teams" = "slack") {
  const row = await one(env, "SELECT * FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=?", [tenantId, workspaceId, provider, userId]);
  return row ? memberRow(row) : null;
}
export async function upsertMemberAccount(env: Db, input: {
  memberAccountId: string; tenantId: string; workspaceId: string; connectionId: string; externalWorkspaceId: string; userId: string; nativeAccountId: string;
  externalUserId: string; scopes: string[]; tokenKeyId: string; tokenCipher: string; now: number; provider?: "slack" | "teams";
}) {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_member_accounts (member_account_id,tenant_id,workspace_id,provider,connection_id,external_workspace_id,user_id,native_account_id,external_user_id,scopes_json,status,dm_opt_in,token_key_id,token_cipher,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?, 'active',0,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,provider,user_id) DO UPDATE SET connection_id=excluded.connection_id,external_workspace_id=excluded.external_workspace_id,native_account_id=excluded.native_account_id,external_user_id=excluded.external_user_id,scopes_json=excluded.scopes_json,status='active',token_key_id=excluded.token_key_id,token_cipher=excluded.token_cipher,updated_at=excluded.updated_at,revoked_at=NULL`,
  ).bind(input.memberAccountId, input.tenantId, input.workspaceId, input.provider ?? "slack", input.connectionId, input.externalWorkspaceId, input.userId,
    input.nativeAccountId, input.externalUserId, JSON.stringify(input.scopes), input.tokenKeyId, input.tokenCipher, input.now, input.now).run();
  await upsertSyncIdentity(env, { tenantId: input.tenantId, workspaceId: input.workspaceId, connectionId: input.connectionId, externalUserId: input.externalUserId, shibaUserId: input.userId, now: input.now, provider: input.provider ?? "slack" });
}
export async function disconnectMemberAccount(env: Db, tenantId: string, workspaceId: string, userId: string, now: number, provider: "slack" | "teams" = "slack") {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_member_accounts SET status='disconnected', token_cipher=NULL, token_key_id=NULL, revoked_at=?, updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=? AND status='active'",
  ).bind(now, now, tenantId, workspaceId, provider, userId).run();
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `UPDATE sync_outbound_messages SET status='blocked', error='External account disconnected.', updated_at=?
       WHERE tenant_id=? AND workspace_id=? AND status IN ('pending','sending') AND member_account_id IN
         (SELECT member_account_id FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=?)`,
    ).bind(now, tenantId, workspaceId, tenantId, workspaceId, provider, userId),
    env.AGENT_AUDIT.prepare(
      `UPDATE sync_dm_links SET state='paused', last_error='External account disconnected.', updated_at=?
       WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=? AND active=1 AND state<>'unlinked'`,
    ).bind(now, tenantId, workspaceId, provider, userId),
    env.AGENT_AUDIT.prepare(
      `UPDATE sync_outbound_operations SET status='blocked', error='External account disconnected.', updated_at=?
       WHERE tenant_id=? AND workspace_id=? AND provider=? AND status IN ('pending','sending') AND member_account_id IN
         (SELECT member_account_id FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=?)`,
    ).bind(now, tenantId, workspaceId, provider, tenantId, workspaceId, provider, userId),
  ]);
}

export async function createOutboundMessage(env: Db, input: {
  tenantId: string; workspaceId: string; connectionId: string; linkId: string; roomId: string; messageId: string; memberAccountId: string;
  channelId: string; threadRootMessageId: string | null; body: string; now: number; provider?: "slack" | "teams";
}) {
  try {
    await env.AGENT_AUDIT.prepare(
      `INSERT INTO sync_outbound_messages (outbound_id,tenant_id,workspace_id,provider,connection_id,link_id,room_id,message_id,member_account_id,external_channel_id,thread_root_message_id,body,status,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'pending',?,?)`,
    ).bind(`sout_${randomHex(12)}`, input.tenantId, input.workspaceId, input.provider ?? "slack", input.connectionId, input.linkId, input.roomId, input.messageId,
      input.memberAccountId, input.channelId, input.threadRootMessageId, input.body, input.now, input.now).run();
  } catch {
    // Message ids are unique. A repeated notification is a no-op rather than a second Slack write.
  }
}
export async function listOutboundForUser(env: Db, tenantId: string, workspaceId: string, userId: string) {
  const rows = await all(env,
    `SELECT o.* FROM sync_outbound_messages o JOIN sync_member_accounts a ON a.tenant_id=o.tenant_id AND a.workspace_id=o.workspace_id AND a.member_account_id=o.member_account_id
     WHERE o.tenant_id=? AND o.workspace_id=? AND a.user_id=? ORDER BY o.created_at DESC LIMIT 50`, [tenantId, workspaceId, userId]);
  return rows.map(outboundRow);
}
export async function pendingOutbound(env: Db, limit = 10, provider?: "slack" | "teams") {
  if (provider) return await all(env, "SELECT * FROM sync_outbound_messages WHERE status='pending' AND provider=? ORDER BY created_at LIMIT ?", [provider, limit]);
  return await all(env, "SELECT * FROM sync_outbound_messages WHERE status='pending' ORDER BY created_at LIMIT ?", [limit]);
}
export async function staleSendingOutbound(env: Db, now: number, limit = 10, provider?: "slack" | "teams") {
  if (provider) return await all(env,
    "SELECT outbound_id FROM sync_outbound_messages WHERE status='sending' AND provider=? AND updated_at<? ORDER BY updated_at LIMIT ?",
    [provider, now - 60_000, limit],
  );
  return await all(env,
    "SELECT outbound_id FROM sync_outbound_messages WHERE status='sending' AND updated_at<? ORDER BY updated_at LIMIT ?",
    [now - 60_000, limit],
  );
}
export async function claimOutbound(env: Db, outboundId: string, now: number) {
  const result = await env.AGENT_AUDIT.prepare(
    "UPDATE sync_outbound_messages SET status='sending', updated_at=? WHERE outbound_id=? AND status='pending'",
  ).bind(now, outboundId).run();
  return Number(result.meta?.changes ?? 0) === 1;
}
export async function finishOutbound(env: Db, outboundId: string, patch: { status: "sent" | "failed" | "unknown" | "blocked"; externalTs?: string | null; error?: string | null; now: number }) {
  await env.AGENT_AUDIT.prepare(
    "UPDATE sync_outbound_messages SET status=?, external_message_id=COALESCE(?,external_message_id), error=?, updated_at=?, sent_at=CASE WHEN ?='sent' THEN ? ELSE sent_at END WHERE outbound_id=?",
  ).bind(patch.status, patch.externalTs ?? null, patch.error ?? null, patch.now, patch.status, patch.now, outboundId).run();
}
export async function outboundById(env: Db, outboundId: string) {
  return await one(env, "SELECT * FROM sync_outbound_messages WHERE outbound_id=?", [outboundId]);
}


export async function listDmLinksForConnection(env: Db, tenantId: string, workspaceId: string, connectionId: string): Promise<SlackSyncDmLink[]> {
  const rows = await all(env,
    "SELECT * FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND connection_id=? AND active=1 ORDER BY updated_at DESC LIMIT 100",
    [tenantId, workspaceId, connectionId]);
  return rows.map(dmLinkRow);
}
export async function listDmLinksForUser(env: Db, tenantId: string, workspaceId: string, userId: string, provider: "slack" | "teams" = "slack"): Promise<SlackSyncDmLink[]> {
  const rows = await all(env,
    "SELECT * FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=? AND active=1 ORDER BY updated_at DESC LIMIT 100",
    [tenantId, workspaceId, provider, userId]);
  return rows.map(dmLinkRow);
}
export async function dmLinkByRoom(env: Db, tenantId: string, workspaceId: string, roomId: string) {
  return await one(env, "SELECT * FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND room_id=? AND active=1", [tenantId, workspaceId, roomId]);
}
export async function dmLinkById(env: Db, dmLinkId: string) {
  return await one(env, "SELECT * FROM sync_dm_links WHERE dm_link_id=?", [dmLinkId]);
}
export async function upsertDmLink(env: Db, input: {
  dmLinkId?: string; tenantId: string; workspaceId: string; provider: "slack" | "teams"; connectionId: string; memberAccountId: string;
  userId: string; externalConversationId: string; externalConversationName?: string | null; roomId: string; now: number;
}): Promise<string> {
  const id = input.dmLinkId ?? `sdml_${randomHex(12)}`;
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_dm_links (dm_link_id,tenant_id,workspace_id,provider,connection_id,member_account_id,user_id,external_conversation_id,external_conversation_name,room_id,state,active,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?, 'syncing',1,?,?)
     ON CONFLICT(tenant_id,workspace_id,provider,member_account_id,external_conversation_id) WHERE active=1
     DO UPDATE SET external_conversation_name=COALESCE(excluded.external_conversation_name,sync_dm_links.external_conversation_name),room_id=excluded.room_id,state=CASE WHEN sync_dm_links.state='paused' THEN 'syncing' ELSE sync_dm_links.state END,updated_at=excluded.updated_at`,
  ).bind(id,input.tenantId,input.workspaceId,input.provider,input.connectionId,input.memberAccountId,input.userId,input.externalConversationId,input.externalConversationName??null,input.roomId,input.now,input.now).run();
  const row = await one(env,"SELECT dm_link_id FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND provider=? AND member_account_id=? AND external_conversation_id=? AND active=1",[input.tenantId,input.workspaceId,input.provider,input.memberAccountId,input.externalConversationId]);
  if (!row) throw new SyncStoreError("DM link could not be created.", 500);
  return String(row.dm_link_id);
}
export async function updateDmLink(env: Db, dmLinkId: string, patch: Partial<{
  state: SlackSyncDmLink["state"]; liveCursor: string | null; historyCursor: string | null; historyPercent: number; historyComplete: boolean;
  retryAfterAt: number | null; lastEventAt: number | null; lastPolledAt: number | null; lastError: string | null; now: number;
}>) {
  const row = await one(env,"SELECT * FROM sync_dm_links WHERE dm_link_id=?",[dmLinkId]);
  if (!row) throw new SyncStoreError("DM link not found.",404);
  const value=(key:string, fallback:unknown)=>patch[key as keyof typeof patch]===undefined?fallback:patch[key as keyof typeof patch];
  await env.AGENT_AUDIT.prepare(
    `UPDATE sync_dm_links SET state=?,live_cursor=?,history_cursor=?,history_percent=?,history_complete=?,retry_after_at=?,last_event_at=?,last_polled_at=?,last_error=?,updated_at=? WHERE dm_link_id=?`,
  ).bind(value("state",row.state),value("liveCursor",row.live_cursor),value("historyCursor",row.history_cursor),value("historyPercent",num(row.history_percent)),(value("historyComplete",bool(row.history_complete))?1:0),value("retryAfterAt",row.retry_after_at),value("lastEventAt",row.last_event_at),value("lastPolledAt",row.last_polled_at),value("lastError",row.last_error),patch.now??Date.now(),dmLinkId).run();
}
export async function setDmConsent(env: Db, input: {tenantId:string;workspaceId:string;userId:string;provider:"slack"|"teams";enabled:boolean;now:number}): Promise<void> {
  const account = await memberAccountForUser(env,input.tenantId,input.workspaceId,input.userId,input.provider);
  if (!account || account.status !== "active") throw new SyncStoreError("External member account is not connected.",409);
  await env.AGENT_AUDIT.prepare(
    `UPDATE sync_member_accounts SET dm_opt_in=?,dm_consent_at=CASE WHEN ?=1 THEN ? ELSE dm_consent_at END,dm_revoked_at=CASE WHEN ?=0 THEN ? ELSE NULL END,dm_last_error=NULL,updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=? AND status='active'`,
  ).bind(input.enabled?1:0,input.enabled?1:0,input.now,input.enabled?1:0,input.now,input.now,input.tenantId,input.workspaceId,input.provider,input.userId).run();
  if (input.enabled) {
    await env.AGENT_AUDIT.prepare(
      `UPDATE sync_dm_links SET state='syncing',last_error=NULL,updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=? AND active=1 AND state='paused'`,
    ).bind(input.now,input.tenantId,input.workspaceId,input.provider,input.userId).run();
  } else {
    await env.AGENT_AUDIT.batch([
      env.AGENT_AUDIT.prepare(
        `UPDATE sync_dm_links SET state='paused',last_error='DM sync consent revoked.',updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=? AND active=1 AND state<>'unlinked'`,
      ).bind(input.now,input.tenantId,input.workspaceId,input.provider,input.userId),
      env.AGENT_AUDIT.prepare(
        `UPDATE sync_outbound_operations SET status='blocked',error='DM sync consent revoked.',updated_at=? WHERE tenant_id=? AND workspace_id=? AND provider=? AND status IN ('pending','sending') AND dm_link_id IN (SELECT dm_link_id FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=?)`,
      ).bind(input.now,input.tenantId,input.workspaceId,input.provider,input.tenantId,input.workspaceId,input.provider,input.userId),
    ]);
  }
}
export async function pauseDmLinksForMember(env: Db, memberAccountId: string, now: number, error: string) {
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare("UPDATE sync_dm_links SET state='paused',last_error=?,updated_at=? WHERE member_account_id=? AND active=1 AND state<>'unlinked'").bind(error,now,memberAccountId),
    env.AGENT_AUDIT.prepare("UPDATE sync_outbound_operations SET status='blocked',error=?,updated_at=? WHERE member_account_id=? AND status IN ('pending','sending')").bind(error,now,memberAccountId),
  ]);
}
export async function dueDmPollAccounts(env: Db, provider: "slack"|"teams", now: number, limit = 5) {
  return await all(env,
    `SELECT * FROM sync_member_accounts WHERE provider=? AND status='active' AND dm_opt_in=1 AND token_cipher IS NOT NULL
       AND COALESCE(dm_last_poll_at,0)< ? ORDER BY COALESCE(dm_last_poll_at,0) ASC LIMIT ?`,
    [provider, now - 240_000, limit]);
}
export async function markDmAccountPolled(env: Db, memberAccountId: string, now: number, cursor: string | null, error: string | null) {
  await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_last_poll_at=?,dm_poll_cursor=COALESCE(?,dm_poll_cursor),dm_last_error=?,updated_at=? WHERE member_account_id=?")
    .bind(now,cursor,error,now,memberAccountId).run();
}

export async function queueOutboundOperation(env: Db, input: {
  tenantId:string;workspaceId:string;provider:"slack"|"teams";connectionId:string;linkId?:string|null;dmLinkId?:string|null;roomId:string;messageId:string;memberAccountId:string;
  externalChannelId:string;externalMessageId?:string|null;kind:"edit"|"delete"|"reaction_add"|"reaction_remove"|"attachment";operationKey:string;payload:unknown;now:number;
}) {
  await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO sync_outbound_operations (operation_id,tenant_id,workspace_id,provider,connection_id,link_id,dm_link_id,room_id,message_id,member_account_id,external_channel_id,external_message_id,kind,operation_key,payload_json,status,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending',?,?)`,
  ).bind(`sop_${randomHex(12)}`,input.tenantId,input.workspaceId,input.provider,input.connectionId,input.linkId??null,input.dmLinkId??null,input.roomId,input.messageId,input.memberAccountId,input.externalChannelId,input.externalMessageId??null,input.kind,input.operationKey,JSON.stringify(input.payload),input.now,input.now).run();
}
export async function pendingOutboundOperations(env: Db, limit = 20) {
  return await all(env,"SELECT * FROM sync_outbound_operations WHERE status='pending' ORDER BY created_at LIMIT ?",[limit]);
}
export async function claimOutboundOperation(env: Db, operationId: string, now: number) {
  const result = await env.AGENT_AUDIT.prepare("UPDATE sync_outbound_operations SET status='sending',updated_at=? WHERE operation_id=? AND status='pending'").bind(now,operationId).run();
  return Number(result.meta?.changes??0)===1;
}
export async function finishOutboundOperation(env: Db, operationId: string, patch: {status:"sent"|"failed"|"unknown"|"blocked"|"unsupported";error?:string|null;now:number;externalMessageId?:string|null}) {
  await env.AGENT_AUDIT.prepare("UPDATE sync_outbound_operations SET status=?,error=?,external_message_id=COALESCE(?,external_message_id),updated_at=?,sent_at=CASE WHEN ?='sent' THEN ? ELSE sent_at END WHERE operation_id=?")
    .bind(patch.status,patch.error??null,patch.externalMessageId??null,patch.now,patch.status,patch.now,operationId).run();
}
export async function recordAttachment(env: Db, input: {
  tenantId:string;workspaceId:string;provider:"slack"|"teams";connectionId:string;linkId?:string|null;dmLinkId?:string|null;roomId:string;messageId:string;direction:"inbound"|"outbound";
  externalMessageId?:string|null;externalFileId?:string|null;fileName:string;mime:string;sizeBytes:number;sha256?:string|null;r2Key?:string|null;status:"pending"|"mirrored"|"skipped"|"failed"|"deleted";error?:string|null;now:number;
}) {
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO sync_attachments (attachment_id,tenant_id,workspace_id,provider,connection_id,link_id,dm_link_id,room_id,message_id,direction,external_message_id,external_file_id,file_name,mime,size_bytes,sha256,r2_key,status,error,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,workspace_id,provider,external_message_id,external_file_id) DO UPDATE SET sha256=COALESCE(excluded.sha256,sync_attachments.sha256),r2_key=COALESCE(excluded.r2_key,sync_attachments.r2_key),status=excluded.status,error=excluded.error,updated_at=excluded.updated_at`,
  ).bind(`satt_${randomHex(12)}`,input.tenantId,input.workspaceId,input.provider,input.connectionId,input.linkId??null,input.dmLinkId??null,input.roomId,input.messageId,input.direction,input.externalMessageId??null,input.externalFileId??null,input.fileName,input.mime,input.sizeBytes,input.sha256??null,input.r2Key??null,input.status,input.error??null,input.now,input.now).run();
}
export async function listAttachmentsForMessage(env: Db, tenantId: string, workspaceId: string, roomId: string, messageId: string) {
  return await all(env,"SELECT attachment_id,direction,file_name,mime,size_bytes,sha256,status,error,created_at,updated_at FROM sync_attachments WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=? ORDER BY created_at",[tenantId,workspaceId,roomId,messageId]);
}
