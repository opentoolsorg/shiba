import { attachMessageV2Metadata } from "./collaboration-mentions.js";
import { humanActorId } from "./collaboration-store.js";
import { ensureCollabV2Migrated } from "./collaboration-v2-store.js";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";
import { openSlackSecret } from "./slack-installations-crypto.js";
import { slackMrkdwnToCollaboration, slackTsMillis, syncedSlackMessageId } from "./slack-sync.js";
import {
  findMappedMessage,
  finishOutbound,
  markMappedMessageDeleted,
  recordMappedMessage,
  syncConnectionInstallationActive,
  syncIdentityMap,
  upsertSyncIdentity,
} from "./sync-store.js";

type Db = Pick<Env, "AGENT_AUDIT">;
type Fetch = typeof fetch;

const API = "https://slack.com/api";
const TIMEOUT_MS = 10_000;
const MAX_OPERATION_PAYLOAD_BYTES = 16_000;
const MAX_ATTACHMENTS_PER_MESSAGE = 10;
const MEMBER_CAPS = JSON.stringify(["room.read", "message.send"]);
const PLACEHOLDER_CAPS = JSON.stringify(["room.read"]);

export const SLACK_DM_READ_SCOPES = Object.freeze(["im:read", "im:history", "mpim:read", "mpim:history", "reactions:read"] as const);
export const SLACK_DM_WRITE_SCOPES = Object.freeze(["chat:write", "im:write", "mpim:write", "reactions:write"] as const);
export const SLACK_ATTACHMENT_READ_SCOPES = Object.freeze(["files:read"] as const);
export const SLACK_ATTACHMENT_WRITE_SCOPES = Object.freeze(["files:write"] as const);
export const SLACK_DM_SYNC_SCOPES = Object.freeze([...SLACK_DM_READ_SCOPES, ...SLACK_DM_WRITE_SCOPES, ...SLACK_ATTACHMENT_READ_SCOPES, ...SLACK_ATTACHMENT_WRITE_SCOPES] as const);

export interface SlackDmScopeCheck {
  requiredScopes: string[];
  missingScopes: string[];
  missingReadScopes: string[];
  missingWriteScopes: string[];
  missingAttachmentReadScopes: string[];
  missingAttachmentWriteScopes: string[];
  canPoll: boolean;
  canWrite: boolean;
  canMirrorAttachments: boolean;
  canUploadAttachments: boolean;
  requiresReauthorization: boolean;
}
function scopeSet(scopes: readonly string[]): Set<string> {
  return new Set(scopes.flatMap((scope) => scope.split(",")).map((scope) => scope.trim()).filter(Boolean));
}
function missing(granted: ReadonlySet<string>, required: readonly string[]): string[] {
  return required.filter((scope) => !granted.has(scope));
}
/** Small scope checker for the parent OAuth flow. Read scopes gate polling; the complete result also covers writes and files. */
export function checkSlackDmScopes(scopesInput: readonly string[], options: { includeWrite?: boolean; includeAttachments?: boolean } = {}): SlackDmScopeCheck {
  const granted = scopeSet(scopesInput);
  const includeWrite = options.includeWrite ?? true;
  const includeAttachments = options.includeAttachments ?? true;
  const missingReadScopes = missing(granted, SLACK_DM_READ_SCOPES);
  const missingWriteScopes = includeWrite ? missing(granted, SLACK_DM_WRITE_SCOPES) : [];
  const missingAttachmentReadScopes = includeAttachments ? missing(granted, SLACK_ATTACHMENT_READ_SCOPES) : [];
  const missingAttachmentWriteScopes = includeAttachments ? missing(granted, SLACK_ATTACHMENT_WRITE_SCOPES) : [];
  const requiredScopes = [
    ...SLACK_DM_READ_SCOPES,
    ...(includeWrite ? SLACK_DM_WRITE_SCOPES : []),
    ...(includeAttachments ? SLACK_ATTACHMENT_READ_SCOPES : []),
    ...(includeAttachments ? SLACK_ATTACHMENT_WRITE_SCOPES : []),
  ];
  const missingScopes = [...missingReadScopes, ...missingWriteScopes, ...missingAttachmentReadScopes, ...missingAttachmentWriteScopes];
  return {
    requiredScopes,
    missingScopes,
    missingReadScopes,
    missingWriteScopes,
    missingAttachmentReadScopes,
    missingAttachmentWriteScopes,
    canPoll: missingReadScopes.length === 0,
    canWrite: missingWriteScopes.length === 0,
    canMirrorAttachments: missing(granted, SLACK_ATTACHMENT_READ_SCOPES).length === 0,
    canUploadAttachments: missing(granted, SLACK_ATTACHMENT_WRITE_SCOPES).length === 0,
    requiresReauthorization: missingScopes.length > 0,
  };
}

export class SlackAdvancedRateLimitedError extends Error {
  constructor(readonly retryAfterMs: number) {
    super("Slack rate limited.");
    this.name = "SlackAdvancedRateLimitedError";
  }
}
export class SlackApiOutcomeError extends Error {
  constructor(message: string, readonly outcomeKnown: boolean, readonly retryAfterMs: number | null = null) {
    super(message);
    this.name = "SlackApiOutcomeError";
  }
}
function cleanError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Slack sync failed.";
  return raw
    .replace(/xox[a-zA-Z]-[A-Za-z0-9-]+/g, "[redacted-token]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/https?:\/\/[^\s)]+/gi, "[redacted-url]")
    .slice(0, 300);
}
async function sha256Hex(value: string | Uint8Array | ArrayBuffer): Promise<string> {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value instanceof Uint8Array ? value : new Uint8Array(value);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function intBound(value: number | undefined, fallback: number, min: number, max: number): number {
  return value === undefined || !Number.isFinite(value) ? fallback : Math.max(min, Math.min(max, Math.floor(value)));
}
function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

async function readApi<T>(method: string, token: string, params: Record<string, string>, fetchImpl: Fetch): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(`${API}/${method}`, {
      method: "POST",
      redirect: "manual",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error("Slack API network unavailable.");
  }
  const value = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (response.status === 429 || value?.error === "ratelimited") throw new SlackAdvancedRateLimitedError(Math.max(1, Number(response.headers.get("retry-after") ?? 60)) * 1000);
  if (!response.ok || value?.ok !== true) throw new Error(cleanError(value?.error ?? `Slack API ${response.status}`));
  return value as T;
}
const UNCERTAIN_API_ERRORS = new Set(["fatal_error", "internal_error", "request_timeout"]);
async function writeApi(method: string, token: string, payload: Record<string, unknown>, fetchImpl: Fetch, idempotentErrors: readonly string[] = []): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(`${API}/${method}`, {
      method: "POST",
      redirect: "manual",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new SlackApiOutcomeError("Slack write outcome is unknown after a network failure.", false);
  }
  const text = await response.text().catch(() => "");
  let value: { ok?: boolean; error?: string } & Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("invalid");
    value = parsed as typeof value;
  } catch {
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      throw new SlackApiOutcomeError(`Slack API ${response.status}`, true, response.status === 429 ? Math.max(1, Number(response.headers.get("retry-after") ?? 60)) * 1000 : null);
    }
    throw new SlackApiOutcomeError("Slack write response was unreadable; outcome is unknown.", false);
  }
  const error = typeof value.error === "string" ? value.error : `Slack API ${response.status}`;
  if (value.ok === true || idempotentErrors.includes(error)) return value;
  if (!response.ok) {
    const known = response.status >= 400 && response.status < 500 && response.status !== 408 && !UNCERTAIN_API_ERRORS.has(error);
    throw new SlackApiOutcomeError(cleanError(error), known, response.status === 429 ? Math.max(1, Number(response.headers.get("retry-after") ?? 60)) * 1000 : null);
  }
  throw new SlackApiOutcomeError(cleanError(error), !UNCERTAIN_API_ERRORS.has(error));
}

export interface SlackConversation {
  id: string;
  is_im?: boolean;
  is_mpim?: boolean;
  is_archived?: boolean;
  is_open?: boolean;
  name?: string;
  user?: string;
  purpose?: { value?: string };
}
export interface SlackConversationPage { conversations: SlackConversation[]; hasMore: boolean; cursor: string | null }
export async function slackDmConversationPage(token: string, cursor: string | null, options: { limit?: number } = {}, fetchImpl: Fetch = fetch): Promise<SlackConversationPage> {
  const params: Record<string, string> = { types: "im,mpim", limit: String(intBound(options.limit, 100, 1, 200)) };
  if (cursor) params.cursor = cursor;
  const value = await readApi<{ channels?: unknown; has_more?: boolean; response_metadata?: { next_cursor?: unknown } }>("conversations.list", token, params, fetchImpl);
  const conversations = (Array.isArray(value.channels) ? value.channels : []).flatMap((item): SlackConversation[] => {
    if (typeof item !== "object" || item === null) return [];
    const row = item as Partial<SlackConversation>;
    return typeof row.id === "string" && (row.is_im === true || row.is_mpim === true) ? [row as SlackConversation] : [];
  });
  const next = str(value.response_metadata?.next_cursor);
  return { conversations, hasMore: value.has_more === true && next !== null, cursor: next };
}

export interface SlackFileMetadata {
  id?: string;
  name?: string;
  title?: string;
  mimetype?: string;
  filetype?: string;
  size?: number | string;
  url_private?: string;
  url_private_download?: string;
  user?: string;
}
export interface SlackReaction { name?: string; users?: string[]; count?: number }
export interface SlackDmMessage {
  type?: string;
  subtype?: string;
  user?: string;
  bot_id?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  edited?: unknown;
  deleted_ts?: string;
  files?: SlackFileMetadata[];
  reactions?: SlackReaction[];
  reply_count?: number;
  message?: SlackDmMessage;
  previous_message?: { ts?: string };
  user_profile?: { display_name?: string; real_name?: string };
}
export interface SlackDmHistoryPage { messages: SlackDmMessage[]; hasMore: boolean; cursor: string | null }
export async function slackDmHistoryPage(token: string, conversationId: string, cursor: string | null, options: { limit?: number; oldest?: string; latest?: string } = {}, fetchImpl: Fetch = fetch): Promise<SlackDmHistoryPage> {
  const params: Record<string, string> = { channel: conversationId, limit: String(intBound(options.limit, 50, 1, 200)) };
  if (cursor) params.cursor = cursor;
  if (options.oldest) params.oldest = options.oldest;
  if (options.latest) params.latest = options.latest;
  const value = await readApi<{ messages?: SlackDmMessage[]; has_more?: boolean; response_metadata?: { next_cursor?: unknown } }>("conversations.history", token, params, fetchImpl);
  const next = str(value.response_metadata?.next_cursor);
  return { messages: Array.isArray(value.messages) ? value.messages : [], hasMore: value.has_more === true && next !== null, cursor: next };
}
export async function slackDmRepliesPage(token: string, conversationId: string, rootTs: string, cursor: string | null, options: { limit?: number } = {}, fetchImpl: Fetch = fetch): Promise<SlackDmHistoryPage> {
  const params: Record<string, string> = { channel: conversationId, ts: rootTs, limit: String(intBound(options.limit, 100, 1, 200)) };
  if (cursor) params.cursor = cursor;
  const value = await readApi<{ messages?: SlackDmMessage[]; has_more?: boolean; response_metadata?: { next_cursor?: unknown } }>("conversations.replies", token, params, fetchImpl);
  const next = str(value.response_metadata?.next_cursor);
  return { messages: Array.isArray(value.messages) ? value.messages : [], hasMore: value.has_more === true && next !== null, cursor: next };
}

/** Message-map channel key for a private per-member copy. The raw Slack conversation id remains on sync_dm_links. */
export function slackDmMapChannelId(memberAccountId: string, externalConversationId: string): string {
  return `dm:${memberAccountId}:${externalConversationId}`;
}

export interface MemberAccountRow extends Record<string, unknown> {
  member_account_id: string;
  tenant_id: string;
  workspace_id: string;
  provider: string;
  connection_id: string;
  external_workspace_id: string;
  user_id: string;
  external_user_id: string;
  scopes_json: string;
  status: string;
  dm_opt_in: number;
  token_key_id: string | null;
  token_cipher: string | null;
  dm_revoked_at: number | null;
  dm_poll_cursor: string | null;
}
interface DmLinkRow extends Record<string, unknown> {
  dm_link_id: string;
  tenant_id: string;
  workspace_id: string;
  connection_id: string;
  member_account_id: string;
  user_id: string;
  external_conversation_id: string;
  external_conversation_name: string | null;
  room_id: string;
  state: string;
  active: number;
  live_cursor: string | null;
  history_cursor: string | null;
  history_percent: number;
  history_complete: number;
  retry_after_at: number | null;
  last_event_at: number | null;
  last_polled_at: number | null;
}
export interface SlackDmLink {
  dmLinkId: string;
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  memberAccountId: string;
  userId: string;
  externalConversationId: string;
  externalConversationName: string | null;
  roomId: string;
  state: string;
  active: boolean;
  historyComplete: boolean;
}
function linkOut(row: Record<string, unknown>): SlackDmLink {
  return {
    dmLinkId: String(row.dm_link_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    connectionId: String(row.connection_id),
    memberAccountId: String(row.member_account_id),
    userId: String(row.user_id),
    externalConversationId: String(row.external_conversation_id),
    externalConversationName: str(row.external_conversation_name),
    roomId: String(row.room_id),
    state: String(row.state),
    active: Number(row.active) === 1,
    historyComplete: Number(row.history_complete) === 1,
  };
}
async function accountById(env: Db, memberAccountId: string): Promise<MemberAccountRow | null> {
  return await env.AGENT_AUDIT.prepare("SELECT * FROM sync_member_accounts WHERE member_account_id=? AND provider='slack'").bind(memberAccountId).first<MemberAccountRow>() ?? null;
}
async function linkById(env: Db, dmLinkId: string): Promise<DmLinkRow | null> {
  return await env.AGENT_AUDIT.prepare("SELECT * FROM sync_dm_links WHERE dm_link_id=? AND provider='slack'").bind(dmLinkId).first<DmLinkRow>() ?? null;
}
async function activeLink(env: Db, memberAccountId: string, conversationId: string): Promise<DmLinkRow | null> {
  return await env.AGENT_AUDIT.prepare("SELECT * FROM sync_dm_links WHERE provider='slack' AND member_account_id=? AND external_conversation_id=? AND active=1")
    .bind(memberAccountId, conversationId).first<DmLinkRow>() ?? null;
}
function accountScopes(row: MemberAccountRow): string[] {
  try {
    const parsed: unknown = JSON.parse(String(row.scopes_json));
    return Array.isArray(parsed) ? parsed.filter((scope): scope is string => typeof scope === "string") : [];
  } catch {
    return [];
  }
}

async function validDmAudience(env: Db, account: MemberAccountRow, link: DmLinkRow): Promise<boolean> {
  const room = await env.AGENT_AUDIT.prepare("SELECT kind,visibility,is_private FROM collaboration_rooms WHERE tenant_id=? AND workspace_id=? AND room_id=?")
    .bind(account.tenant_id, account.workspace_id, link.room_id).first<Record<string, unknown>>();
  if (!room || room.kind !== "dm" || room.visibility !== "private" || Number(room.is_private) !== 1) return false;
  const rows = await env.AGENT_AUDIT.prepare("SELECT user_id,actor_id FROM collaboration_memberships WHERE tenant_id=? AND workspace_id=? AND room_id=? AND status='active'")
    .bind(account.tenant_id, account.workspace_id, link.room_id).all<Record<string, unknown>>();
  const memberActor = humanActorId(String(account.user_id));
  const actorPrefix = `slack:${link.dm_link_id}:`;
  const userPrefix = `slack:${account.external_workspace_id}:`;
  for (const row of rows.results ?? []) {
    const actorId = String(row.actor_id);
    const userId = String(row.user_id);
    if (actorId === memberActor && userId === account.user_id) continue;
    if (actorId.startsWith(actorPrefix) && userId.startsWith(userPrefix)) continue;
    return false;
  }
  return true;
}
async function createDmRoom(env: Db, account: MemberAccountRow, conversation: SlackConversation, now: number): Promise<string> {
  await ensureCollabV2Migrated(env as Env);
  const roomId = `sdm_${randomHex(12)}`;
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare("INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private) VALUES (?,?,?,?,?,?,?,'dm',1)")
      .bind(roomId, account.tenant_id, account.workspace_id, conversation.is_mpim ? "Slack group DM" : "Slack DM", "private", account.user_id, now),
    env.AGENT_AUDIT.prepare(`INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
      VALUES (?,?,?,?,?,?, 'human','member','active',?,NULL,?)`)
      .bind(account.tenant_id, account.workspace_id, roomId, account.user_id, account.user_id, humanActorId(String(account.user_id)), MEMBER_CAPS, now),
  ]);
  return roomId;
}
/** Create the dedicated private room/link, or reuse the active link only after proving its audience is still narrow. */
export async function ensureSlackDmLink(env: Env, account: MemberAccountRow, conversation: SlackConversation, options: { now?: number } = {}): Promise<SlackDmLink | null> {
  const now = options.now ?? Date.now();
  const existing = await activeLink(env, String(account.member_account_id), conversation.id);
  if (existing) {
    if (await validDmAudience(env, account, existing)) return linkOut(existing);
    await env.AGENT_AUDIT.prepare("UPDATE sync_dm_links SET state='paused',last_error=?,updated_at=? WHERE dm_link_id=?")
      .bind("DM room audience is wider than the consenting member and external placeholders.", now, existing.dm_link_id).run();
    return null;
  }
  const roomId = await createDmRoom(env, account, conversation, now);
  const dmLinkId = `sdml_${randomHex(12)}`;
  const name = str(conversation.name) ?? str(conversation.purpose?.value) ?? (conversation.is_mpim ? "Slack group DM" : "Slack DM");
  try {
    await env.AGENT_AUDIT.prepare(`INSERT INTO sync_dm_links (dm_link_id,tenant_id,workspace_id,provider,connection_id,member_account_id,user_id,external_conversation_id,external_conversation_name,room_id,state,active,history_percent,history_complete,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?, 'history',1,0,0,?,?)`)
      .bind(dmLinkId, account.tenant_id, account.workspace_id, "slack", account.connection_id, account.member_account_id, account.user_id, conversation.id, name.slice(0, 160), roomId, now, now).run();
  } catch {
    const raced = await activeLink(env, String(account.member_account_id), conversation.id);
    return raced && await validDmAudience(env, account, raced) ? linkOut(raced) : null;
  }
  const row = await linkById(env, dmLinkId);
  return row ? linkOut(row) : null;
}
export async function pauseSlackDmLink(env: Db, tenantId: string, workspaceId: string, dmLinkId: string, now: number, error: string | null = null): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare("UPDATE sync_dm_links SET state='paused',last_error=?,updated_at=? WHERE tenant_id=? AND workspace_id=? AND dm_link_id=? AND active=1 AND state<>'unlinked'")
    .bind(error, now, tenantId, workspaceId, dmLinkId).run();
  return Number(result.meta?.changes ?? 0) === 1;
}
export async function resumeSlackDmLink(env: Env, tenantId: string, workspaceId: string, dmLinkId: string, now: number): Promise<boolean> {
  const link = await linkById(env, dmLinkId);
  if (!link || link.tenant_id !== tenantId || link.workspace_id !== workspaceId || Number(link.active) !== 1 || link.state !== "paused") return false;
  const account = await accountById(env, String(link.member_account_id));
  if (!account || account.status !== "active" || Number(account.dm_opt_in) !== 1 || account.dm_revoked_at !== null || !account.token_cipher) return false;
  if (!checkSlackDmScopes(accountScopes(account), { includeWrite: false, includeAttachments: false }).canPoll) return false;
  const result = await env.AGENT_AUDIT.prepare("UPDATE sync_dm_links SET state=CASE WHEN history_complete=1 THEN 'syncing' ELSE 'history' END,last_error=NULL,updated_at=? WHERE dm_link_id=? AND state='paused'")
    .bind(now, dmLinkId).run();
  return Number(result.meta?.changes ?? 0) === 1;
}
export async function pauseSlackDmLinksForMember(env: Db, memberAccountId: string, now: number, error: string | null = null): Promise<number> {
  const result = await env.AGENT_AUDIT.prepare("UPDATE sync_dm_links SET state='paused',last_error=?,updated_at=? WHERE member_account_id=? AND active=1 AND state<>'unlinked'")
    .bind(error, now, memberAccountId).run();
  return Number(result.meta?.changes ?? 0);
}
export async function resumeSlackDmLinksForMember(env: Env, memberAccountId: string, now: number): Promise<number> {
  const rows = await env.AGENT_AUDIT.prepare("SELECT dm_link_id,tenant_id,workspace_id FROM sync_dm_links WHERE member_account_id=? AND active=1 AND state='paused'")
    .bind(memberAccountId).all<{ dm_link_id: string; tenant_id: string; workspace_id: string }>();
  let count = 0;
  for (const row of rows.results ?? []) if (await resumeSlackDmLink(env, row.tenant_id, row.workspace_id, row.dm_link_id, now)) count++;
  return count;
}
/** Pause DM ingestion and block every pending write owned by a revoked/disconnected member. */
export async function fenceSlackDmMemberAccess(env: Db, input: { memberAccountId: string; now: number; reason: string; revokeDmConsent?: boolean }): Promise<{ pausedLinks: number; blockedOperations: number; blockedOutboundMessages: number }> {
  const reason = input.reason.slice(0, 300);
  if (input.revokeDmConsent) {
    await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_revoked_at=?,dm_last_error=?,updated_at=? WHERE member_account_id=?").bind(input.now, reason, input.now, input.memberAccountId).run();
  } else {
    await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_last_error=?,updated_at=? WHERE member_account_id=?").bind(reason, input.now, input.memberAccountId).run();
  }
  const pausedLinks = await pauseSlackDmLinksForMember(env, input.memberAccountId, input.now, reason);
  const operations = await env.AGENT_AUDIT.prepare("UPDATE sync_outbound_operations SET status='blocked',error=?,updated_at=? WHERE member_account_id=? AND provider='slack' AND status IN ('pending','sending')")
    .bind(reason, input.now, input.memberAccountId).run();
  const outbound = await env.AGENT_AUDIT.prepare("UPDATE sync_outbound_messages SET status='blocked',error=?,updated_at=? WHERE member_account_id=? AND provider='slack' AND status IN ('pending','sending')")
    .bind(reason, input.now, input.memberAccountId).run();
  return { pausedLinks, blockedOperations: Number(operations.meta?.changes ?? 0), blockedOutboundMessages: Number(outbound.meta?.changes ?? 0) };
}

export interface SlackDmIngestionContext {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  externalWorkspaceId: string;
  memberAccountId: string;
  memberUserId: string;
  memberExternalUserId: string;
  scopes: string[];
  dmLinkId: string;
  roomId: string;
  externalConversationId: string;
}
export interface SlackDmIngestDeps {
  now?: () => number;
  fetch?: Fetch;
  memberToken?: string | null;
  mirrorAttachments?: boolean;
  attachmentPolicy?: SlackAttachmentPolicy;
}
export interface SlackDmIngestResult {
  action: "inserted" | "updated" | "duplicate" | "deleted" | "already-deleted" | "echo" | "ignored";
  messageId: string | null;
  attachmentsMirrored: number;
  reactionsReconciled: number;
  outboundOperationsReconciled: number;
}
function externalUserId(teamId: string, user: string): string { return `slack:${teamId}:${user}` }
function externalActorId(dmLinkId: string, user: string): string { return `slack:${dmLinkId}:${user}` }
async function ensureAuthor(env: Db, context: SlackDmIngestionContext, user: string, displayName: string | null, now: number) {
  const userId = externalUserId(context.externalWorkspaceId, user);
  const actorId = externalActorId(context.dmLinkId, user);
  await env.AGENT_AUDIT.prepare(`INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
    VALUES (?,?,?,?,?,?, 'human','member','active',?,NULL,?)
    ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET display_name=excluded.display_name`)
    .bind(context.tenantId, context.workspaceId, context.roomId, userId, displayName ?? `Slack user ${user}`, actorId, PLACEHOLDER_CAPS, now).run();
  return { userId, actorId };
}
function reactionsInput(value: unknown): Array<{ name: string; users: string[] }> {
  if (!Array.isArray(value)) return [];
  const out: Array<{ name: string; users: string[] }> = [];
  for (const item of value.slice(0, 100)) {
    if (typeof item !== "object" || item === null) continue;
    const reaction = item as SlackReaction;
    if (typeof reaction.name !== "string" || !reaction.name || reaction.name.length > 100 || /\s/.test(reaction.name)) continue;
    out.push({ name: reaction.name, users: Array.isArray(reaction.users) ? reaction.users.filter((user): user is string => typeof user === "string" && user.length <= 80).slice(0, 200) : [] });
  }
  return out;
}
async function protectiveReactionAdd(env: Db, context: SlackDmIngestionContext, externalMessageId: string, emoji: string): Promise<boolean> {
  const rows = await env.AGENT_AUDIT.prepare(`SELECT payload_json FROM sync_outbound_operations
    WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND member_account_id=? AND external_channel_id=? AND external_message_id=? AND kind='reaction_add' AND status IN ('pending','sending','unknown')`)
    .bind(context.tenantId, context.workspaceId, context.memberAccountId, context.externalConversationId, externalMessageId).all<Record<string, unknown>>();
  for (const row of rows.results ?? []) {
    try {
      if ((JSON.parse(String(row.payload_json)) as { emoji?: unknown }).emoji === emoji) return true;
    } catch {}
  }
  return false;
}
async function reconcileReactions(env: Db, context: SlackDmIngestionContext, messageId: string, externalMessageId: string, value: unknown, now: number): Promise<number> {
  const desired = new Set<string>();
  let changed = 0;
  for (const reaction of reactionsInput(value)) {
    for (const externalUser of reaction.users) {
      const self = externalUser === context.memberExternalUserId;
      const userId = self ? context.memberUserId : externalUserId(context.externalWorkspaceId, externalUser);
      if (!self) await ensureAuthor(env, context, externalUser, null, now);
      desired.add(`${userId}\u0000${reaction.name}`);
      const inserted = await env.AGENT_AUDIT.prepare("INSERT OR IGNORE INTO collaboration_reactions (tenant_id,workspace_id,room_id,message_id,user_id,emoji,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(context.tenantId, context.workspaceId, context.roomId, messageId, userId, reaction.name, now).run();
      changed += Number(inserted.meta?.changes ?? 0);
    }
  }
  const rows = await env.AGENT_AUDIT.prepare("SELECT user_id,emoji FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND message_id=?")
    .bind(context.tenantId, context.workspaceId, messageId).all<Record<string, unknown>>();
  const prefix = `slack:${context.externalWorkspaceId}:`;
  for (const row of rows.results ?? []) {
    const userId = String(row.user_id);
    const emoji = String(row.emoji);
    if (desired.has(`${userId}\u0000${emoji}`)) continue;
    const managed = userId.startsWith(prefix) || (userId === context.memberUserId && !await protectiveReactionAdd(env, context, externalMessageId, emoji));
    if (!managed) continue;
    const deleted = await env.AGENT_AUDIT.prepare("DELETE FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND message_id=? AND user_id=? AND emoji=?")
      .bind(context.tenantId, context.workspaceId, messageId, userId, emoji).run();
    changed += Number(deleted.meta?.changes ?? 0);
  }
  return changed;
}
function normalizedMessage(message: SlackDmMessage) {
  const subtype = message.subtype ?? "";
  if (subtype === "message_deleted" || typeof message.deleted_ts === "string") {
    return { deleted: true, ts: str(message.deleted_ts) ?? str(message.previous_message?.ts) ?? str(message.ts), user: str(message.user), text: "", threadTs: null as string | null, editedBy: null as string | null, files: [] as SlackFileMetadata[], reactions: [] as unknown, displayName: null as string | null, bot: false };
  }
  const source = subtype === "message_changed" && message.message ? message.message : message;
  const edited = typeof source.edited === "object" && source.edited !== null ? source.edited as { user?: unknown } : null;
  const thread = str(source.thread_ts);
  return {
    deleted: false,
    ts: str(source.ts) ?? str(message.ts),
    user: str(source.user),
    text: typeof source.text === "string" ? source.text : "",
    threadTs: thread && thread !== source.ts ? thread : null,
    editedBy: str(edited?.user),
    files: Array.isArray(source.files) ? source.files : [],
    reactions: source.reactions as unknown,
    displayName: str(source.user_profile?.display_name) ?? str(source.user_profile?.real_name),
    bot: typeof source.bot_id === "string" && !str(source.user),
  };
}
async function outboundEcho(env: Db, context: SlackDmIngestionContext, externalMessageId: string, now: number): Promise<{ messageId: string } | null> {
  const outbound = await env.AGENT_AUDIT.prepare(`SELECT outbound_id,message_id,status FROM sync_outbound_messages
    WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND member_account_id=? AND external_channel_id=? AND external_message_id=?`)
    .bind(context.tenantId, context.workspaceId, context.memberAccountId, context.externalConversationId, externalMessageId).first<Record<string, unknown>>();
  if (outbound) {
    if (outbound.status !== "sent") await finishOutbound(env, String(outbound.outbound_id), { status: "sent", externalTs: externalMessageId, now });
    return { messageId: String(outbound.message_id) };
  }
  const operations = await env.AGENT_AUDIT.prepare(`SELECT operation_id,message_id,status,payload_json,external_message_id FROM sync_outbound_operations
    WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND member_account_id=? AND external_channel_id=? AND kind='attachment' AND status IN ('sending','sent','unknown')`)
    .bind(context.tenantId, context.workspaceId, context.memberAccountId, context.externalConversationId).all<Record<string, unknown>>();
  for (const operation of operations.results ?? []) {
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(String(operation.payload_json)) as Record<string, unknown>; } catch {}
    const candidates = [operation.external_message_id, payload.external_message_id, payload.result_ts, payload.posted_ts, payload.ts];
    if (!candidates.some((candidate) => candidate === externalMessageId)) continue;
    if (operation.status !== "sent") await finishSlackOutboundOperation(env, String(operation.operation_id), { status: "sent", externalMessageId, now });
    return { messageId: String(operation.message_id) };
  }
  return null;
}
/** Ingest one Slack DM/MPIM message state idempotently into this member's private copy. */
export async function ingestSlackDmMessage(env: Env, context: SlackDmIngestionContext, input: SlackDmMessage, deps: SlackDmIngestDeps = {}): Promise<SlackDmIngestResult> {
  const now = deps.now?.() ?? Date.now();
  const message = normalizedMessage(input);
  const none = { messageId: null, attachmentsMirrored: 0, reactionsReconciled: 0, outboundOperationsReconciled: 0 };
  if (!message.ts) return { ...none, action: "ignored" };
  const mapChannel = slackDmMapChannelId(context.memberAccountId, context.externalConversationId);
  const existing = await findMappedMessage(env, context.tenantId, context.workspaceId, mapChannel, message.ts, "slack");
  if (message.deleted) {
    if (!existing) return { ...none, action: "ignored" };
    if (existing.deleted_at) return { ...none, action: "already-deleted", messageId: String(existing.message_id) };
    await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body='',edited_at=?,deleted_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=?")
      .bind(now, now, context.tenantId, context.workspaceId, String(existing.message_id)).run();
    await markMappedMessageDeleted(env, context.tenantId, context.workspaceId, mapChannel, message.ts, now, "slack");
    const reconciled = await reconcileSlackOutboundOperationsForMessage(env, {
      tenantId: context.tenantId, workspaceId: context.workspaceId, externalChannelId: context.externalConversationId, externalMessageId: message.ts, deleted: true, now,
    });
    return { ...none, action: "deleted", messageId: String(existing.message_id), outboundOperationsReconciled: reconciled };
  }
  if (message.bot || !message.user) return { ...none, action: "ignored" };
  const identities = await syncIdentityMap(env, context.tenantId, context.workspaceId, context.connectionId);
  const body = slackMrkdwnToCollaboration(message.text, identities);
  const reactions = reactionsInput(message.reactions);
  if (existing) {
    const messageId = String(existing.message_id);
    const current = await env.AGENT_AUDIT.prepare("SELECT body FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND message_id=?")
      .bind(context.tenantId, context.workspaceId, messageId).first<{ body: string }>();
    let action: SlackDmIngestResult["action"] = "duplicate";
    if (current && current.body !== body) {
      await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body=?,edited_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=? AND deleted_at IS NULL")
        .bind(body, now, context.tenantId, context.workspaceId, messageId).run();
      action = "updated";
    }
    const reactionChanges = await reconcileReactions(env, context, messageId, message.ts, reactions, now);
    const operationReconciled = await reconcileSlackOutboundOperationsForMessage(env, {
      tenantId: context.tenantId,
      workspaceId: context.workspaceId,
      externalChannelId: context.externalConversationId,
      externalMessageId: message.ts,
      text: message.text,
      editedUserId: message.editedBy,
      reactions,
      files: message.files,
      now,
    });
    const attachmentsMirrored = deps.mirrorAttachments === false ? 0 : await mirrorMessageAttachments(env, context, messageId, message.ts, message.files, deps);
    return { action, messageId, attachmentsMirrored, reactionsReconciled: reactionChanges, outboundOperationsReconciled: operationReconciled };
  }
  const echo = await outboundEcho(env, context, message.ts, now);
  if (echo) {
    await recordMappedMessage(env, {
      tenantId: context.tenantId,
      workspaceId: context.workspaceId,
      connectionId: context.connectionId,
      linkId: context.dmLinkId,
      channelId: mapChannel,
      externalTs: message.ts,
      threadTs: message.threadTs,
      externalUserId: message.user,
      roomId: context.roomId,
      messageId: echo.messageId,
      direction: "outbound",
      now,
      provider: "slack",
    });
    return { ...none, action: "echo", messageId: echo.messageId };
  }
  const identity = identities.get(message.user);
  const author = await ensureAuthor(env, context, message.user, message.displayName ?? identity?.displayName ?? null, now);
  let threadRootMessageId: string | null = null;
  if (message.threadTs) {
    const root = await findMappedMessage(env, context.tenantId, context.workspaceId, mapChannel, message.threadTs, "slack");
    threadRootMessageId = root ? String(root.message_id) : null;
  }
  const messageId = await syncedSlackMessageId(context.tenantId, context.workspaceId, mapChannel, message.ts);
  await env.AGENT_AUDIT.prepare(`INSERT OR IGNORE INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
    VALUES (?,?,?,?,?,?, 'human',?,?)`)
    .bind(context.tenantId, context.workspaceId, context.roomId, messageId, author.userId, author.actorId, body, slackTsMillis(message.ts)).run();
  await attachMessageV2Metadata(env, { tenantId: context.tenantId, workspaceId: context.workspaceId, userId: author.userId }, { roomId: context.roomId, messageId, threadRootMessageId }).catch(() => {});
  await recordMappedMessage(env, {
    tenantId: context.tenantId,
    workspaceId: context.workspaceId,
    connectionId: context.connectionId,
    linkId: context.dmLinkId,
    channelId: mapChannel,
    externalTs: message.ts,
    threadTs: message.threadTs,
    externalUserId: message.user,
    roomId: context.roomId,
    messageId,
    direction: "inbound",
    now,
    provider: "slack",
  });
  await upsertSyncIdentity(env, { tenantId: context.tenantId, workspaceId: context.workspaceId, connectionId: context.connectionId, externalUserId: message.user, displayName: message.displayName ?? identity?.displayName ?? null, now, provider: "slack" });
  const reactionChanges = await reconcileReactions(env, context, messageId, message.ts, reactions, now);
  const operationReconciled = await reconcileSlackOutboundOperationsForMessage(env, {
    tenantId: context.tenantId,
    workspaceId: context.workspaceId,
    externalChannelId: context.externalConversationId,
    externalMessageId: message.ts,
    text: message.text,
    editedUserId: message.editedBy,
    reactions,
    files: message.files,
    now,
  });
  const attachmentsMirrored = deps.mirrorAttachments === false ? 0 : await mirrorMessageAttachments(env, context, messageId, message.ts, message.files, deps);
  return { action: "inserted", messageId, attachmentsMirrored, reactionsReconciled: reactionChanges, outboundOperationsReconciled: operationReconciled };
}

export interface SlackAttachmentPolicy {
  maxBytes: number;
  allowedMimeTypes: readonly string[];
  allowedExtensions: readonly string[];
  blockedExtensions: readonly string[];
}
export const DEFAULT_SLACK_ATTACHMENT_POLICY: SlackAttachmentPolicy = Object.freeze({
  maxBytes: 20 * 1024 * 1024,
  allowedMimeTypes: Object.freeze(["image/png", "image/jpeg", "image/gif", "image/webp", "text/plain", "text/csv", "text/markdown", "application/pdf", "application/json", "application/zip", "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.presentationml.presentation"] as const),
  allowedExtensions: Object.freeze(["txt", "md", "csv", "json", "pdf", "png", "jpg", "jpeg", "gif", "webp", "zip", "doc", "docx", "xls", "xlsx", "ppt", "pptx"] as const),
  blockedExtensions: Object.freeze(["exe", "bat", "cmd", "com", "msi", "scr", "ps1", "sh", "bash", "zsh", "js", "mjs", "html", "htm", "svg", "jar", "apk", "dll"] as const),
});
export interface SlackAttachmentDecision {
  fileId: string | null;
  fileName: string;
  mime: string;
  extension: string | null;
  sizeBytes: number | null;
  accepted: boolean;
  reason: string | null;
}
function extension(fileName: string): string | null {
  const match = /\.([A-Za-z0-9]{1,16})$/.exec(fileName);
  return match?.[1] ? match[1].toLowerCase() : null;
}
function fileSize(value: unknown): number | null {
  const size = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(size) && size >= 0 ? Math.floor(size) : null;
}
/** Evaluate file metadata without copying or returning url_private. */
export function evaluateSlackAttachment(file: SlackFileMetadata, policy: SlackAttachmentPolicy = DEFAULT_SLACK_ATTACHMENT_POLICY): SlackAttachmentDecision {
  const fileId = str(file.id);
  const fileName = (str(file.name) ?? str(file.title) ?? (fileId ? `slack-file-${fileId}` : "slack-file")).replace(/[\r\n\0]/g, "").slice(0, 180) || "slack-file";
  const mime = (str(file.mimetype) ?? "").split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
  const ext = extension(fileName);
  const sizeBytes = fileSize(file.size);
  const decision = (accepted: boolean, reason: string | null): SlackAttachmentDecision => ({ fileId, fileName, mime, extension: ext, sizeBytes, accepted, reason });
  if (!fileId) return decision(false, "Slack file id missing.");
  if (sizeBytes !== null && sizeBytes > policy.maxBytes) return decision(false, "Slack file exceeds the size limit.");
  if (ext && policy.blockedExtensions.includes(ext)) return decision(false, "Slack file extension is not allowed.");
  if (ext && !policy.allowedExtensions.includes(ext)) return decision(false, "Slack file extension is outside the mirror allowlist.");
  if (!policy.allowedMimeTypes.includes(mime)) return decision(false, "Slack file MIME type is outside the mirror allowlist.");
  return decision(true, null);
}
function bucketFor(env: Env): R2Bucket | null {
  return env.ATTACHMENTS ?? env.FILES ?? env.ARTIFACTS ?? null;
}
async function upsertAttachment(env: Db, input: {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  linkId?: string | null;
  dmLinkId?: string | null;
  roomId: string;
  messageId: string;
  direction: "inbound" | "outbound";
  externalMessageId: string | null;
  externalFileId: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  sha256?: string | null;
  r2Key?: string | null;
  status: "pending" | "mirrored" | "skipped" | "failed" | "deleted";
  error?: string | null;
  now: number;
}): Promise<string> {
  const identity = `${input.tenantId}:${input.workspaceId}:${input.connectionId}:${input.dmLinkId ?? input.linkId ?? ""}:${input.externalMessageId ?? "no-message"}:${input.externalFileId}`;
  const attachmentId = `satt_${(await sha256Hex(identity)).slice(0, 24)}`;
  await env.AGENT_AUDIT.prepare(`INSERT INTO sync_attachments (attachment_id,tenant_id,workspace_id,provider,connection_id,link_id,dm_link_id,room_id,message_id,direction,external_message_id,external_file_id,file_name,mime,size_bytes,sha256,r2_key,status,error,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(attachment_id) DO UPDATE SET link_id=excluded.link_id,dm_link_id=excluded.dm_link_id,room_id=excluded.room_id,message_id=excluded.message_id,direction=excluded.direction,file_name=excluded.file_name,mime=excluded.mime,size_bytes=excluded.size_bytes,sha256=excluded.sha256,r2_key=excluded.r2_key,status=excluded.status,error=excluded.error,updated_at=excluded.updated_at`)
    .bind(attachmentId, input.tenantId, input.workspaceId, "slack", input.connectionId, input.linkId ?? null, input.dmLinkId ?? null, input.roomId, input.messageId, input.direction, input.externalMessageId, input.externalFileId, input.fileName, input.mime, input.sizeBytes, input.sha256 ?? null, input.r2Key ?? null, input.status, input.error ?? null, input.now, input.now).run();
  return attachmentId;
}
/** Download a Slack private file inside the Worker. Redirects are not followed and the URL is never returned or stored. */
export async function downloadSlackPrivateFile(token: string, urlPrivate: string, maxBytes = DEFAULT_SLACK_ATTACHMENT_POLICY.maxBytes, fetchImpl: Fetch = fetch): Promise<Uint8Array> {
  let url: URL;
  try { url = new URL(urlPrivate); } catch { throw new Error("Slack file URL is invalid."); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || !(host === "files.slack.com" || host === "slack-files.com" || host.endsWith(".slack-files.com"))) throw new Error("Slack file URL host is not accepted.");
  let response: Response;
  try {
    response = await fetchImpl(url.href, { method: "GET", redirect: "manual", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Error("Slack file download failed.");
  }
  if (response.status >= 300 && response.status < 400) throw new Error("Slack file download redirect was not followed.");
  if (!response.ok) throw new Error(`Slack file download failed (${response.status}).`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(length) && length > maxBytes) throw new Error("Slack file exceeds the size limit.");
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new Error("Slack file exceeds the size limit.");
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let used = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      used += part.value.byteLength;
      if (used > maxBytes) throw new Error("Slack file exceeds the size limit.");
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(used);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
export interface SlackAttachmentMirrorResult {
  status: "mirrored" | "skipped" | "failed";
  attachmentId: string;
  sha256: string | null;
  r2Key: string | null;
  sizeBytes: number;
  error: string | null;
}
export interface SlackAttachmentMirrorInput {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  linkId?: string | null;
  dmLinkId?: string | null;
  roomId: string;
  messageId: string;
  direction: "inbound" | "outbound";
  externalMessageId: string;
  file: SlackFileMetadata;
  token: string | null;
}
export async function mirrorSlackAttachment(env: Env, input: SlackAttachmentMirrorInput, deps: { now?: () => number; fetch?: Fetch; policy?: SlackAttachmentPolicy } = {}): Promise<SlackAttachmentMirrorResult> {
  const now = deps.now?.() ?? Date.now();
  const policy = deps.policy ?? DEFAULT_SLACK_ATTACHMENT_POLICY;
  const decision = evaluateSlackAttachment(input.file, policy);
  const declaredSize = decision.sizeBytes ?? 0;
  if (!decision.accepted || !decision.fileId) {
    const fallbackId = `invalid-${(await sha256Hex(JSON.stringify(input.file))).slice(0, 16)}`;
    const attachmentId = await upsertAttachment(env, { ...input, externalFileId: decision.fileId ?? fallbackId, fileName: decision.fileName, mime: decision.mime, sizeBytes: declaredSize, status: "skipped", error: decision.reason ?? "Slack file cannot be mirrored.", now });
    return { status: "skipped", attachmentId, sha256: null, r2Key: null, sizeBytes: declaredSize, error: decision.reason };
  }
  const existing = await env.AGENT_AUDIT.prepare("SELECT attachment_id,sha256,r2_key,status,size_bytes FROM sync_attachments WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND external_message_id=? AND external_file_id=?")
    .bind(input.tenantId, input.workspaceId, input.externalMessageId, decision.fileId).first<Record<string, unknown>>();
  if (existing?.status === "mirrored" && existing.sha256 && existing.r2_key) {
    return { status: "mirrored", attachmentId: String(existing.attachment_id), sha256: String(existing.sha256), r2Key: String(existing.r2_key), sizeBytes: Number(existing.size_bytes ?? 0), error: null };
  }
  const finish = async (status: "skipped" | "failed", error: string, sizeBytes = declaredSize): Promise<SlackAttachmentMirrorResult> => {
    const safe = cleanError(error);
    const attachmentId = await upsertAttachment(env, { ...input, externalFileId: decision.fileId!, fileName: decision.fileName, mime: decision.mime, sizeBytes, status, error: safe, now });
    return { status, attachmentId, sha256: null, r2Key: null, sizeBytes, error: safe };
  };
  if (!input.token) return await finish("skipped", "Slack file read scope or token is unavailable.");
  if (!str(input.file.url_private)) return await finish("skipped", "Slack file has no private download URL.");
  const bucket = bucketFor(env);
  if (!bucket) return await finish("failed", "Private attachment storage is unavailable.");
  let bytes: Uint8Array;
  try {
    bytes = await downloadSlackPrivateFile(input.token, input.file.url_private!, policy.maxBytes, deps.fetch ?? fetch);
  } catch (error) {
    return await finish(error instanceof Error && error.message.includes("size limit") ? "skipped" : "failed", cleanError(error));
  }
  const digest = await sha256Hex(bytes);
  const keyDigest = await sha256Hex(`${input.tenantId}:${input.workspaceId}:${input.externalMessageId}:${decision.fileId}:${digest}`);
  const r2Key = `sync-attachments/slack/${keyDigest.slice(0, 40)}${decision.extension ? `.${decision.extension}` : ""}`;
  try {
    await bucket.put(r2Key, bytes, { httpMetadata: { contentType: decision.mime }, customMetadata: { sha256: digest, source: "slack-sync" } });
  } catch (error) {
    return await finish("failed", cleanError(error), bytes.byteLength);
  }
  const attachmentId = await upsertAttachment(env, { ...input, externalFileId: decision.fileId, fileName: decision.fileName, mime: decision.mime, sizeBytes: bytes.byteLength, sha256: digest, r2Key, status: "mirrored", error: null, now });
  return { status: "mirrored", attachmentId, sha256: digest, r2Key, sizeBytes: bytes.byteLength, error: null };
}
async function mirrorMessageAttachments(env: Env, context: SlackDmIngestionContext, messageId: string, externalMessageId: string, files: SlackFileMetadata[], deps: SlackDmIngestDeps): Promise<number> {
  let mirrored = 0;
  const canRead = scopeSet(context.scopes).has("files:read");
  for (const file of files.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)) {
    try {
      const result = await mirrorSlackAttachment(env, {
        tenantId: context.tenantId,
        workspaceId: context.workspaceId,
        connectionId: context.connectionId,
        dmLinkId: context.dmLinkId,
        roomId: context.roomId,
        messageId,
        direction: "inbound",
        externalMessageId,
        file,
        token: canRead ? deps.memberToken ?? null : null,
      }, { now: deps.now, fetch: deps.fetch, policy: deps.attachmentPolicy });
      if (result.status === "mirrored") mirrored++;
    } catch {}
  }
  return mirrored;
}

export interface SlackDmPollOptions {
  maxConversationPages?: number;
  maxConversationsPerAccount?: number;
  maxLivePagesPerConversation?: number;
  maxBackfillPagesPerConversation?: number;
  maxMessagesPerConversation?: number;
  maxThreadRootsPerConversation?: number;
  maxThreadPagesPerRoot?: number;
  pageSize?: number;
  maxRuntimeMs?: number;
  mirrorAttachments?: boolean;
}
export interface SlackDmPollDeps {
  now?: () => number;
  fetch?: Fetch;
  openMemberToken?: (env: Env, account: MemberAccountRow) => Promise<string>;
}
export interface SlackDmPollResult {
  status: "polled" | "skipped" | "blocked" | "error";
  reason: string | null;
  conversationsDiscovered: number;
  linksPolled: number;
  messagesInserted: number;
  messagesUpdated: number;
  messagesDeleted: number;
  echoesSuppressed: number;
  attachmentsMirrored: number;
  errors: number;
}
async function openToken(env: Env, row: MemberAccountRow): Promise<string> {
  if (!row.token_cipher || !row.token_key_id) throw new Error("Slack member credential unavailable.");
  try {
    const text = await openSlackSecret(env, { workspaceId: String(row.workspace_id), subject: String(row.member_account_id), purpose: `member:${row.connection_id}:${row.external_user_id}` }, { keyId: String(row.token_key_id), cipher: String(row.token_cipher) });
    const parsed = JSON.parse(text) as { accessToken?: unknown };
    if (typeof parsed.accessToken !== "string" || !parsed.accessToken) throw new Error("missing");
    return parsed.accessToken;
  } catch {
    throw new Error("Slack member credential unavailable.");
  }
}
function contextFor(account: MemberAccountRow, link: DmLinkRow): SlackDmIngestionContext {
  return {
    tenantId: String(account.tenant_id),
    workspaceId: String(account.workspace_id),
    connectionId: String(account.connection_id),
    externalWorkspaceId: String(account.external_workspace_id),
    memberAccountId: String(account.member_account_id),
    memberUserId: String(account.user_id),
    memberExternalUserId: String(account.external_user_id),
    scopes: accountScopes(account),
    dmLinkId: String(link.dm_link_id),
    roomId: String(link.room_id),
    externalConversationId: String(link.external_conversation_id),
  };
}
function topTs(message: SlackDmMessage): string | null {
  const normalized = normalizedMessage(message);
  return normalized.ts && !normalized.threadTs ? normalized.ts : null;
}
async function deleteAbsent(env: Env, context: SlackDmIngestionContext, scan: { ts: Set<string>; min: number | null; max: number | null; contiguous: boolean }, now: number): Promise<number> {
  if (!scan.contiguous || scan.min === null || scan.max === null) return 0;
  const mapChannel = slackDmMapChannelId(context.memberAccountId, context.externalConversationId);
  const rows = await env.AGENT_AUDIT.prepare(`SELECT external_message_id,message_id FROM sync_message_map
    WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND external_channel_id=? AND external_thread_ts IS NULL AND deleted_at IS NULL`)
    .bind(context.tenantId, context.workspaceId, mapChannel).all<Record<string, unknown>>();
  let count = 0;
  for (const row of rows.results ?? []) {
    const externalMessageId = String(row.external_message_id);
    const numeric = Number(externalMessageId);
    if (!Number.isFinite(numeric) || numeric < scan.min || numeric > scan.max || scan.ts.has(externalMessageId)) continue;
    await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body='',edited_at=?,deleted_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=?")
      .bind(now, now, context.tenantId, context.workspaceId, String(row.message_id)).run();
    await markMappedMessageDeleted(env, context.tenantId, context.workspaceId, mapChannel, externalMessageId, now, "slack");
    await reconcileSlackOutboundOperationsForMessage(env, { tenantId: context.tenantId, workspaceId: context.workspaceId, externalChannelId: context.externalConversationId, externalMessageId, deleted: true, now });
    count++;
  }
  return count;
}
async function updateLink(env: Db, dmLinkId: string, patch: {
  state?: string;
  liveCursor?: string | null;
  historyCursor?: string | null;
  historyComplete?: boolean;
  retryAfterAt?: number | null;
  lastEventAt?: number | null;
  lastPolledAt?: number | null;
  lastError?: string | null;
  now: number;
}): Promise<void> {
  const current = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_dm_links WHERE dm_link_id=?").bind(dmLinkId).first<DmLinkRow>();
  if (!current) return;
  const complete = patch.historyComplete ?? Number(current.history_complete) === 1;
  await env.AGENT_AUDIT.prepare(`UPDATE sync_dm_links SET state=?,live_cursor=?,history_cursor=?,history_complete=?,history_percent=?,retry_after_at=?,last_event_at=?,last_polled_at=?,last_error=?,updated_at=? WHERE dm_link_id=?`)
    .bind(
      patch.state ?? current.state,
      patch.liveCursor === undefined ? current.live_cursor : patch.liveCursor,
      patch.historyCursor === undefined ? current.history_cursor : patch.historyCursor,
      complete ? 1 : 0,
      complete ? 100 : Math.max(Number(current.history_percent ?? 0), 50),
      patch.retryAfterAt === undefined ? current.retry_after_at : patch.retryAfterAt,
      patch.lastEventAt === undefined ? current.last_event_at : patch.lastEventAt,
      patch.lastPolledAt === undefined ? current.last_polled_at : patch.lastPolledAt,
      patch.lastError === undefined ? current.last_error : patch.lastError,
      patch.now,
      dmLinkId,
    ).run();
}
interface PollCounters { processed: number; inserted: number; updated: number; deleted: number; echoes: number; attachments: number; latestTs: string | null; hitMessageBound: boolean }
async function ingestPage(env: Env, context: SlackDmIngestionContext, messages: SlackDmMessage[], scan: { ts: Set<string>; min: number | null; max: number | null; contiguous: boolean; replyRoots: Set<string> } | null, counters: PollCounters, deps: SlackDmPollDeps & { token: string; mirrorAttachments: boolean }, maxMessages: number): Promise<void> {
  for (const message of messages) {
    if (counters.processed >= maxMessages) {
      counters.hitMessageBound = true;
      if (scan) scan.contiguous = false;
      break;
    }
    counters.processed++;
    const ts = topTs(message);
    if (scan && ts) {
      scan.ts.add(ts);
      if (Number(message.reply_count ?? 0) > 0) scan.replyRoots.add(ts);
      const numeric = Number(ts);
      if (Number.isFinite(numeric)) {
        scan.min = scan.min === null ? numeric : Math.min(scan.min, numeric);
        scan.max = scan.max === null ? numeric : Math.max(scan.max, numeric);
      }
    }
    const result = await ingestSlackDmMessage(env, context, message, { now: deps.now, fetch: deps.fetch, memberToken: deps.token, mirrorAttachments: deps.mirrorAttachments });
    if (result.action === "inserted") counters.inserted++;
    else if (result.action === "updated") counters.updated++;
    else if (result.action === "deleted") counters.deleted++;
    else if (result.action === "echo") counters.echoes++;
    counters.attachments += result.attachmentsMirrored;
    const normalized = normalizedMessage(message);
    if (normalized.ts && (!counters.latestTs || Number(normalized.ts) > Number(counters.latestTs))) counters.latestTs = normalized.ts;
  }
}
function requiredPollOptions(options: SlackDmPollOptions): Required<SlackDmPollOptions> {
  return {
    maxConversationPages: intBound(options.maxConversationPages, 1, 1, 5),
    maxConversationsPerAccount: intBound(options.maxConversationsPerAccount, 10, 1, 50),
    maxLivePagesPerConversation: intBound(options.maxLivePagesPerConversation, 1, 1, 5),
    maxBackfillPagesPerConversation: intBound(options.maxBackfillPagesPerConversation, 1, 1, 3),
    maxMessagesPerConversation: intBound(options.maxMessagesPerConversation, 150, 1, 500),
    maxThreadRootsPerConversation: intBound(options.maxThreadRootsPerConversation, 2, 0, 10),
    maxThreadPagesPerRoot: intBound(options.maxThreadPagesPerRoot, 1, 0, 3),
    pageSize: intBound(options.pageSize, 50, 1, 200),
    maxRuntimeMs: intBound(options.maxRuntimeMs, 15_000, 250, 55_000),
    mirrorAttachments: options.mirrorAttachments ?? true,
  };
}
async function pollLink(env: Env, account: MemberAccountRow, link: DmLinkRow, token: string, options: Required<SlackDmPollOptions>, deps: SlackDmPollDeps, deadline: number): Promise<PollCounters> {
  const now = deps.now?.() ?? Date.now();
  const counters: PollCounters = { processed: 0, inserted: 0, updated: 0, deleted: 0, echoes: 0, attachments: 0, latestTs: null, hitMessageBound: false };
  if (link.state === "paused" || link.state === "unlinked" || Number(link.active) !== 1 || (link.retry_after_at !== null && Number(link.retry_after_at) > now)) return counters;
  if (!await validDmAudience(env, account, link)) {
    await updateLink(env, String(link.dm_link_id), { state: "paused", lastError: "DM room audience is wider than the consenting member and external placeholders.", now });
    return counters;
  }
  const context = contextFor(account, link);
  const fetchImpl = deps.fetch ?? fetch;
  const scan = { ts: new Set<string>(), min: null as number | null, max: null as number | null, contiguous: true, replyRoots: new Set<string>() };
  const pollDeps = { ...deps, token, mirrorAttachments: options.mirrorAttachments };
  let liveCursor: string | null = null;
  let furthestCursor: string | null = null;
  let liveScanComplete = false;
  let liveLatestTs: string | null = null;
  const priorLiveCursor = str(link.live_cursor);
  const priorLiveTs = priorLiveCursor === null ? null : Number(priorLiveCursor);
  const reconciliationOldest = priorLiveTs !== null && Number.isFinite(priorLiveTs) ? Math.max(0, priorLiveTs - 86_400).toFixed(6) : undefined;
  try {
    for (let pageNumber = 0; pageNumber < options.maxLivePagesPerConversation; pageNumber++) {
      if ((deps.now?.() ?? Date.now()) > deadline) break;
      const page = await slackDmHistoryPage(token, String(link.external_conversation_id), liveCursor, { limit: options.pageSize, oldest: liveCursor ? undefined : reconciliationOldest }, fetchImpl);
      for (const message of page.messages) {
        const ts = normalizedMessage(message).ts;
        if (ts && (!liveLatestTs || Number(ts) > Number(liveLatestTs))) liveLatestTs = ts;
      }
      await ingestPage(env, context, page.messages, scan, counters, pollDeps, options.maxMessagesPerConversation);
      furthestCursor = page.cursor;
      if (!page.hasMore || !page.cursor || counters.hitMessageBound) {
        liveScanComplete = !page.hasMore && !counters.hitMessageBound;
        break;
      }
      liveCursor = page.cursor;
    }
    for (const rootTs of [...scan.replyRoots].slice(0, options.maxThreadRootsPerConversation)) {
      if ((deps.now?.() ?? Date.now()) > deadline) break;
      let replyCursor: string | null = null;
      for (let pageNumber = 0; pageNumber < options.maxThreadPagesPerRoot; pageNumber++) {
        const page = await slackDmRepliesPage(token, String(link.external_conversation_id), rootTs, replyCursor, { limit: options.pageSize }, fetchImpl);
        await ingestPage(env, context, page.messages.filter((message) => normalizedMessage(message).threadTs === rootTs), null, counters, pollDeps, options.maxMessagesPerConversation);
        if (!page.hasMore || !page.cursor || counters.hitMessageBound) break;
        replyCursor = page.cursor;
      }
    }
    counters.deleted += await deleteAbsent(env, context, scan, now);
    let historyCursor = link.history_cursor ?? furthestCursor;
    let historyComplete = Number(link.history_complete) === 1;
    if (!liveScanComplete && furthestCursor) historyComplete = false;
    if (!historyComplete && !historyCursor && !furthestCursor) historyComplete = true;
    if (!historyComplete && historyCursor && (deps.now?.() ?? Date.now()) <= deadline) {
      for (let pageNumber = 0; pageNumber < options.maxBackfillPagesPerConversation; pageNumber++) {
        const page = await slackDmHistoryPage(token, String(link.external_conversation_id), historyCursor, { limit: options.pageSize }, fetchImpl);
        await ingestPage(env, context, page.messages, null, counters, pollDeps, options.maxMessagesPerConversation);
        historyCursor = page.cursor;
        if (!page.hasMore || !page.cursor) {
          historyComplete = true;
          historyCursor = null;
          break;
        }
      }
    }
    const changed = counters.inserted + counters.updated + counters.deleted + counters.echoes > 0;
    const nextLiveCursor = liveScanComplete ? liveLatestTs ?? link.live_cursor : link.live_cursor;
    await updateLink(env, String(link.dm_link_id), {
      state: historyComplete ? "syncing" : "history",
      liveCursor: nextLiveCursor,
      historyCursor,
      historyComplete,
      retryAfterAt: null,
      lastEventAt: changed ? now : link.last_event_at,
      lastPolledAt: now,
      lastError: null,
      now,
    });
    return counters;
  } catch (error) {
    if (error instanceof SlackAdvancedRateLimitedError) {
      await updateLink(env, String(link.dm_link_id), { state: "catching-up", retryAfterAt: now + error.retryAfterMs, lastPolledAt: now, lastError: "Slack rate limited.", now });
    } else {
      await updateLink(env, String(link.dm_link_id), { state: "error", lastPolledAt: now, lastError: cleanError(error), now });
    }
    throw error;
  }
}
/** Poll one explicitly consented Slack member account using user-token Web API pagination. */
export async function pollSlackDmMemberAccount(env: Env, memberAccountId: string, optionsInput: SlackDmPollOptions = {}, deps: SlackDmPollDeps = {}): Promise<SlackDmPollResult> {
  const options = requiredPollOptions(optionsInput);
  const started = deps.now?.() ?? Date.now();
  const deadline = started + options.maxRuntimeMs;
  const result: SlackDmPollResult = { status: "skipped", reason: null, conversationsDiscovered: 0, linksPolled: 0, messagesInserted: 0, messagesUpdated: 0, messagesDeleted: 0, echoesSuppressed: 0, attachmentsMirrored: 0, errors: 0 };
  const account = await accountById(env, memberAccountId);
  if (!account) return { ...result, reason: "member account not found" };
  const now = deps.now?.() ?? Date.now();
  if (account.status !== "active" || Number(account.dm_opt_in) !== 1 || account.dm_revoked_at !== null) {
    await fenceSlackDmMemberAccess(env, { memberAccountId, now, reason: "Slack DM consent or account is not active." });
    return { ...result, status: "blocked", reason: "Slack DM consent or account is not active." };
  }
  if (!checkSlackDmScopes(accountScopes(account), { includeWrite: false, includeAttachments: false }).canPoll) {
    await pauseSlackDmLinksForMember(env, memberAccountId, now, "Slack member must reauthorize for DM sync.");
    await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_last_error=?,updated_at=? WHERE member_account_id=?").bind("Slack member must reauthorize for DM sync.", now, memberAccountId).run();
    return { ...result, status: "blocked", reason: "missing Slack DM read scopes" };
  }
  if (!await syncConnectionInstallationActive(env, String(account.connection_id))) {
    await fenceSlackDmMemberAccess(env, { memberAccountId, now, reason: "Slack installation or account disconnected." });
    return { ...result, status: "blocked", reason: "Slack installation or account disconnected." };
  }
  let token: string;
  try {
    token = await (deps.openMemberToken ?? openToken)(env, account);
  } catch {
    await fenceSlackDmMemberAccess(env, { memberAccountId, now, reason: "Slack member credential unavailable." });
    return { ...result, status: "blocked", reason: "Slack member credential unavailable." };
  }
  const fetchImpl = deps.fetch ?? fetch;
  const discovered = new Map<string, SlackConversation>();
  let conversationCursor = str(account.dm_poll_cursor);
  try {
    for (let pageNumber = 0; pageNumber < options.maxConversationPages; pageNumber++) {
      if ((deps.now?.() ?? Date.now()) > deadline) break;
      const page = await slackDmConversationPage(token, conversationCursor, { limit: 100 }, fetchImpl);
      for (const conversation of page.conversations) if (discovered.size < options.maxConversationsPerAccount) discovered.set(conversation.id, conversation);
      conversationCursor = page.cursor;
      if (!page.hasMore || !page.cursor) {
        conversationCursor = null;
        break;
      }
    }
  } catch (error) {
    result.status = "error";
    result.reason = cleanError(error);
    result.errors++;
  }
  const links = new Map<string, DmLinkRow>();
  for (const conversation of discovered.values()) {
    const link = await ensureSlackDmLink(env, account, conversation, { now: deps.now?.() ?? Date.now() });
    if (link) {
      result.conversationsDiscovered++;
      const row = await linkById(env, link.dmLinkId);
      if (row) links.set(row.dm_link_id, row);
    }
  }
  const due = await env.AGENT_AUDIT.prepare(`SELECT * FROM sync_dm_links WHERE member_account_id=? AND active=1 AND state NOT IN ('paused','unlinked') ORDER BY COALESCE(last_polled_at,0) LIMIT ?`)
    .bind(memberAccountId, options.maxConversationsPerAccount).all<DmLinkRow>();
  for (const row of due.results ?? []) links.set(String(row.dm_link_id), row);
  for (const link of links.values()) {
    if ((deps.now?.() ?? Date.now()) > deadline) break;
    try {
      const counters = await pollLink(env, account, link, token, options, deps, deadline);
      result.linksPolled++;
      result.messagesInserted += counters.inserted;
      result.messagesUpdated += counters.updated;
      result.messagesDeleted += counters.deleted;
      result.echoesSuppressed += counters.echoes;
      result.attachmentsMirrored += counters.attachments;
    } catch (error) {
      result.errors++;
      if (error instanceof SlackAdvancedRateLimitedError) break;
    }
  }
  const finished = deps.now?.() ?? Date.now();
  await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET dm_last_poll_at=?,dm_poll_cursor=?,dm_last_error=?,updated_at=? WHERE member_account_id=?")
    .bind(finished, conversationCursor, result.errors > 0 ? "One or more Slack DM conversations failed to poll." : null, finished, memberAccountId).run();
  if (result.status !== "error") result.status = result.errors > 0 ? "error" : "polled";
  return result;
}
/** Poll a bounded set of due, consented Slack member accounts, sharing one runtime budget. */
export async function pollSlackDmAccounts(env: Env, optionsInput: SlackDmPollOptions & { limitAccounts?: number; tenantId?: string; workspaceId?: string } = {}, deps: SlackDmPollDeps = {}): Promise<SlackDmPollResult[]> {
  const limit = intBound(optionsInput.limitAccounts, 5, 1, 25);
  const values: unknown[] = [];
  let where = "provider='slack' AND status='active' AND dm_opt_in=1 AND dm_revoked_at IS NULL";
  if (optionsInput.tenantId) {
    where += " AND tenant_id=?";
    values.push(optionsInput.tenantId);
  }
  if (optionsInput.workspaceId) {
    where += " AND workspace_id=?";
    values.push(optionsInput.workspaceId);
  }
  const rows = await env.AGENT_AUDIT.prepare(`SELECT member_account_id FROM sync_member_accounts WHERE ${where} ORDER BY COALESCE(dm_last_poll_at,0),updated_at LIMIT ?`)
    .bind(...values, limit).all<{ member_account_id: string }>();
  const started = deps.now?.() ?? Date.now();
  const totalBudget = intBound(optionsInput.maxRuntimeMs, 15_000, 250, 55_000);
  const results: SlackDmPollResult[] = [];
  for (const row of rows.results ?? []) {
    const elapsed = (deps.now?.() ?? Date.now()) - started;
    const remaining = totalBudget - elapsed;
    if (remaining < 250) break;
    results.push(await pollSlackDmMemberAccount(env, row.member_account_id, { ...optionsInput, maxRuntimeMs: remaining }, deps));
  }
  return results;
}

export async function slackChatUpdate(token: string, input: { channel: string; ts: string; text: string }, fetchImpl: Fetch = fetch): Promise<void> {
  await writeApi("chat.update", token, { channel: input.channel, ts: input.ts, text: input.text }, fetchImpl);
}
export async function slackChatDelete(token: string, input: { channel: string; ts: string }, fetchImpl: Fetch = fetch): Promise<void> {
  await writeApi("chat.delete", token, { channel: input.channel, ts: input.ts }, fetchImpl);
}
export async function slackReactionAdd(token: string, input: { channel: string; ts: string; emoji: string }, fetchImpl: Fetch = fetch): Promise<void> {
  await writeApi("reactions.add", token, { channel: input.channel, timestamp: input.ts, name: input.emoji }, fetchImpl, ["already_reacted"]);
}
export async function slackReactionRemove(token: string, input: { channel: string; ts: string; emoji: string }, fetchImpl: Fetch = fetch): Promise<void> {
  await writeApi("reactions.remove", token, { channel: input.channel, timestamp: input.ts, name: input.emoji }, fetchImpl, ["no_reaction"]);
}

export interface SlackExternalUploadStart { fileId: string; uploadUrl: string }
export async function slackGetUploadUrlExternal(token: string, input: { fileName: string; length: number }, fetchImpl: Fetch = fetch): Promise<SlackExternalUploadStart> {
  let response: Response;
  try {
    response = await fetchImpl(`${API}/files.getUploadURLExternal`, {
      method: "POST",
      redirect: "manual",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ filename: input.fileName, length: String(input.length) }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new SlackApiOutcomeError("Slack upload URL outcome is unknown after a network failure.", false);
  }
  const value = await response.json().catch(() => null) as { ok?: boolean; error?: string; upload_url?: string; file_id?: string } | null;
  if (!response.ok || value?.ok !== true || typeof value.upload_url !== "string" || typeof value.file_id !== "string") {
    const error = value?.error ?? `Slack API ${response.status}`;
    throw new SlackApiOutcomeError(cleanError(error), response.status >= 400 && response.status < 500 && !UNCERTAIN_API_ERRORS.has(error));
  }
  return { fileId: value.file_id, uploadUrl: value.upload_url };
}
export async function slackUploadFileToExternalUrl(uploadUrl: string, bytes: Uint8Array, fetchImpl: Fetch = fetch): Promise<void> {
  let response: Response;
  try {
    response = await fetchImpl(uploadUrl, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/octet-stream" }, body: bytes as BodyInit, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new SlackApiOutcomeError("Slack file upload outcome is unknown after a network failure.", false);
  }
  if (!response.ok) throw new SlackApiOutcomeError(`Slack file upload failed (${response.status}).`, response.status >= 400 && response.status < 500 && response.status !== 408);
}
export async function slackCompleteUploadExternal(token: string, input: { fileId: string; title: string; channelId?: string | null; initialComment?: string | null; threadTs?: string | null }, fetchImpl: Fetch = fetch): Promise<{ fileId: string; externalMessageId: string | null }> {
  const value = await writeApi("files.completeUploadExternal", token, {
    files: [{ id: input.fileId, title: input.title }],
    ...(input.channelId ? { channel_id: input.channelId } : {}),
    ...(input.initialComment ? { initial_comment: input.initialComment } : {}),
    ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
  }, fetchImpl);
  let externalMessageId: string | null = null;
  const files = Array.isArray(value.files) ? value.files : [];
  const first = files[0] as { id?: unknown; shares?: unknown } | undefined;
  const shares = typeof first?.shares === "object" && first.shares !== null ? first.shares as Record<string, unknown> : {};
  for (const visibility of ["private", "public"]) {
    const byChannel = shares[visibility];
    if (typeof byChannel !== "object" || byChannel === null || !input.channelId) continue;
    const entries = (byChannel as Record<string, unknown>)[input.channelId];
    if (Array.isArray(entries) && entries[0] && typeof (entries[0] as { ts?: unknown }).ts === "string") {
      externalMessageId = String((entries[0] as { ts?: unknown }).ts);
      break;
    }
  }
  return { fileId: typeof first?.id === "string" ? first.id : input.fileId, externalMessageId };
}
export interface SlackFileUploadDeps {
  fetch?: Fetch;
  getUploadUrl?: typeof slackGetUploadUrlExternal;
  uploadBytes?: typeof slackUploadFileToExternalUrl;
  completeUpload?: typeof slackCompleteUploadExternal;
}
/** Slack's external-upload flow. The transient credential-bearing upload URL stays local to this call. */
export async function uploadSlackFileExternal(token: string, input: { bytes: Uint8Array; fileName: string; title?: string; channelId: string; initialComment?: string | null; threadTs?: string | null }, deps: SlackFileUploadDeps = {}): Promise<{ fileId: string; externalMessageId: string | null }> {
  const fetchImpl = deps.fetch ?? fetch;
  const start = await (deps.getUploadUrl ?? slackGetUploadUrlExternal)(token, { fileName: input.fileName, length: input.bytes.byteLength }, fetchImpl);
  await (deps.uploadBytes ?? slackUploadFileToExternalUrl)(start.uploadUrl, input.bytes, fetchImpl);
  return await (deps.completeUpload ?? slackCompleteUploadExternal)(token, {
    fileId: start.fileId,
    title: input.title ?? input.fileName,
    channelId: input.channelId,
    initialComment: input.initialComment ?? null,
    threadTs: input.threadTs ?? null,
  }, fetchImpl);
}

export type SlackOutboundOperationKind = "edit" | "delete" | "reaction_add" | "reaction_remove" | "attachment";
export type SlackOutboundOperationStatus = "pending" | "sending" | "sent" | "failed" | "unknown" | "blocked" | "unsupported";
export interface SlackOutboundOperation {
  operationId: string;
  tenantId: string;
  workspaceId: string;
  provider: string;
  connectionId: string;
  linkId: string | null;
  dmLinkId: string | null;
  roomId: string;
  messageId: string;
  memberAccountId: string;
  externalChannelId: string;
  externalMessageId: string | null;
  kind: SlackOutboundOperationKind;
  operationKey: string;
  payload: Record<string, unknown>;
  status: SlackOutboundOperationStatus;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  sentAt: number | null;
}
function operationOut(row: Record<string, unknown>): SlackOutboundOperation {
  let payload: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(String(row.payload_json));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
  } catch {}
  return {
    operationId: String(row.operation_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    provider: String(row.provider),
    connectionId: String(row.connection_id),
    linkId: str(row.link_id),
    dmLinkId: str(row.dm_link_id),
    roomId: String(row.room_id),
    messageId: String(row.message_id),
    memberAccountId: String(row.member_account_id),
    externalChannelId: String(row.external_channel_id),
    externalMessageId: str(row.external_message_id),
    kind: String(row.kind) as SlackOutboundOperationKind,
    operationKey: String(row.operation_key),
    payload,
    status: String(row.status) as SlackOutboundOperationStatus,
    error: str(row.error),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    sentAt: row.sent_at === null || row.sent_at === undefined ? null : Number(row.sent_at),
  };
}
function assertSafePayload(payload: unknown, depth = 0): void {
  if (depth > 8) throw new Error("Operation payload is too deep.");
  if (typeof payload === "string" && /xox[a-zA-Z]-[A-Za-z0-9-]+/.test(payload)) throw new Error("Operation payload must not contain Slack tokens.");
  if (Array.isArray(payload)) {
    for (const item of payload) assertSafePayload(item, depth + 1);
    return;
  }
  if (typeof payload !== "object" || payload === null) return;
  for (const [key, value] of Object.entries(payload)) {
    const lowered = key.toLowerCase();
    if (lowered.includes("token") || lowered.includes("secret") || lowered === "url_private" || lowered === "url_private_download" || lowered === "upload_url") throw new Error("Operation payload must not contain credentials or credential-bearing URLs.");
    assertSafePayload(value, depth + 1);
  }
}
export interface QueueSlackOutboundOperationInput {
  tenantId: string;
  workspaceId: string;
  connectionId: string;
  linkId?: string | null;
  dmLinkId?: string | null;
  roomId: string;
  messageId: string;
  memberAccountId: string;
  externalChannelId: string;
  externalMessageId?: string | null;
  kind: SlackOutboundOperationKind;
  operationKey: string;
  payload: Record<string, unknown>;
  now?: number;
}
export async function queueSlackOutboundOperation(env: Db, input: QueueSlackOutboundOperationInput): Promise<{ operation: SlackOutboundOperation; created: boolean }> {
  if (!/^[A-Za-z0-9:_.=-]{1,220}$/.test(input.operationKey)) throw new Error("A stable operation_key is required.");
  if (!input.roomId || !input.messageId || !input.memberAccountId || !input.externalChannelId) throw new Error("Operation scope is incomplete.");
  assertSafePayload(input.payload);
  const payloadJson = JSON.stringify(input.payload);
  if (new TextEncoder().encode(payloadJson).byteLength > MAX_OPERATION_PAYLOAD_BYTES) throw new Error("Operation payload is too large.");
  const now = input.now ?? Date.now();
  const inserted = await env.AGENT_AUDIT.prepare(`INSERT OR IGNORE INTO sync_outbound_operations (operation_id,tenant_id,workspace_id,provider,connection_id,link_id,dm_link_id,room_id,message_id,member_account_id,external_channel_id,external_message_id,kind,operation_key,payload_json,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`)
    .bind(`sop_${randomHex(12)}`, input.tenantId, input.workspaceId, "slack", input.connectionId, input.linkId ?? null, input.dmLinkId ?? null, input.roomId, input.messageId, input.memberAccountId, input.externalChannelId, input.externalMessageId ?? null, input.kind, input.operationKey, payloadJson, now, now).run();
  const row = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_outbound_operations WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND operation_key=?")
    .bind(input.tenantId, input.workspaceId, input.operationKey).first<Record<string, unknown>>();
  if (!row) throw new Error("Slack outbound operation was not persisted.");
  return { operation: operationOut(row), created: Number(inserted.meta?.changes ?? 0) === 1 };
}
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object" && value !== null) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export async function slackOutboundOperationKey(kind: SlackOutboundOperationKind, parts: Record<string, unknown>): Promise<string> {
  return `slack:${kind}:${(await sha256Hex(stableStringify(parts))).slice(0, 32)}`;
}
export async function slackOutboundOperationById(env: Db, operationId: string): Promise<SlackOutboundOperation | null> {
  const row = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_outbound_operations WHERE operation_id=? AND provider='slack'").bind(operationId).first<Record<string, unknown>>();
  return row ? operationOut(row) : null;
}
async function claimOperation(env: Db, operationId: string, now: number): Promise<boolean> {
  const result = await env.AGENT_AUDIT.prepare("UPDATE sync_outbound_operations SET status='sending',updated_at=? WHERE operation_id=? AND provider='slack' AND status='pending'")
    .bind(now, operationId).run();
  return Number(result.meta?.changes ?? 0) === 1;
}
export async function finishSlackOutboundOperation(env: Db, operationId: string, patch: { status: Exclude<SlackOutboundOperationStatus, "pending" | "sending">; error?: string | null; externalMessageId?: string | null; now: number }): Promise<void> {
  await env.AGENT_AUDIT.prepare(`UPDATE sync_outbound_operations SET status=?,error=?,updated_at=?,sent_at=CASE WHEN ?='sent' THEN ? ELSE sent_at END,external_message_id=COALESCE(external_message_id,?) WHERE operation_id=? AND provider='slack'`)
    .bind(patch.status, patch.error ?? null, patch.now, patch.status, patch.now, patch.externalMessageId ?? null, operationId).run();
}
function requiredOperationScopes(kind: SlackOutboundOperationKind): readonly string[] {
  if (kind === "edit" || kind === "delete") return ["chat:write"];
  if (kind === "reaction_add" || kind === "reaction_remove") return ["reactions:write"];
  return ["files:write"];
}
function validEmoji(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 100 && !/\s/.test(value);
}
async function r2Bytes(bucket: R2Bucket, key: string, maxBytes: number): Promise<Uint8Array | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new Error("Slack outbound attachment exceeds the size limit.");
  return bytes;
}
export interface SlackOutboundOperationProcessDeps {
  now?: () => number;
  fetch?: Fetch;
  openMemberToken?: (env: Env, account: MemberAccountRow) => Promise<string>;
  uploadFile?: typeof uploadSlackFileExternal;
  attachmentPolicy?: SlackAttachmentPolicy;
}
/** Claim and process one pending operation. Unknown outcomes are terminal until polling reconciliation proves the desired state. */
export async function processSlackOutboundOperation(env: Env, operationId: string, deps: SlackOutboundOperationProcessDeps = {}): Promise<SlackOutboundOperation | null> {
  const initial = await slackOutboundOperationById(env, operationId);
  if (!initial || initial.status !== "pending") return initial;
  const now = deps.now?.() ?? Date.now();
  if (!await claimOperation(env, operationId, now)) return await slackOutboundOperationById(env, operationId);
  const finish = async (status: Exclude<SlackOutboundOperationStatus, "pending" | "sending">, error: string | null = null, externalMessageId: string | null = null) => {
    await finishSlackOutboundOperation(env, operationId, { status, error, externalMessageId, now: deps.now?.() ?? Date.now() });
    return await slackOutboundOperationById(env, operationId);
  };
  try {
    const account = await accountById(env, initial.memberAccountId);
    if (!account || account.tenant_id !== initial.tenantId || account.workspace_id !== initial.workspaceId || account.connection_id !== initial.connectionId || account.status !== "active" || !account.token_cipher || !account.token_key_id || !await syncConnectionInstallationActive(env, initial.connectionId)) {
      return await finish("blocked", "Slack installation or account disconnected.");
    }
    if (!initial.linkId && !initial.dmLinkId) return await finish("blocked", "Slack operation has no active channel or DM target.");
    if (initial.dmLinkId) {
      const link = await linkById(env, initial.dmLinkId);
      if (!link || link.member_account_id !== account.member_account_id || link.room_id !== initial.roomId || link.external_conversation_id !== initial.externalChannelId || Number(link.active) !== 1 || link.state === "paused" || link.state === "unlinked" || Number(account.dm_opt_in) !== 1 || account.dm_revoked_at !== null) {
        return await finish("blocked", "Slack DM link is not active for this member.");
      }
    }
    if (initial.linkId) {
      const channelLink = await env.AGENT_AUDIT.prepare("SELECT state,active,connection_id,room_id,external_channel_id FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND link_id=?")
        .bind(initial.tenantId, initial.workspaceId, initial.linkId).first<Record<string, unknown>>();
      if (!channelLink || Number(channelLink.active) !== 1 || channelLink.connection_id !== initial.connectionId || channelLink.room_id !== initial.roomId || channelLink.external_channel_id !== initial.externalChannelId || channelLink.state === "paused" || channelLink.state === "unlinked" || channelLink.state === "error") {
        return await finish("blocked", "Slack channel link is not active for this operation.");
      }
    }
    const granted = scopeSet(accountScopes(account));
    const required = requiredOperationScopes(initial.kind);
    if (!required.every((scope) => granted.has(scope))) return await finish("unsupported", `Slack member is missing ${required.join(",")}.`);
    let token: string;
    try {
      token = await (deps.openMemberToken ?? openToken)(env, account);
    } catch {
      return await finish("blocked", "Slack member credential unavailable.");
    }
    const fetchImpl = deps.fetch ?? fetch;
    if (initial.kind === "edit") {
      if (!initial.externalMessageId || typeof initial.payload.text !== "string" || initial.payload.text.length > 3900) return await finish("failed", "Slack edit payload is invalid.");
      await slackChatUpdate(token, { channel: initial.externalChannelId, ts: initial.externalMessageId, text: initial.payload.text }, fetchImpl);
      return await finish("sent");
    }
    if (initial.kind === "delete") {
      if (!initial.externalMessageId) return await finish("failed", "Slack delete payload is invalid.");
      await slackChatDelete(token, { channel: initial.externalChannelId, ts: initial.externalMessageId }, fetchImpl);
      return await finish("sent");
    }
    if (initial.kind === "reaction_add" || initial.kind === "reaction_remove") {
      if (!initial.externalMessageId || !validEmoji(initial.payload.emoji)) return await finish("failed", "Slack reaction payload is invalid.");
      const input = { channel: initial.externalChannelId, ts: initial.externalMessageId, emoji: initial.payload.emoji };
      if (initial.kind === "reaction_add") await slackReactionAdd(token, input, fetchImpl);
      else await slackReactionRemove(token, input, fetchImpl);
      return await finish("sent");
    }
    const policy = deps.attachmentPolicy ?? DEFAULT_SLACK_ATTACHMENT_POLICY;
    const fileName = typeof initial.payload.fileName === "string" ? initial.payload.fileName.slice(0, 180) : "";
    const mime = typeof initial.payload.mime === "string" ? initial.payload.mime.toLowerCase() : "application/octet-stream";
    const decision = evaluateSlackAttachment({ id: "outbound", name: fileName, mimetype: mime, size: initial.payload.sizeBytes as number | undefined }, policy);
    if (!fileName || !decision.accepted) return await finish("failed", decision.reason ?? "Slack attachment payload is invalid.");
    let r2Key = str(initial.payload.r2Key);
    let attachmentRow: Record<string, unknown> | null = null;
    if (!r2Key && str(initial.payload.attachmentId)) {
      attachmentRow = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_attachments WHERE tenant_id=? AND workspace_id=? AND attachment_id=? AND provider='slack'")
        .bind(initial.tenantId, initial.workspaceId, String(initial.payload.attachmentId)).first<Record<string, unknown>>();
      r2Key = str(attachmentRow?.r2_key);
    }
    const bucket = bucketFor(env);
    if (!r2Key || !bucket) return await finish("failed", "Slack outbound attachment bytes are unavailable.");
    const bytes = await r2Bytes(bucket, r2Key, policy.maxBytes);
    if (!bytes) return await finish("failed", "Slack outbound attachment bytes are unavailable.");
    const digest = await sha256Hex(bytes);
    if (str(initial.payload.sha256) && initial.payload.sha256 !== digest) return await finish("failed", "Slack outbound attachment digest mismatch.");
    const upload = await (deps.uploadFile ?? uploadSlackFileExternal)(token, {
      bytes,
      fileName,
      title: typeof initial.payload.title === "string" ? initial.payload.title : fileName,
      channelId: initial.externalChannelId,
      initialComment: str(initial.payload.initialComment),
      threadTs: str(initial.payload.threadTs),
    }, { fetch: fetchImpl });
    const externalMessageId = upload.externalMessageId ?? initial.externalMessageId;
    await upsertAttachment(env, {
      tenantId: initial.tenantId,
      workspaceId: initial.workspaceId,
      connectionId: initial.connectionId,
      linkId: initial.linkId,
      dmLinkId: initial.dmLinkId,
      roomId: initial.roomId,
      messageId: initial.messageId,
      direction: "outbound",
      externalMessageId,
      externalFileId: upload.fileId,
      fileName,
      mime,
      sizeBytes: bytes.byteLength,
      sha256: digest,
      r2Key,
      status: "mirrored",
      now: deps.now?.() ?? Date.now(),
    });
    if (attachmentRow && str(initial.payload.attachmentId)) {
      await env.AGENT_AUDIT.prepare("UPDATE sync_attachments SET external_file_id=?,external_message_id=COALESCE(external_message_id,?),status='mirrored',sha256=?,updated_at=? WHERE attachment_id=?")
        .bind(upload.fileId, externalMessageId, digest, deps.now?.() ?? Date.now(), String(initial.payload.attachmentId)).run();
    }
    return await finish("sent", null, externalMessageId);
  } catch (error) {
    if (error instanceof SlackApiOutcomeError) return await finish(error.outcomeKnown ? "failed" : "unknown", cleanError(error));
    return await finish("unknown", cleanError(error instanceof Error ? error : "Slack operation outcome is unknown."));
  }
}
export async function processPendingSlackOutboundOperations(env: Env, limitInput = 10, deps: SlackOutboundOperationProcessDeps = {}): Promise<number> {
  const limit = intBound(limitInput, 10, 1, 50);
  const rows = await env.AGENT_AUDIT.prepare("SELECT operation_id FROM sync_outbound_operations WHERE provider='slack' AND status='pending' ORDER BY created_at LIMIT ?")
    .bind(limit).all<{ operation_id: string }>();
  let count = 0;
  for (const row of rows.results ?? []) {
    await processSlackOutboundOperation(env, row.operation_id, deps).catch(() => {});
    count++;
  }
  return count;
}
export async function reconcileStaleSlackOutboundOperations(env: Db, now = Date.now(), limitInput = 10): Promise<number> {
  const limit = intBound(limitInput, 10, 1, 50);
  const rows = await env.AGENT_AUDIT.prepare("SELECT operation_id FROM sync_outbound_operations WHERE provider='slack' AND status='sending' AND updated_at<? ORDER BY updated_at LIMIT ?")
    .bind(now - 60_000, limit).all<{ operation_id: string }>();
  for (const row of rows.results ?? []) await finishSlackOutboundOperation(env, row.operation_id, { status: "unknown", error: "Slack operation outcome uncertain after processor timeout.", now });
  return rows.results?.length ?? 0;
}
/** Finish an operation only when exact polled external state already proves the desired outcome. */
export async function reconcileSlackOutboundOperationsForMessage(env: Db, input: {
  tenantId: string;
  workspaceId: string;
  externalChannelId: string;
  externalMessageId: string;
  text?: string;
  editedUserId?: string | null;
  deleted?: boolean;
  reactions?: Array<{ name: string; users: string[] }>;
  files?: SlackFileMetadata[];
  now?: number;
}): Promise<number> {
  const now = input.now ?? Date.now();
  const rows = await env.AGENT_AUDIT.prepare(`SELECT * FROM sync_outbound_operations
    WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND external_channel_id=? AND external_message_id=? AND status IN ('pending','sending','unknown')`)
    .bind(input.tenantId, input.workspaceId, input.externalChannelId, input.externalMessageId).all<Record<string, unknown>>();
  let count = 0;
  for (const row of rows.results ?? []) {
    const operation = operationOut(row);
    const account = await env.AGENT_AUDIT.prepare("SELECT external_user_id FROM sync_member_accounts WHERE member_account_id=?")
      .bind(operation.memberAccountId).first<{ external_user_id: string }>();
    if (!account) continue;
    const externalUser = String(account.external_user_id);
    let proved = false;
    if (operation.kind === "delete" && input.deleted === true) proved = true;
    if (operation.kind === "edit" && !input.deleted && input.editedUserId === externalUser && typeof operation.payload.text === "string" && input.text === operation.payload.text) proved = true;
    if (operation.kind === "reaction_add" && validEmoji(operation.payload.emoji)) proved = (input.reactions ?? []).some((reaction) => reaction.name === operation.payload.emoji && reaction.users.includes(externalUser));
    if (operation.kind === "reaction_remove" && validEmoji(operation.payload.emoji)) proved = !(input.reactions ?? []).some((reaction) => reaction.name === operation.payload.emoji && reaction.users.includes(externalUser));
    if (operation.kind === "attachment") {
      const fileIds = new Set((input.files ?? []).map((file) => file.id).filter((id): id is string => typeof id === "string"));
      proved = [operation.payload.external_file_id, operation.payload.file_id, operation.payload.externalFileId].some((id) => typeof id === "string" && fileIds.has(id));
    }
    if (!proved) continue;
    await finishSlackOutboundOperation(env, operation.operationId, { status: "sent", error: null, externalMessageId: input.externalMessageId, now });
    count++;
  }
  return count;
}
