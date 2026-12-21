import { activeSlackInstallationForTeam, readSlackInstallationCredential, slackOAuthConfiguration, type SlackInstallationEnv } from "./slack-installations-store.js";
import { findMappedMessage, isShibaSlackUpload, linkById, mappedThreadRoot, recordMappedMessage, updateChannelLink, upsertSyncIdentity, syncIdentityMap, connectionForWorkspace } from "./sync-store.js";
import { slackMrkdwnToCollaboration, slackTsMillis, syncedSlackMessageId } from "./slack-sync.js";
import { isSlackPersonSubtype, slackFileNote } from "./slack-context.js";
import { attachMessageV2Metadata } from "./collaboration-mentions.js";
import type { Env } from "./env.js";

export interface SlackHistoryMessage { ts: string; user?: string; text?: string; thread_ts?: string; bot_id?: string; subtype?: string; reply_count?: number; files?: unknown }
export interface SlackHistoryPage { messages: SlackHistoryMessage[]; hasMore: boolean; cursor: string | null; oldestTs?: string }
export interface SlackBackfillDeps {
  now?: () => number;
  historyPage?: (token: string, channel: string, cursor: string | null) => Promise<SlackHistoryPage>;
  sleep?: (ms: number) => Promise<void>;
}
export class SlackRateLimited extends Error { constructor(readonly retryAfterMs: number) { super("Slack rate limited."); } }

export async function slackHistoryPage(token: string, channel: string, cursor: string | null): Promise<SlackHistoryPage> {
  const body = new URLSearchParams({ channel, limit: "100" });
  if (cursor) body.set("cursor", cursor);
  const response = await fetch("https://slack.com/api/conversations.history", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString(), signal: AbortSignal.timeout(10_000) });
  const value = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; messages?: SlackHistoryMessage[]; has_more?: boolean; response_metadata?: { next_cursor?: string } };
  if (response.status === 429 || value.error === "ratelimited") throw new SlackRateLimited(Number(response.headers.get("retry-after") ?? 60) * 1000);
  if (!response.ok || value.ok !== true || !Array.isArray(value.messages)) throw new Error(typeof value.error === "string" ? value.error : "Slack history unavailable.");
  const messages = [...value.messages];
  // conversations.history returns thread roots but not their replies. Pull each
  // visible thread immediately after its root so backfill and live ingestion share
  // the same deterministic message identity and thread repair behavior.
  for (const root of value.messages) {
    if (!root.ts || !root.reply_count || root.reply_count < 1) continue;
    let replyCursor: string | null = null;
    for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
      const replyBody = new URLSearchParams({ channel, ts: root.ts, limit: "200" });
      if (replyCursor) replyBody.set("cursor", replyCursor);
      const replyResponse = await fetch("https://slack.com/api/conversations.replies", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: replyBody.toString(), signal: AbortSignal.timeout(10_000) });
      const replies = await replyResponse.json().catch(() => ({})) as { ok?: boolean; error?: string; messages?: SlackHistoryMessage[]; has_more?: boolean; response_metadata?: { next_cursor?: string } };
      if (replyResponse.status === 429 || replies.error === "ratelimited") throw new SlackRateLimited(Number(replyResponse.headers.get("retry-after") ?? 60) * 1000);
      if (!replyResponse.ok || replies.ok !== true || !Array.isArray(replies.messages)) throw new Error(typeof replies.error === "string" ? replies.error : "Slack thread history unavailable.");
      messages.push(...replies.messages.filter((message) => message.ts !== root.ts));
      replyCursor = replies.response_metadata?.next_cursor || null;
      if (!replies.has_more || !replyCursor) break;
    }
  }
  return { messages, hasMore: value.has_more === true, cursor: value.response_metadata?.next_cursor || null };
}
export async function insertHistoricalSlackMessage(env: Env, tenantId: string, workspaceId: string, linkId: string, message: SlackHistoryMessage) {
  const link = await linkById(env, tenantId, workspaceId, linkId); if (!link) return;
  if (!message.ts || message.bot_id || !message.user || typeof message.text !== "string" || !isSlackPersonSubtype(message.subtype)) return;
  if (await findMappedMessage(env, tenantId, workspaceId, link.externalChannelId, message.ts)) return;
  if (message.subtype === "file_share" && await isShibaSlackUpload(env, { tenantId, workspaceId, channelId: link.externalChannelId, externalUserId: message.user, files: message.files })) return;
  const connection = await connectionForWorkspace(env, tenantId, workspaceId);
  if (!connection) return;
  const slackUserId = `slack:${connection.externalWorkspaceId}:${message.user}`, actorId = `slack:${link.linkId}:${message.user}`, now = Date.now();
  await env.AGENT_AUDIT.prepare(`INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,created_at)
    VALUES (?,?,?,?,?,?, 'human','member','active','["room.read"]',?) ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO NOTHING`)
    .bind(tenantId, workspaceId, link.roomId, slackUserId, `Slack user ${message.user}`, actorId, now).run();
  const threadTs = message.thread_ts && message.thread_ts !== message.ts ? message.thread_ts : null;
  const threadRootMessageId = threadTs ? await mappedThreadRoot(env, tenantId, workspaceId, link.externalChannelId, threadTs) : null;
  const messageId = await syncedSlackMessageId(tenantId, workspaceId, link.externalChannelId, message.ts);
  const identities = await syncIdentityMap(env, tenantId, workspaceId, link.connectionId);
  await env.AGENT_AUDIT.prepare(`INSERT OR IGNORE INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
    VALUES (?,?,?,?,?,?, 'human',?,?)`).bind(tenantId, workspaceId, link.roomId, messageId, slackUserId, actorId, [slackMrkdwnToCollaboration(message.text, identities), slackFileNote(message.files)].filter(Boolean).join("\n"), slackTsMillis(message.ts)).run();
  await attachMessageV2Metadata(env, { tenantId, workspaceId, userId: slackUserId }, { roomId: link.roomId, messageId, threadRootMessageId }).catch(() => {});
  await recordMappedMessage(env, { tenantId, workspaceId, connectionId: link.connectionId, linkId, channelId: link.externalChannelId, externalTs: message.ts, threadTs, externalUserId: message.user, roomId: link.roomId, messageId, direction: "inbound", now });
  await upsertSyncIdentity(env, { tenantId, workspaceId, connectionId: link.connectionId, externalUserId: message.user, displayName: null, now });
}
/** One newest-first page per invocation. Retry-After is persisted before sleeping or returning. */
export async function runSlackBackfill(env: Env, tenantId: string, workspaceId: string, linkId: string, deps: SlackBackfillDeps = {}): Promise<{ imported: number; complete: boolean }> {
  const now = deps.now?.() ?? Date.now();
  const link = await linkById(env, tenantId, workspaceId, linkId);
  if (!link || link.state === "unlinked" || link.state === "paused") return { imported: 0, complete: false };
  if (link.retryAfterAt && link.retryAfterAt > now) return { imported: 0, complete: false };
  const connection = await connectionForWorkspace(env, tenantId, workspaceId);
  if (!connection || connection.status !== "connected") return { imported: 0, complete: false };
  const config = slackOAuthConfiguration(env as SlackInstallationEnv);
  const installation = await activeSlackInstallationForTeam(env as SlackInstallationEnv, config.appId, connection.externalWorkspaceId);
  if (!installation) throw new Error("Slack installation is unavailable.");
  const { token } = await readSlackInstallationCredential(env as SlackInstallationEnv, installation);
  const cursorRow = await env.AGENT_AUDIT.prepare("SELECT history_cursor FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND link_id=?").bind(tenantId, workspaceId, linkId).first<{ history_cursor: string | null }>();
  try {
    let totalImported = 0;
    let cursor = cursorRow?.history_cursor ?? null;
    for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
      const page = await (deps.historyPage ?? slackHistoryPage)(token, link.externalChannelId, cursor);
      for (const message of page.messages) { const before = await findMappedMessage(env, tenantId, workspaceId, link.externalChannelId, message.ts); await insertHistoricalSlackMessage(env, tenantId, workspaceId, linkId, message); if (!before && message.ts) totalImported++; }
      const complete = !page.hasMore || !page.cursor;
      cursor = page.cursor;
      await updateChannelLink(env, tenantId, workspaceId, linkId, {
        state: complete ? "syncing" : "history", historyCursor: complete ? null : cursor, historyComplete: complete,
        historyPercent: complete ? 100 : Math.max(link.historyPercent, Math.min(95, link.historyPercent + 20)), retryAfterAt: null, lastError: null, now: deps.now?.() ?? Date.now(),
      });
      if (complete) return { imported: totalImported, complete: true };
      if ((deps.now?.() ?? Date.now()) !== now && (await linkById(env, tenantId, workspaceId, linkId))?.state !== "history") return { imported: totalImported, complete: false };
      await (deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms))))(1_000);
    }
    return { imported: totalImported, complete: false };
  } catch (error) {
    if (error instanceof SlackRateLimited) {
      await updateChannelLink(env, tenantId, workspaceId, linkId, { state: "catching-up", retryAfterAt: now + error.retryAfterMs, lastError: "Slack rate limited.", now });
      return { imported: 0, complete: false };
    }
    await updateChannelLink(env, tenantId, workspaceId, linkId, { state: "error", lastError: error instanceof Error ? error.message.slice(0, 300) : "Slack history failed.", now });
    throw error;
  }
}
