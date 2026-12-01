import type { Env } from "./env.js";
import { openSlackSecret } from "./slack-installations-crypto.js";
import { slackMemberHasDmScopes } from "./slack-sync-member-oauth.js";
import { slackMrkdwnToCollaboration, slackTsMillis, syncedSlackMessageId } from "./slack-sync.js";
import { ensureExternalDmAuthor, ensureExternalDmMirror } from "./sync-dm-store.js";
import { dueDmPollAccounts, findMappedMessage, markDmAccountPolled, recordAttachment, recordMappedMessage, updateDmLink, upsertSyncIdentity } from "./sync-store.js";
import { randomHex } from "./mailbox-store.js";

type Fetch = typeof fetch;
type Db = Pick<Env, "AGENT_AUDIT">;
const DM_FILE_LIMIT = 20 * 1024 * 1024;
const SAFE_MIME = /^(text\/|image\/(png|jpeg|gif|webp)|application\/(pdf|json|zip|x-zip-compressed|vnd\.openxmlformats-officedocument\.|msword))/i;

interface SlackConversation { id?: string; name?: string; is_im?: boolean; is_mpim?: boolean; user?: string }
interface SlackFile { id?: string; name?: string; mimetype?: string; size?: number; url_private?: string }
interface SlackHistoryMessage { type?: string; subtype?: string; user?: string; text?: string; ts?: string; thread_ts?: string; files?: SlackFile[]; edited?: unknown }

async function slackApi(token: string, method: string, params: Record<string, string>, fetchImpl: Fetch): Promise<Record<string, unknown>> {
  const response = await fetchImpl(`https://slack.com/api/${method}`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || !body || body.ok !== true) {
    const error = new Error(typeof body?.error === "string" ? `Slack ${method} failed: ${body.error}` : `Slack ${method} outcome uncertain.`) as Error & { retryAfter?: number };
    if (response.status === 429) error.retryAfter = Number(response.headers.get("retry-after") ?? 60) * 1000;
    throw error;
  }
  return body;
}

async function memberAccessToken(env: Env, row: Record<string, unknown>): Promise<string> {
  const opened = await openSlackSecret(env, {
    workspaceId: String(row.workspace_id), subject: String(row.member_account_id), purpose: `member:${row.connection_id}:${row.external_user_id}`,
  }, { keyId: String(row.token_key_id), cipher: String(row.token_cipher) });
  const parsed = JSON.parse(opened) as { accessToken?: unknown };
  if (typeof parsed.accessToken !== "string" || !parsed.accessToken) throw new Error("Slack member credential unavailable.");
  return parsed.accessToken;
}

function attachmentBucket(env: Env): R2Bucket | null {
  return env.ATTACHMENTS ?? env.FILES ?? env.ARTIFACTS ?? null;
}

export async function mirrorSlackFiles(env: Env, input: {
  tenantId: string; workspaceId: string; connectionId: string; dmLinkId: string; roomId: string; messageId: string;
  externalMessageId: string; files: SlackFile[]; token: string; now: number; fetchImpl?: Fetch;
}): Promise<void> {
  const bucket = attachmentBucket(env);
  for (const file of input.files.slice(0, 8)) {
    const fileId = typeof file.id === "string" ? file.id : `unknown-${randomHex(4)}`;
    const name = (typeof file.name === "string" && file.name.trim() ? file.name.trim() : "slack-file").replace(/[\\/\0]/g, "_").slice(0, 180);
    const mime = typeof file.mimetype === "string" && file.mimetype ? file.mimetype : "application/octet-stream";
    const size = Number(file.size ?? 0);
    const base = { tenantId: input.tenantId, workspaceId: input.workspaceId, provider: "slack" as const, connectionId: input.connectionId, dmLinkId: input.dmLinkId, roomId: input.roomId, messageId: input.messageId, direction: "inbound" as const, externalMessageId: input.externalMessageId, externalFileId: fileId, fileName: name, mime, sizeBytes: Number.isFinite(size) ? size : 0, now: input.now };
    if (!bucket || size > DM_FILE_LIMIT || !SAFE_MIME.test(mime) || typeof file.url_private !== "string") {
      await recordAttachment(env, { ...base, status: "skipped", error: size > DM_FILE_LIMIT ? "File exceeds the 20 MiB sync limit." : "File type or download source is not supported." });
      continue;
    }
    const url = new URL(file.url_private);
    if (url.protocol !== "https:" || url.hostname !== "files.slack.com") {
      await recordAttachment(env, { ...base, status: "skipped", error: "Slack file host is not trusted." });
      continue;
    }
    try {
      const response = await (input.fetchImpl ?? fetch)(url.href, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${input.token}` } });
      if (!response.ok) throw new Error(`Slack file download failed (${response.status}).`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > DM_FILE_LIMIT) throw new Error("File exceeds the 20 MiB sync limit.");
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const r2Key = `sync-attachments/${input.tenantId}/${input.workspaceId}/${input.messageId}/${fileId}-${randomHex(6)}`;
      await bucket.put(r2Key, bytes, { httpMetadata: { contentType: mime, contentDisposition: `attachment; filename="${name.replaceAll('"', "")}"` } });
      await recordAttachment(env, { ...base, sizeBytes: bytes.byteLength, sha256, r2Key, status: "mirrored" });
    } catch (error) {
      await recordAttachment(env, { ...base, status: "failed", error: error instanceof Error ? error.message.slice(0, 180) : "Attachment mirroring failed." });
    }
  }
}

async function ingestSlackDmMessage(env: Env, input: {
  tenantId: string; workspaceId: string; externalWorkspaceId: string; connectionId: string; dmLinkId: string; roomId: string;
  conversationId: string; message: SlackHistoryMessage; token: string; now: number; fetchImpl: Fetch;
}): Promise<void> {
  const msg = input.message;
  if (!msg.ts || !msg.user || msg.subtype === "message_deleted" || msg.subtype === "message_changed") return;
  const mapConversationId = `${input.conversationId}:${input.dmLinkId}`;
  const existing = await findMappedMessage(env, input.tenantId, input.workspaceId, mapConversationId, msg.ts, "slack");
  if (existing) {
    if (typeof msg.text === "string") await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body=?,edited_at=CASE WHEN edited_at IS NULL THEN NULL ELSE ? END WHERE tenant_id=? AND workspace_id=? AND message_id=?")
      .bind(slackMrkdwnToCollaboration(msg.text, new Map()), msg.edited ? input.now : null, input.tenantId, input.workspaceId, String(existing.message_id)).run();
    return;
  }
  const identityName = null;
  const author = await ensureExternalDmAuthor(env, { tenantId: input.tenantId, workspaceId: input.workspaceId, roomId: input.roomId, dmLinkId: input.dmLinkId, provider: "slack", externalWorkspaceId: input.externalWorkspaceId, externalUserId: msg.user, displayName: identityName, now: input.now });
  const messageId = await syncedSlackMessageId(input.tenantId, input.workspaceId, mapConversationId, msg.ts);
  const body = slackMrkdwnToCollaboration(msg.text ?? "", new Map());
  await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
     VALUES (?,?,?,?,?,?, 'human',?,?)`,
  ).bind(input.tenantId, input.workspaceId, input.roomId, messageId, author.userId, author.actorId, body, slackTsMillis(msg.ts)).run();
  const threadTs = msg.thread_ts && msg.thread_ts !== msg.ts ? msg.thread_ts : null;
  await recordMappedMessage(env, { tenantId: input.tenantId, workspaceId: input.workspaceId, connectionId: input.connectionId, linkId: input.dmLinkId, channelId: mapConversationId, externalTs: msg.ts, threadTs, externalUserId: msg.user, roomId: input.roomId, messageId, direction: "inbound", now: input.now, provider: "slack" });
  await upsertSyncIdentity(env, { tenantId: input.tenantId, workspaceId: input.workspaceId, connectionId: input.connectionId, externalUserId: msg.user, displayName: identityName, now: input.now, provider: "slack" });
  if (Array.isArray(msg.files) && msg.files.length > 0) {
    await mirrorSlackFiles(env, { tenantId: input.tenantId, workspaceId: input.workspaceId, connectionId: input.connectionId, dmLinkId: input.dmLinkId, roomId: input.roomId, messageId, externalMessageId: msg.ts, files: msg.files, token: input.token, now: input.now, fetchImpl: input.fetchImpl });
  }
}

export async function pollSlackDmMember(env: Env, accountRow: Record<string, unknown>, fetchImpl: Fetch = fetch): Promise<void> {
  const now = Date.now();
  const scopes = JSON.parse(String(accountRow.scopes_json ?? "[]")) as string[];
  if (!slackMemberHasDmScopes(scopes) || Number(accountRow.dm_opt_in) !== 1 || String(accountRow.status) !== "active") {
    await markDmAccountPolled(env, String(accountRow.member_account_id), now, null, "Slack member must reauthorize with reviewed DM scopes before DM sync can run.");
    return;
  }
  const token = await memberAccessToken(env, accountRow);
  const listed = await slackApi(token, "conversations.list", { types: "im,mpim", limit: "20", exclude_archived: "true" }, fetchImpl);
  const channels = Array.isArray(listed.channels) ? listed.channels as SlackConversation[] : [];
  let lastError: string | null = null;
  for (const conversation of channels.slice(0, 20)) {
    if (typeof conversation.id !== "string") continue;
    try {
      const mirror = await ensureExternalDmMirror(env, {
        tenantId: String(accountRow.tenant_id), workspaceId: String(accountRow.workspace_id), provider: "slack", connectionId: String(accountRow.connection_id), memberAccountId: String(accountRow.member_account_id), userId: String(accountRow.user_id), externalConversationId: conversation.id, externalConversationName: conversation.name ?? null, now,
      });
      const link = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_dm_links WHERE dm_link_id=?").bind(mirror.dmLinkId).first<Record<string, unknown>>();
      if (!link || link.state === "paused" || Number(link.retry_after_at ?? 0) > now) continue;
      const params: Record<string, string> = { channel: conversation.id, limit: "20", include_all_metadata: "true" };
      const liveCursor = typeof link.live_cursor === "string" ? link.live_cursor : null;
      const historyCursor = typeof link.history_cursor === "string" ? link.history_cursor : null;
      if (liveCursor) params.oldest = liveCursor;
      else if (historyCursor) params.cursor = historyCursor;
      const page = await slackApi(token, "conversations.history", params, fetchImpl);
      const messages = Array.isArray(page.messages) ? page.messages as SlackHistoryMessage[] : [];
      for (const message of [...messages].reverse()) {
        await ingestSlackDmMessage(env, { tenantId: String(accountRow.tenant_id), workspaceId: String(accountRow.workspace_id), externalWorkspaceId: String(accountRow.external_workspace_id), connectionId: String(accountRow.connection_id), dmLinkId: mirror.dmLinkId, roomId: mirror.roomId, conversationId: conversation.id, message, token, now, fetchImpl });
      }
      const newest = messages.map((message) => Number(message.ts ?? 0)).filter(Number.isFinite).sort((a, b) => b - a)[0];
      const metadata = page.response_metadata as { next_cursor?: unknown } | undefined;
      const nextHistory = !liveCursor && typeof metadata?.next_cursor === "string" && metadata.next_cursor ? metadata.next_cursor : null;
      await updateDmLink(env, mirror.dmLinkId, {
        state: "syncing", liveCursor: newest ? String(newest.toFixed(6)) : liveCursor,
        historyCursor: nextHistory, historyComplete: liveCursor ? Boolean(link.history_complete) : !nextHistory,
        historyPercent: liveCursor ? Number(link.history_percent ?? 100) : nextHistory ? 50 : 100,
        lastEventAt: messages.length > 0 ? now : undefined, lastPolledAt: now, lastError: null, now,
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 240) : "Slack DM polling failed.";
      const retryAfter = (error as { retryAfter?: number }).retryAfter;
      const link = await env.AGENT_AUDIT.prepare("SELECT dm_link_id FROM sync_dm_links WHERE member_account_id=? AND external_conversation_id=? AND active=1")
        .bind(accountRow.member_account_id, conversation.id).first<{ dm_link_id: string }>();
      if (link) await updateDmLink(env, link.dm_link_id, { state: retryAfter ? "catching-up" : "error", retryAfterAt: retryAfter ? now + retryAfter : null, lastError, lastPolledAt: now, now }).catch(() => undefined);
    }
  }
  await markDmAccountPolled(env, String(accountRow.member_account_id), now, null, lastError);
}

export async function pollSlackDmSync(env: Env, limit = 5, fetchImpl: Fetch = fetch): Promise<void> {
  if (!env.AGENT_AUDIT) return;
  for (const account of await dueDmPollAccounts(env, "slack", Date.now(), limit)) {
    await pollSlackDmMember(env, account, fetchImpl).catch(async (error) => {
      await markDmAccountPolled(env, String(account.member_account_id), Date.now(), null, error instanceof Error ? error.message.slice(0, 240) : "Slack DM polling failed.").catch(() => undefined);
    });
  }
}
