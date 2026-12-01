import type { Env } from "./env.js";
import { teamsAccessToken } from "./sync-outbound-operations.js";
import { ensureExternalDmMirror } from "./sync-dm-store.js";
import { dueDmPollAccounts, markDmAccountPolled, recordAttachment, updateDmLink, upsertSyncIdentity } from "./sync-store.js";
import { ingestTeamsMessage, type TeamsGraphMessage } from "./teams-sync.js";
import { randomHex } from "./mailbox-store.js";

type Fetch = typeof fetch;
const TEAMS_FILE_LIMIT = 100 * 1024 * 1024;

async function graphJson(token: string, url: string, fetchImpl: Fetch): Promise<Record<string, unknown>> {
  const response = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || !body) {
    const error = new Error(`Microsoft Graph failed (${response.status}).`) as Error & { retryAfter?: number };
    if (response.status === 429) error.retryAfter = Number(response.headers.get("retry-after") ?? 60) * 1000;
    throw error;
  }
  return body;
}
function attachmentBucket(env: Env): R2Bucket | null { return env.ATTACHMENTS ?? env.FILES ?? env.ARTIFACTS ?? null; }

async function mirrorTeamsHostedContents(env: Env, input: {
  tenantId: string; workspaceId: string; connectionId: string; dmLinkId: string; roomId: string; messageId: string;
  chatId: string; externalMessageId: string; token: string; now: number; fetchImpl: Fetch;
}): Promise<void> {
  const bucket = attachmentBucket(env);
  if (!bucket) return;
  try {
    const hosted = await graphJson(input.token, `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(input.chatId)}/messages/${encodeURIComponent(input.externalMessageId)}/hostedContents`, input.fetchImpl);
    for (const item of (Array.isArray(hosted.value) ? hosted.value : []).slice(0, 10) as Array<Record<string, unknown>>) {
      const id = typeof item.id === "string" ? item.id : `hosted-${randomHex(4)}`;
      const mime = typeof item.contentType === "string" ? item.contentType : "application/octet-stream";
      const name = `teams-inline-${id.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80)}`;
      const base = { tenantId: input.tenantId, workspaceId: input.workspaceId, provider: "teams" as const, connectionId: input.connectionId, dmLinkId: input.dmLinkId, roomId: input.roomId, messageId: input.messageId, direction: "inbound" as const, externalMessageId: input.externalMessageId, externalFileId: id, fileName: name, mime, now: input.now };
      try {
        const response = await input.fetchImpl(`https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(input.chatId)}/messages/${encodeURIComponent(input.externalMessageId)}/hostedContents/${encodeURIComponent(id)}/$value`, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${input.token}` } });
        if (!response.ok) throw new Error(`Hosted content download failed (${response.status}).`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > 4 * 1024 * 1024) throw new Error("Hosted content exceeds the 4 MiB Teams inline limit.");
        const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
        const r2Key = `sync-attachments/${input.tenantId}/${input.workspaceId}/${input.messageId}/${id}-${randomHex(6)}`;
        await bucket.put(r2Key, bytes, { httpMetadata: { contentType: mime, contentDisposition: "attachment" } });
        await recordAttachment(env, { ...base, sizeBytes: bytes.byteLength, sha256, r2Key, status: "mirrored" });
      } catch (error) {
        await recordAttachment(env, { ...base, sizeBytes: 0, status: "failed", error: error instanceof Error ? error.message.slice(0, 180) : "Hosted content mirroring failed." });
      }
    }
  } catch {
    // Hosted content is optional. Reference attachments are handled below as explicit skipped metadata.
  }
}

async function mirrorTeamsReferenceAttachments(env: Env, input: {
  tenantId: string; workspaceId: string; connectionId: string; dmLinkId: string; roomId: string; messageId: string;
  externalMessageId: string; attachments: unknown; now: number;
}): Promise<void> {
  if (!Array.isArray(input.attachments)) return;
  for (const item of input.attachments.slice(0, 10) as Array<Record<string, unknown>>) {
    const id = typeof item.id === "string" ? item.id : `ref-${randomHex(4)}`;
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim().replace(/[\\/\0]/g, "_").slice(0, 180) : "Teams attachment";
    const contentType = typeof item.contentType === "string" ? item.contentType : "reference";
    await recordAttachment(env, {
      tenantId: input.tenantId, workspaceId: input.workspaceId, provider: "teams", connectionId: input.connectionId, dmLinkId: input.dmLinkId,
      roomId: input.roomId, messageId: input.messageId, direction: "inbound", externalMessageId: input.externalMessageId, externalFileId: id,
      fileName: name, mime: contentType === "reference" ? "application/vnd.microsoft.teams.file-reference" : contentType,
      sizeBytes: 0, status: "skipped", error: "Teams file-reference attachments require a validated SharePoint/OneDrive drive-item download flow; credential-bearing URLs are not exposed.", now: input.now,
    });
  }
}

async function applyTeamsReactions(env: Env, input: { tenantId: string; workspaceId: string; roomId: string; messageId: string; reactions?: TeamsGraphMessage["reactions"] }): Promise<void> {
  if (!Array.isArray(input.reactions)) return;
  const wanted = new Set<string>();
  for (const reaction of input.reactions) {
    const user = reaction?.user?.id, emoji = reaction?.reactionType;
    if (!user || !emoji) continue;
    const userId = `teams:dm:${user}`;
    wanted.add(`${userId}\n${emoji}`);
    await env.AGENT_AUDIT.prepare("INSERT OR IGNORE INTO collaboration_reactions (tenant_id,workspace_id,room_id,message_id,user_id,emoji,created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(input.tenantId, input.workspaceId, input.roomId, input.messageId, userId, emoji, Date.now()).run();
  }
  const rows = await env.AGENT_AUDIT.prepare("SELECT user_id,emoji FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND message_id=? AND user_id LIKE 'teams:dm:%'")
    .bind(input.tenantId, input.workspaceId, input.messageId).all<{ user_id: string; emoji: string }>();
  for (const row of rows.results ?? []) {
    if (!wanted.has(`${row.user_id}\n${row.emoji}`)) await env.AGENT_AUDIT.prepare("DELETE FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND message_id=? AND user_id=? AND emoji=?")
      .bind(input.tenantId, input.workspaceId, input.messageId, row.user_id, row.emoji).run();
  }
}

export async function pollTeamsDmMember(env: Env, accountRow: Record<string, unknown>, fetchImpl: Fetch = fetch): Promise<void> {
  const now = Date.now();
  const scopes = JSON.parse(String(accountRow.scopes_json ?? "[]")) as string[];
  if (!scopes.includes("Chat.ReadWrite") || Number(accountRow.dm_opt_in) !== 1 || String(accountRow.status) !== "active") {
    await markDmAccountPolled(env, String(accountRow.member_account_id), now, null, "Teams member must reauthorize with Chat.ReadWrite before DM sync can run.");
    return;
  }
  const token = await teamsAccessToken(env, accountRow, fetchImpl);
  const listed = await graphJson(token, "https://graph.microsoft.com/v1.0/me/chats?$top=20&$expand=members", fetchImpl);
  const chats = Array.isArray(listed.value) ? listed.value as Array<Record<string, unknown>> : [];
  let lastError: string | null = null;
  for (const chat of chats.slice(0, 20)) {
    const chatId = typeof chat.id === "string" ? chat.id : null;
    if (!chatId) continue;
    try {
      const topic = typeof chat.topic === "string" && chat.topic ? chat.topic : null;
      const mirror = await ensureExternalDmMirror(env, {
        tenantId: String(accountRow.tenant_id), workspaceId: String(accountRow.workspace_id), provider: "teams", connectionId: String(accountRow.connection_id), memberAccountId: String(accountRow.member_account_id), userId: String(accountRow.user_id), externalConversationId: chatId, externalConversationName: topic, now,
      });
      const link = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_dm_links WHERE dm_link_id=?").bind(mirror.dmLinkId).first<Record<string, unknown>>();
      if (!link || link.state === "paused" || Number(link.retry_after_at ?? 0) > now) continue;
      const page = await graphJson(token, `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(chatId)}/messages?$top=20&$orderby=lastModifiedDateTime desc`, fetchImpl);
      const messages = Array.isArray(page.value) ? page.value as TeamsGraphMessage[] : [];
      for (const message of [...messages].reverse()) {
        await ingestTeamsMessage(env, String(accountRow.tenant_id), String(accountRow.workspace_id), String(accountRow.external_workspace_id), String(accountRow.connection_id), {
          linkId: mirror.dmLinkId, roomId: mirror.roomId, externalChannelId: chatId, externalTeamId: null,
        }, message, message.deletedDateTime ? "deleted" : message.lastModifiedDateTime ? "updated" : "created");
        const mapped = await env.AGENT_AUDIT.prepare("SELECT message_id FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND provider='teams' AND external_channel_id=? AND external_message_id=?")
          .bind(accountRow.tenant_id, accountRow.workspace_id, chatId, message.id).first<{ message_id: string }>();
        if (mapped) {
          await applyTeamsReactions(env, { tenantId: String(accountRow.tenant_id), workspaceId: String(accountRow.workspace_id), roomId: mirror.roomId, messageId: mapped.message_id, reactions: message.reactions });
          const attachments = (message as unknown as { attachments?: unknown }).attachments;
          await mirrorTeamsReferenceAttachments(env, { tenantId: String(accountRow.tenant_id), workspaceId: String(accountRow.workspace_id), connectionId: String(accountRow.connection_id), dmLinkId: mirror.dmLinkId, roomId: mirror.roomId, messageId: mapped.message_id, externalMessageId: String(message.id), attachments, now });
          await mirrorTeamsHostedContents(env, { tenantId: String(accountRow.tenant_id), workspaceId: String(accountRow.workspace_id), connectionId: String(accountRow.connection_id), dmLinkId: mirror.dmLinkId, roomId: mirror.roomId, messageId: mapped.message_id, chatId, externalMessageId: String(message.id), token, now, fetchImpl });
        }
        const uid = message.from?.user?.id;
        if (uid) await upsertSyncIdentity(env, { tenantId: String(accountRow.tenant_id), workspaceId: String(accountRow.workspace_id), connectionId: String(accountRow.connection_id), externalUserId: uid, displayName: message.from?.user?.displayName ?? null, now, provider: "teams" });
      }
      await updateDmLink(env, mirror.dmLinkId, { state: "syncing", historyPercent: 100, historyComplete: true, lastEventAt: messages.length > 0 ? now : undefined, lastPolledAt: now, lastError: null, now });
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 240) : "Teams DM polling failed.";
      const retryAfter = (error as { retryAfter?: number }).retryAfter;
      const existing = await env.AGENT_AUDIT.prepare("SELECT dm_link_id FROM sync_dm_links WHERE member_account_id=? AND external_conversation_id=? AND active=1").bind(accountRow.member_account_id, chatId).first<{ dm_link_id: string }>();
      if (existing) await updateDmLink(env, existing.dm_link_id, { state: retryAfter ? "catching-up" : "error", retryAfterAt: retryAfter ? now + retryAfter : null, lastError, lastPolledAt: now, now }).catch(() => undefined);
    }
  }
  await markDmAccountPolled(env, String(accountRow.member_account_id), now, null, lastError);
}

export async function pollTeamsDmSync(env: Env, limit = 5, fetchImpl: Fetch = fetch): Promise<void> {
  if (!env.AGENT_AUDIT) return;
  for (const account of await dueDmPollAccounts(env, "teams", Date.now(), limit)) {
    await pollTeamsDmMember(env, account, fetchImpl).catch(async (error) => {
      await markDmAccountPolled(env, String(account.member_account_id), Date.now(), null, error instanceof Error ? error.message.slice(0, 240) : "Teams DM polling failed.").catch(() => undefined);
    });
  }
}
