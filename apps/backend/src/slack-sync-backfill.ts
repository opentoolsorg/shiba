import { slackBotToken } from "./slack-installations-store.js";
import { findMappedMessage, isShibaSlackUpload, linkById, recordMappedMessage, updateChannelLink, upsertSyncIdentity, syncIdentityMap, connectionForWorkspace } from "./sync-store.js";
import { ensureSlackAuthor, insertSyncedMessage, slackMessageBody, slackThreadRoot, slackTsMillis } from "./slack-sync.js";
import { isSlackPersonSubtype } from "./slack-context.js";
import type { Env } from "./env.js";

export interface SlackHistoryMessage {
  ts: string; user?: string; text?: string; thread_ts?: string; bot_id?: string; subtype?: string; reply_count?: number; files?: unknown;
  /** Only on a message from an app. */
  username?: string; bot_profile?: { name?: string }; attachments?: Array<{ fallback?: string }>;
}
export interface SlackHistoryPage { messages: SlackHistoryMessage[]; hasMore: boolean; cursor: string | null; oldestTs?: string }
export interface SlackBackfillDeps {
  now?: () => number;
  historyPage?: (token: string, channel: string, cursor: string | null) => Promise<SlackHistoryPage>;
  sleep?: (ms: number) => Promise<void>;
}
export class SlackRateLimited extends Error { constructor(readonly retryAfterMs: number) { super("Slack rate limited."); } }

/** A message that a person wrote, so not a bot message or a notice such as "joined the channel". */
export type SlackPersonMessage = SlackHistoryMessage & { user: string; text: string };
export function isSlackPersonMessage(message: SlackHistoryMessage): message is SlackPersonMessage {
  return Boolean(message.ts && message.user) && !message.bot_id && typeof message.text === "string" && isSlackPersonSubtype(message.subtype);
}

/** Slack refused a read. `code` is Slack's own word for the reason. */
export class SlackReadError extends Error { constructor(readonly code: string) { super(code); } }

export async function readSlackMessages(token: string, method: "conversations.history" | "conversations.replies", params: Record<string, string>): Promise<SlackHistoryPage> {
  const response = await fetch(`https://slack.com/api/${method}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(10_000) });
  const value = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; messages?: SlackHistoryMessage[]; has_more?: boolean; response_metadata?: { next_cursor?: string } };
  if (response.status === 429 || value.error === "ratelimited") throw new SlackRateLimited(Number(response.headers.get("retry-after") ?? 60) * 1000);
  if (!response.ok || value.ok !== true || !Array.isArray(value.messages)) throw new SlackReadError(typeof value.error === "string" ? value.error : "Slack history unavailable.");
  return { messages: value.messages, hasMore: value.has_more === true, cursor: value.response_metadata?.next_cursor || null };
}

/** One page of the channel, newest first. It has the first message of each thread, but not the replies. */
export function slackChannelPage(token: string, channel: string, cursor: string | null, read = readSlackMessages): Promise<SlackHistoryPage> {
  return read(token, "conversations.history", { channel, limit: "100", ...(cursor ? { cursor } : {}) });
}
export const startsSlackThread = (message: SlackHistoryMessage) => Boolean(message.ts) && (message.reply_count ?? 0) > 0;
/** One page of the replies in a thread, with the first message of the thread as `root`. A thread that somebody deleted has no replies. */
export async function slackRepliesPage(token: string, channel: string, rootTs: string, cursor: string | null, read = readSlackMessages): Promise<Pick<SlackHistoryPage, "messages" | "cursor"> & { root?: SlackHistoryMessage }> {
  try {
    const page = await read(token, "conversations.replies", { channel, ts: rootTs, limit: "200", ...(cursor ? { cursor } : {}) });
    return {
      root: page.messages.find((message) => message.ts === rootTs),
      messages: page.messages.filter((message) => message.ts !== rootTs),
      cursor: page.hasMore ? page.cursor : null,
    };
  } catch (error) {
    if (error instanceof SlackReadError && error.code === "thread_not_found") return { messages: [], cursor: null };
    throw error;
  }
}
async function slackThreadReplies(token: string, channel: string, rootTs: string): Promise<SlackHistoryMessage[]> {
  const replies: SlackHistoryMessage[] = [];
  let cursor: string | null = null;
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    const page = await slackRepliesPage(token, channel, rootTs, cursor);
    replies.push(...page.messages);
    cursor = page.cursor;
    if (!cursor) break;
  }
  return replies;
}

/** A channel page with the replies of its threads, so that backfill and live events give the same messages. */
export async function slackHistoryPage(token: string, channel: string, cursor: string | null): Promise<SlackHistoryPage> {
  const page = await slackChannelPage(token, channel, cursor);
  const messages = [...page.messages];
  for (const root of page.messages.filter(startsSlackThread)) messages.push(...await slackThreadReplies(token, channel, root.ts));
  return { ...page, messages };
}

export async function insertHistoricalSlackMessage(env: Env, tenantId: string, workspaceId: string, linkId: string, message: SlackHistoryMessage) {
  const link = await linkById(env, tenantId, workspaceId, linkId); if (!link) return;
  if (!isSlackPersonMessage(message)) return;
  if (await findMappedMessage(env, tenantId, workspaceId, link.externalChannelId, message.ts)) return;
  if (message.subtype === "file_share" && await isShibaSlackUpload(env, { tenantId, workspaceId, channelId: link.externalChannelId, externalUserId: message.user, files: message.files })) return;
  const connection = await connectionForWorkspace(env, tenantId, workspaceId);
  if (!connection) return;
  const now = Date.now(), channelId = link.externalChannelId, roomId = link.roomId;
  const identities = await syncIdentityMap(env, tenantId, workspaceId, link.connectionId);
  const author = await ensureSlackAuthor(env, { tenantId, workspaceId }, roomId, linkId, connection.externalWorkspaceId, message.user, identities.get(message.user)?.displayName ?? null, now);
  const threadTs = message.thread_ts && message.thread_ts !== message.ts ? message.thread_ts : null;
  const threadRootMessageId = threadTs ? await slackThreadRoot(env, { tenantId, workspaceId }, roomId, channelId, threadTs) : null;
  const messageId = await insertSyncedMessage(env, {
    tenantId, workspaceId, roomId, channelId, externalTs: message.ts, senderUserId: author.userId, senderActorId: author.actorId,
    body: slackMessageBody(message.text, message.files, identities), createdAt: slackTsMillis(message.ts), threadRootMessageId,
  });
  await recordMappedMessage(env, { tenantId, workspaceId, connectionId: link.connectionId, linkId, channelId, externalTs: message.ts, threadTs, externalUserId: message.user, roomId, messageId, direction: "inbound", now });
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
  const token = await slackBotToken(env, workspaceId, connection.externalWorkspaceId);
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
