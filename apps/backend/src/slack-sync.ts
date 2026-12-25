import { verifySlackRequest, postSlackMessageWithReceipt, SlackPostRejectedError } from "./slack.js";
import { openSlackSecret } from "./slack-installations-crypto.js";
import {
  activeLinkForChannel, connectionForExternalWorkspace, createChannelLink, findMappedMessage, inboundEvent, isShibaSlackUpload, mappedThreadRoot, markInboundEvent,
  markMappedMessageDeleted, recordDeletedBeforeArrival, recordInboundEvent, recordMappedMessage, syncIdentityMap, updateChannelLink, upsertSyncIdentity,
  claimOutbound, dmLinkByRoom, finishOutbound, updateDmLink, outboundById, claimInboundEvent, pendingOutbound, retryableInboundEvents, revokeSyncForExternalWorkspace, revokeSyncMemberExternalUsers, staleSendingOutbound, syncConnectionInstallationActive,
} from "./sync-store.js";
import { createChannel, ensureCollabV2Migrated } from "./collaboration-v2-store.js";
import { attachMessageV2Metadata } from "./collaboration-mentions.js";
import { humanActorId } from "./collaboration-store.js";
import type { Env } from "./env.js";
import { isSlackPersonSubtype, slackFileNote } from "./slack-context.js";
import { randomHex } from "./mailbox-store.js";
import { log } from "./obs/log.js";

type Db = Pick<Env, "AGENT_AUDIT">;
const BODY_LIMIT = 128 * 1024;
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });

export interface SlackSyncExecutionContext { waitUntil(promise: Promise<unknown>): void }
export interface SlackSyncDeps {
  now?: () => number;
  process?: (env: Env, provider: string, teamId: string, eventId: string) => Promise<void>;
}
interface SlackMessageEvent {
  type?: string; subtype?: string; channel?: string; user?: string; bot_id?: string; text?: string; ts?: string; thread_ts?: string;
  event_ts?: string; message?: { user?: string; text?: string; ts?: string; thread_ts?: string; edited?: unknown; files?: unknown };
  files?: unknown; deleted_ts?: string; previous_message?: { ts?: string }; item?: { type?: string; channel?: string; ts?: string }; reaction?: string; channel_type?: string; client_msg_id?: string;
  metadata?: { event_type?: string; event_payload?: { outbound_id?: unknown } }; tokens?: { bot?: unknown; oauth?: unknown };
}
async function sha(value: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
function decodeEntities(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}
/**
 * Translate Slack mrkdwn into the plain collaboration mention/link spelling. Slack escapes each `<` that a person
 * typed, so the text is decoded last. Before that, `<` always starts a link or mention from Slack.
 */
export function slackMrkdwnToCollaboration(text: string, identities: Map<string, { shibaUserId: string | null; displayName: string | null }>): string {
  return decodeEntities(text.replace(/<([^<>\s|]+)(?:\|([^<>]+))?>/g, (_whole, target: string, label?: string) => {
    if (target.startsWith("@U") || target.startsWith("@W")) {
      const id = target.slice(1), identity = identities.get(id);
      return identity?.shibaUserId ? `@user:${identity.shibaUserId}` : `@${identity?.displayName ?? `Slack user ${id}`}`;
    }
    if (target.startsWith("#C")) return `#${label ?? target.slice(1)}`;
    if (target === "!channel") return "@channel";
    if (target === "!here") return "@here";
    if (/^https?:\/\//.test(target)) return label ? `${label} (${target})` : target;
    return label ?? target;
  }));
}
/** `source` is the link that brings the messages, or `copy` for a Slack import. */
export async function ensureSlackAuthor(env: Db, scope: { tenantId: string; workspaceId: string }, roomId: string, source: string, teamId: string, externalUser: string, displayName: string | null, now: number, status: "active" | "removed" = "active") {
  const slackUserId = `slack:${teamId}:${externalUser}`;
  const actorId = `slack:${source}:${externalUser}`;
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at,removed_at)
     VALUES (?,?,?,?,?,?, 'human','member',?,'["room.read"]',NULL,?,?)
     ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET display_name=excluded.display_name`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, slackUserId, displayName ?? `Slack user ${externalUser}`, actorId, status, now, status === "removed" ? now : null).run();
  return { userId: slackUserId, actorId, displayName: displayName ?? `Slack user ${externalUser}`, kind: "human" as const };
}
async function ensureSlackAgentAuthor(env: Db, scope: { tenantId: string; workspaceId: string }, roomId: string, linkId: string, teamId: string, externalUser: string, now: number) {
  const slackUserId = `slack-bot:${teamId}:${externalUser}`;
  const actorId = `slack-bot:${linkId}:${externalUser}`;
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     VALUES (?,?,?,?,?,?,'agent','agent','active','["room.read"]',NULL,?)
     ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET display_name=excluded.display_name`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, slackUserId, "Shiba", actorId, now).run();
  return { userId: slackUserId, actorId, displayName: "Shiba", kind: "agent" as const };
}
export async function syncedSlackMessageId(tenantId: string, workspaceId: string, channelId: string, ts: string): Promise<string> {
  return `smsg_${await sha(`${tenantId}:${workspaceId}:slack:${channelId}:${ts}`)}`;
}
/**
 * One message copied by a Slack import. The room is part of the id, so two rooms can each have a copy.
 * The room sorts messages of the same millisecond by id, so the id starts with the exact Slack time.
 */
export async function copiedSlackMessageId(tenantId: string, workspaceId: string, roomId: string, channelId: string, ts: string): Promise<string> {
  return `smsg_${ts.replace(".", "-")}_${await sha(`${tenantId}:${workspaceId}:slack-copy:${roomId}:${channelId}:${ts}`)}`;
}
/** The Slack time of a message that an import copied from this channel, or undefined for any other message. */
async function copiedSlackTs(tenantId: string, workspaceId: string, roomId: string, channelId: string, messageId: string): Promise<string | undefined> {
  const ts = /^smsg_(\d+-\d+)_/.exec(messageId)?.[1]?.replace("-", ".");
  return ts && messageId === await copiedSlackMessageId(tenantId, workspaceId, roomId, channelId, ts) ? ts : undefined;
}
/** The first message of a Slack thread in this room. Channel sync knows most of them, and an import can have copied it. */
export async function slackThreadRoot(env: Db, scope: { tenantId: string; workspaceId: string }, roomId: string, channelId: string, threadTs: string): Promise<string | null> {
  const synced = await mappedThreadRoot(env, scope.tenantId, scope.workspaceId, channelId, threadTs);
  if (synced) return synced;
  const copied = await env.AGENT_AUDIT.prepare("SELECT message_id FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND message_id=?")
    .bind(scope.tenantId, scope.workspaceId, await copiedSlackMessageId(scope.tenantId, scope.workspaceId, roomId, channelId, threadTs)).first<{ message_id: string }>();
  return copied?.message_id ?? null;
}
export function slackMessageBody(text: string, files: unknown, identities: Parameters<typeof slackMrkdwnToCollaboration>[1]): string {
  return [slackMrkdwnToCollaboration(text, identities), slackFileNote(files)].filter(Boolean).join("\n");
}
export async function insertSyncedMessage(env: Db, input: {
  tenantId: string; workspaceId: string; roomId: string; channelId: string; externalTs: string; senderUserId: string; senderActorId: string; senderKind?: "human" | "agent"; body: string; createdAt: number; threadRootMessageId: string | null;
}): Promise<string> {
  // A copy that a Slack import put in this room becomes the synced message, with the text that Slack has now.
  const copiedId = await copiedSlackMessageId(input.tenantId, input.workspaceId, input.roomId, input.channelId, input.externalTs);
  const copied = await env.AGENT_AUDIT.prepare("SELECT body FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND message_id=?")
    .bind(input.tenantId, input.workspaceId, copiedId).first<{ body: string }>();
  if (copied) {
    if (copied.body !== input.body) await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body=? WHERE tenant_id=? AND workspace_id=? AND message_id=? AND deleted_at IS NULL")
      .bind(input.body, input.tenantId, input.workspaceId, copiedId).run();
    return copiedId;
  }
  const messageId = await syncedSlackMessageId(input.tenantId, input.workspaceId, input.channelId, input.externalTs);
  await env.AGENT_AUDIT.prepare(
    `INSERT OR IGNORE INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).bind(input.tenantId, input.workspaceId, input.roomId, messageId, input.senderUserId, input.senderActorId, input.senderKind ?? "human", input.body, input.createdAt).run();
  await attachMessageV2Metadata(env, { tenantId: input.tenantId, workspaceId: input.workspaceId, userId: input.senderUserId }, { roomId: input.roomId, messageId, threadRootMessageId: input.threadRootMessageId }).catch(() => {});
  return messageId;
}
export function slackTsMillis(ts: string): number {
  const value = Number(ts);
  return Number.isFinite(value) ? Math.floor(value * 1000) : Date.now();
}

export async function handleSlackSyncEvents(request: Request, env: Env, execution: SlackSyncExecutionContext | undefined, deps: SlackSyncDeps = {}): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/slack/sync/events") return null;
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const reader = request.body?.getReader(); const bytes = new Uint8Array(BODY_LIMIT); let used = 0;
  try {
    if (!reader) return json({ error: "request_body_required" }, 400);
    for (;;) { const part = await reader.read(); if (part.done) break; if (used + part.value.length > BODY_LIMIT) return json({ error: "request_too_large" }, 413); bytes.set(part.value, used); used += part.value.length; }
  } finally { await reader?.cancel().catch(() => {}); }
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, used));
  if (!env.SLACK_SIGNING_SECRET || !await verifySlackRequest(raw, request.headers, env.SLACK_SIGNING_SECRET, deps.now?.() ?? Date.now()))
    return json({ error: "slack_signature_invalid" }, 401);
  let body: { type?: string; challenge?: string };
  try { body = JSON.parse(raw); } catch { return json({ error: "request_invalid" }, 400); }
  if (body.type === "url_verification" && typeof body.challenge === "string" && body.challenge.length <= 4096) return json({ challenge: body.challenge });
  return ingestVerifiedSlackSyncEvent(env, raw, execution, deps);
}

/** Store and schedule one already signature-verified Slack Events API payload. */
export async function ingestVerifiedSlackSyncEvent(env: Env, raw: string, execution: SlackSyncExecutionContext | undefined, deps: SlackSyncDeps = {}): Promise<Response> {
  let body: { type?: string; team_id?: string; event_id?: string };
  try { body = JSON.parse(raw); } catch { return json({ error: "request_invalid" }, 400); }
  if (body.type !== "event_callback" || typeof body.team_id !== "string" || typeof body.event_id !== "string" || body.team_id.length > 128 || body.event_id.length > 128)
    return json({ error: "slack_event_invalid" }, 400);
  const now = deps.now?.() ?? Date.now();
  const found = await connectionForExternalWorkspace(env, "slack", body.team_id);
  const stored = await recordInboundEvent(env, {
    provider: "slack", externalWorkspaceId: body.team_id, eventId: body.event_id,
    connectionId: found?.connection.connectionId ?? null, tenantId: found?.tenantId ?? null, workspaceId: found?.connection.workspaceId ?? null,
    payloadJson: raw.slice(0, 64_000), now,
  });
  let queued = false;
  if (stored === "new" && found) {
    queued = (await (await import("./sync-queue.js")).enqueueSyncInboundEvent(env, {
      provider: "slack", tenantId: found.tenantId, workspaceId: found.connection.workspaceId,
      connectionId: found.connection.connectionId, externalWorkspaceId: body.team_id, eventId: body.event_id,
    }));
  }
  if (!queued) {
    const process = deps.process ?? processSlackInboundEvent;
    const work = process(env, "slack", body.team_id, body.event_id).catch((error) => log.warn("slack sync event processing failed", { eventId: body.event_id, error: error instanceof Error ? error.message : "unknown" }));
    if (execution) execution.waitUntil(work); else await work;
  }
  return json({ ok: true });
}

async function roomForAutoLink(env: Env, scope: { tenantId: string; workspaceId: string; userId: string }, channelId: string, now: number) {
  const roomId = `slack_${channelId.toLowerCase()}_${randomHex(4)}`;
  await ensureCollabV2Migrated(env);
  const room = await createChannel(env, scope, { roomId, title: `Slack ${channelId}`, createdAt: now });
  return room.roomId;
}
export async function processSlackInboundEvent(env: Env, provider: string, teamId: string, eventId: string): Promise<void> {
  if (provider !== "slack") return;
  const stored = await inboundEvent(env, provider, teamId, eventId);
  if (!stored || stored.status === "processed" || stored.status === "ignored" || stored.status === "dead") return;
  const claimAt = Date.now();
  if (!await claimInboundEvent(env, provider, teamId, eventId, claimAt)) return;
  const attempts = Number(stored.attempts ?? 0) + 1;
  try {
    const envelope = JSON.parse(String(stored.payload_json)) as { team_id?: string; event?: SlackMessageEvent; type?: string };
    const event = envelope.event;
    if (event && ["app_uninstalled", "tokens_revoked"].includes(String(event.type))) {
      if (event.type === "app_uninstalled") await revokeSyncForExternalWorkspace(env, teamId, Date.now(), "revoked", "Slack installation revoked.");
      else {
        const botUsers = Array.isArray(event.tokens?.bot) ? event.tokens.bot.filter((item): item is string => typeof item === "string") : [];
        const oauthUsers = Array.isArray(event.tokens?.oauth) ? event.tokens.oauth.filter((item): item is string => typeof item === "string") : [];
        if (botUsers.length > 0) await revokeSyncForExternalWorkspace(env, teamId, Date.now(), "revoked", "Slack installation revoked.");
        if (oauthUsers.length > 0) await revokeSyncMemberExternalUsers(env, teamId, oauthUsers, Date.now());
      }
      await markInboundEvent(env, provider, teamId, eventId, "processed");
      return;
    }
    const found = await connectionForExternalWorkspace(env, "slack", teamId);
    if (!found || found.connection.status !== "connected" || !event || !await syncConnectionInstallationActive(env, found.connection.connectionId)) {
      await markInboundEvent(env, provider, teamId, eventId, "ignored");
      return;
    }
    const scope = { tenantId: found.tenantId, workspaceId: found.connection.workspaceId };
    const now = Date.now();
    if (envelope.type === "event_callback" && event.type === "app_rate_limited") {
      const retryAfter = Number((event as { minute_rate_limited?: unknown }).minute_rate_limited ?? 60);
      const rows = await env.AGENT_AUDIT.prepare("SELECT link_id FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND connection_id=? AND active=1").bind(scope.tenantId, scope.workspaceId, found.connection.connectionId).all<{ link_id: string }>();
      for (const row of rows.results ?? []) await updateChannelLink(env, scope.tenantId, scope.workspaceId, row.link_id, { state: "catching-up", retryAfterAt: now + Math.max(1, retryAfter) * 1000, lastError: "Slack app rate limited.", now });
      await markInboundEvent(env, provider, teamId, eventId, "processed");
      return;
    }
    if (typeof event.channel !== "string") {
      await markInboundEvent(env, provider, teamId, eventId, "ignored");
      return;
    }
    const dmRows = event.channel_type === "im" || event.channel_type === "mpim" || event.channel.startsWith("D")
      ? await env.AGENT_AUDIT.prepare(
        `SELECT dm.* FROM sync_dm_links dm
         JOIN sync_member_accounts ma ON ma.tenant_id=dm.tenant_id AND ma.workspace_id=dm.workspace_id AND ma.member_account_id=dm.member_account_id
         WHERE dm.tenant_id=? AND dm.workspace_id=? AND dm.provider='slack' AND dm.connection_id=? AND dm.external_conversation_id=? AND dm.active=1 AND dm.state<>'paused' AND dm.state<>'unlinked'
           AND ma.provider='slack' AND ma.status='active' AND ma.dm_opt_in=1 AND ma.dm_revoked_at IS NULL`,
      ).bind(scope.tenantId, scope.workspaceId, found.connection.connectionId, event.channel).all<Record<string,unknown>>()
      : { results: [] };
    if ((dmRows.results ?? []).length > 0) {
      for (const dm of dmRows.results ?? []) {
        const dmLink = { linkId: String(dm.dm_link_id), roomId: String(dm.room_id), externalChannelId: event.channel, mapChannelId: `dm:${String(dm.member_account_id)}:${event.channel}` };
        if (event.type === "message") await processSlackMessageEvent(env, scope.tenantId, scope.workspaceId, teamId, found.connection.connectionId, dmLink, event);
        else if (event.type === "reaction_added" || event.type === "reaction_removed") await processSlackReactionEvent(env, scope, teamId, dmLink, event);
        await updateDmLink(env, String(dm.dm_link_id), { state: "syncing", lastEventAt: now, lastError: null, now });
      }
      await markInboundEvent(env, provider, teamId, eventId, "processed");
      return;
    }
    let link = await activeLinkForChannel(env, scope.tenantId, scope.workspaceId, found.connection.connectionId, event.channel);
    if (!link && found.connection.autoLink && event.type === "message" && event.channel_type === "channel") {
      try {
        const roomId = await roomForAutoLink(env, { ...scope, userId: found.connection.connectedByUserId }, event.channel, now);
        link = await createChannelLink(env, { ...scope, connectionId: found.connection.connectionId, channelId: event.channel, channelName: null, roomId, userId: found.connection.connectedByUserId, autoLinked: true, history: false, now });
      } catch { link = null; }
    }
    if (!link || link.state === "paused" || link.state === "unlinked") {
      await markInboundEvent(env, provider, teamId, eventId, "ignored");
      return;
    }
    if (event.type === "message") await processSlackMessageEvent(env, scope.tenantId, scope.workspaceId, teamId, found.connection.connectionId, link, event);
    else if (event.type === "reaction_added" || event.type === "reaction_removed") await processSlackReactionEvent(env, scope, teamId, link, event);
    else {
      await markInboundEvent(env, provider, teamId, eventId, "ignored");
      return;
    }
    await updateChannelLink(env, scope.tenantId, scope.workspaceId, link.linkId, { state: link.historyComplete ? "syncing" : link.state, lastEventAt: now, lastError: null, now });
    await markInboundEvent(env, provider, teamId, eventId, "processed");
  } catch (error) {
    await markInboundEvent(env, provider, teamId, eventId, attempts >= 8 ? "dead" : "failed", error instanceof Error ? error.message.slice(0, 400) : "unknown");
    throw error;
  }
}

/** Durable retry consumer used by the five-minute scheduler. */
export async function retrySlackSyncWork(env: Env, limit = 10): Promise<void> {
  const now = Date.now();
  for (const row of await retryableInboundEvents(env, now, limit)) {
    await processSlackInboundEvent(env, String(row.provider), String(row.external_workspace_id), String(row.event_id)).catch(() => {});
  }
  for (const row of await staleSendingOutbound(env, now, limit, "slack")) {
    await finishOutbound(env, String(row.outbound_id), { status: "unknown", error: "Slack delivery outcome uncertain after processor timeout.", now });
  }
  for (const row of await pendingOutbound(env, limit, "slack")) {
    await processSlackOutbound(env, String(row.outbound_id)).catch(() => {});
  }
  const dueBackfill = await env.AGENT_AUDIT.prepare(
    "SELECT tenant_id,workspace_id,link_id FROM sync_channel_links WHERE provider='slack' AND active=1 AND state IN ('history','catching-up') AND COALESCE(retry_after_at,0)<=? ORDER BY updated_at LIMIT 2",
  ).bind(now).all<{ tenant_id: string; workspace_id: string; link_id: string }>();
  for (const link of dueBackfill.results ?? []) {
    await (await import("./slack-sync-backfill.js")).runSlackBackfill(env, String(link.tenant_id), String(link.workspace_id), String(link.link_id)).catch(() => {});
  }
}

function outboundEchoId(event: SlackMessageEvent): string | null {
  const metadataId = event.metadata?.event_type === "shiba_sync_outbound" ? event.metadata.event_payload?.outbound_id : null;
  if (typeof metadataId === "string" && /^sout_[a-f0-9]{24}$/.test(metadataId)) return metadataId;
  return typeof event.client_msg_id === "string" && /^sout_[a-f0-9]{24}$/.test(event.client_msg_id) ? event.client_msg_id : null;
}
type SlackProcessLink = { linkId: string; roomId: string; externalChannelId: string; mapChannelId?: string };
const syncMapChannelId = (link: SlackProcessLink) => link.mapChannelId ?? link.externalChannelId;
async function processSlackMessageEvent(env: Env, tenantId: string, workspaceId: string, teamId: string, connectionId: string, link: SlackProcessLink, event: SlackMessageEvent) {
  const now = Date.now();
  const mapChannelId = syncMapChannelId(link);
  const installation = await env.AGENT_AUDIT.prepare(
    `SELECT i.bot_user_id, i.bot_id FROM sync_connections c JOIN slack_installations i ON i.id=c.installation_id
     WHERE c.connection_id=? AND i.team_id=? LIMIT 1`,
  ).bind(connectionId, teamId).first<{ bot_user_id: string; bot_id: string }>();
  const shibaBot = typeof event.bot_id === "string" && installation?.bot_id === event.bot_id;
  if ((event.bot_id || event.user === "USLACKBOT") && !shibaBot) return;
  if (event.subtype === "message_changed" && event.message?.ts && typeof event.message.text === "string") {
    const mapped = await findMappedMessage(env, tenantId, workspaceId, mapChannelId, event.message.ts);
    if (mapped && String(mapped.room_id) === link.roomId) {
      const identities = await syncIdentityMap(env, tenantId, workspaceId, connectionId);
      await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body=?, edited_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=? AND deleted_at IS NULL")
        .bind(slackMessageBody(event.message.text, event.message.files, identities), now, tenantId, workspaceId, String(mapped.message_id)).run();
    }
    return;
  }
  if (event.subtype === "message_deleted") {
    // deleted_ts is Slack's documented field; previous_message is not always sent.
    const deletedTs = event.deleted_ts ?? event.previous_message?.ts;
    if (!deletedTs) return;
    const mapped = await findMappedMessage(env, tenantId, workspaceId, mapChannelId, deletedTs);
    const deleteMessage = (messageId: string) => env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body='', edited_at=?, deleted_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=?")
      .bind(now, now, tenantId, workspaceId, messageId).run();
    if (!mapped) {
      const copiedId = await copiedSlackMessageId(tenantId, workspaceId, link.roomId, mapChannelId, deletedTs);
      const copied = (await deleteMessage(copiedId)).meta.changes > 0;
      await recordDeletedBeforeArrival(env, { tenantId, workspaceId, connectionId, linkId: link.linkId, channelId: mapChannelId, externalTs: deletedTs, roomId: link.roomId,
        messageId: copied ? copiedId : await syncedSlackMessageId(tenantId, workspaceId, mapChannelId, deletedTs), now });
    } else if (String(mapped.room_id) === link.roomId) {
      await deleteMessage(String(mapped.message_id));
      await markMappedMessageDeleted(env, tenantId, workspaceId, mapChannelId, deletedTs, now);
    }
    return;
  }
  if (!isSlackPersonSubtype(event.subtype) && !(event.subtype === "bot_message" && shibaBot)) return;
  // The room already has the files that Shiba itself sent to Slack.
  if (event.subtype === "file_share" && (shibaBot || await isShibaSlackUpload(env, { tenantId, workspaceId, channelId: link.externalChannelId, externalUserId: event.user ?? "", files: event.files }))) return;
  const externalUser = event.user ?? (shibaBot ? installation?.bot_user_id : undefined);
  if (typeof event.ts !== "string" || typeof externalUser !== "string" || typeof event.text !== "string") return;
  const existing = await findMappedMessage(env, tenantId, workspaceId, mapChannelId, event.ts);
  if (existing) return;
  // Exact outbound echoes carry a durable id in Slack message metadata/client_msg_id.
  // This closes the race where Slack delivers the echo before chat.postMessage returns its ts.
  const echoId = outboundEchoId(event);
  if (echoId) {
    const outbound = await env.AGENT_AUDIT.prepare(
      `SELECT o.*, a.external_user_id AS account_external_user_id FROM sync_outbound_messages o
       JOIN sync_member_accounts a ON a.tenant_id=o.tenant_id AND a.workspace_id=o.workspace_id AND a.member_account_id=o.member_account_id
       WHERE o.tenant_id=? AND o.workspace_id=? AND o.outbound_id=? AND o.external_channel_id=?`,
    ).bind(tenantId, workspaceId, echoId, link.externalChannelId).first<Record<string, unknown>>();
    if (outbound) {
      await finishOutbound(env, echoId, { status: "sent", externalTs: event.ts, now });
      await recordMappedMessage(env, { tenantId, workspaceId, connectionId, linkId: link.linkId, channelId: mapChannelId, externalTs: event.ts, threadTs: event.thread_ts ?? null, externalUserId: String(outbound.account_external_user_id), roomId: link.roomId, messageId: String(outbound.message_id), direction: "outbound", now });
      return;
    }
  }
  const outboundEcho = await env.AGENT_AUDIT.prepare(
    "SELECT * FROM sync_outbound_messages WHERE tenant_id=? AND workspace_id=? AND external_channel_id=? AND external_message_id=? AND status='sent'",
  ).bind(tenantId, workspaceId, link.externalChannelId, event.ts).first<Record<string, unknown>>();
  if (outboundEcho) {
    await recordMappedMessage(env, { tenantId, workspaceId, connectionId, linkId: link.linkId, channelId: mapChannelId, externalTs: event.ts, threadTs: event.thread_ts ?? null, externalUserId: event.user ?? null, roomId: link.roomId, messageId: String(outboundEcho.message_id), direction: "outbound", now });
    return;
  }
  const identities = await syncIdentityMap(env, tenantId, workspaceId, connectionId);
  const identity = identities.get(externalUser);
  const author = shibaBot
    ? await ensureSlackAgentAuthor(env, { tenantId, workspaceId }, link.roomId, link.linkId, teamId, externalUser, now)
    : await ensureSlackAuthor(env, { tenantId, workspaceId }, link.roomId, link.linkId, teamId, externalUser, identity?.displayName ?? null, now);
  const threadTs = event.thread_ts && event.thread_ts !== event.ts ? event.thread_ts : null;
  const threadRootMessageId = threadTs ? await slackThreadRoot(env, { tenantId, workspaceId }, link.roomId, mapChannelId, threadTs) : null;
  const body = slackMessageBody(event.text, event.files, identities);
  const createdAt = slackTsMillis(event.ts);
  const messageId = await insertSyncedMessage(env, { tenantId, workspaceId, roomId: link.roomId, channelId: mapChannelId, externalTs: event.ts, senderUserId: author.userId, senderActorId: author.actorId, senderKind: author.kind, body, createdAt, threadRootMessageId });
  await recordMappedMessage(env, { tenantId, workspaceId, connectionId, linkId: link.linkId, channelId: mapChannelId, externalTs: event.ts, threadTs, externalUserId: externalUser, roomId: link.roomId, messageId, direction: "inbound", now });
  if (!shibaBot) await upsertSyncIdentity(env, { tenantId, workspaceId, connectionId, externalUserId: externalUser, displayName: identity?.displayName ?? null, now });
}
async function processSlackReactionEvent(env: Env, scope: { tenantId: string; workspaceId: string }, teamId: string, link: SlackProcessLink, event: SlackMessageEvent) {
  if (!event.user || !event.reaction || event.item?.type !== "message" || !event.item.ts) return;
  const mapped = await findMappedMessage(env, scope.tenantId, scope.workspaceId, syncMapChannelId(link), event.item.ts);
  if (!mapped || String(mapped.room_id) !== link.roomId) return;
  const userId = `slack:${teamId}:${event.user}`;
  if (event.type === "reaction_added") {
    await env.AGENT_AUDIT.prepare(
      "INSERT OR IGNORE INTO collaboration_reactions (tenant_id,workspace_id,room_id,message_id,user_id,emoji,created_at) VALUES (?,?,?,?,?,?,?)",
    ).bind(scope.tenantId, scope.workspaceId, link.linkId ? String(mapped.room_id) : String(mapped.room_id), String(mapped.message_id), userId, event.reaction, Date.now()).run();
  } else {
    await env.AGENT_AUDIT.prepare("DELETE FROM collaboration_reactions WHERE tenant_id=? AND workspace_id=? AND message_id=? AND user_id=? AND emoji=?")
      .bind(scope.tenantId, scope.workspaceId, String(mapped.message_id), userId, event.reaction).run();
  }
}

/** Queue exactly one outward copy for a native human message in a linked room. */
export async function queueSlackOutboundForMessage(env: Env, input: {
  tenantId: string; workspaceId: string; roomId: string; messageId: string; senderUserId: string; senderKind: string; senderActorId: string; body: string; threadRootMessageId: string | null;
}): Promise<void> {
  if (input.senderKind !== "human" || input.senderActorId !== humanActorId(input.senderUserId) || input.senderActorId.startsWith("slack:") || input.body.length > 3900) return;
  let link = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND room_id=? AND active=1 AND state IN ('syncing','history','catching-up') AND provider='slack'")
    .bind(input.tenantId, input.workspaceId, input.roomId).first<Record<string, unknown>>();
  if (!link) {
    const dm = await dmLinkByRoom(env, input.tenantId, input.workspaceId, input.roomId);
    if (dm && String(dm.provider) === "slack" && String(dm.user_id) === input.senderUserId && String(dm.state) !== "paused" && String(dm.state) !== "unlinked") {
      link = { ...dm, link_id: dm.dm_link_id, external_channel_id: dm.external_conversation_id };
    }
  }
  if (!link || !await syncConnectionInstallationActive(env, String(link.connection_id))) return;
  const account = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND user_id=? AND status='active' AND connection_id=?")
    .bind(input.tenantId, input.workspaceId, input.senderUserId, String(link.connection_id)).first<Record<string, unknown>>();
  if (!account) return;
  const { createOutboundMessage } = await import("./sync-store.js");
  await createOutboundMessage(env, {
    tenantId: input.tenantId, workspaceId: input.workspaceId, connectionId: String(link.connection_id), linkId: String(link.link_id), roomId: input.roomId,
    messageId: input.messageId, memberAccountId: String(account.member_account_id), channelId: String(link.external_channel_id), threadRootMessageId: input.threadRootMessageId,
    body: input.body, now: Date.now(),
  });
  const row = await env.AGENT_AUDIT.prepare("SELECT outbound_id FROM sync_outbound_messages WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=?")
    .bind(input.tenantId, input.workspaceId, input.roomId, input.messageId).first<{ outbound_id: string }>();
  if (row) await processSlackOutbound(env, row.outbound_id);
}

async function memberToken(env: Env, row: Record<string, unknown>): Promise<string> {
  const text = await openSlackSecret(env, {
    workspaceId: String(row.workspace_id), subject: String(row.member_account_id), purpose: `member:${row.connection_id}:${row.external_user_id}`,
  }, { keyId: String(row.token_key_id), cipher: String(row.token_cipher) });
  const parsed = JSON.parse(text) as { accessToken?: unknown };
  if (typeof parsed.accessToken !== "string" || !parsed.accessToken) throw new Error("Slack member credential unavailable.");
  return parsed.accessToken;
}
export async function processSlackOutbound(env: Env, outboundId: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const outbound = await outboundById(env, outboundId);
  if (!outbound || outbound.provider !== "slack" || outbound.status !== "pending") return;
  const now = Date.now();
  if (!await claimOutbound(env, outboundId, now)) return;
  try {
    const account = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND member_account_id=? AND status='active'")
      .bind(outbound.tenant_id, outbound.workspace_id, outbound.member_account_id).first<Record<string, unknown>>();
    if (!account?.token_cipher || !account.token_key_id || !await syncConnectionInstallationActive(env, String(outbound.connection_id))) {
      await finishOutbound(env, outboundId, { status: "blocked", error: "Slack installation or account disconnected.", now });
      return;
    }
    const channelTarget = await env.AGENT_AUDIT.prepare(
      "SELECT 1 AS active FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND link_id=? AND room_id=? AND external_channel_id=? AND active=1 AND state<>'paused' AND state<>'unlinked'",
    ).bind(outbound.tenant_id, outbound.workspace_id, outbound.link_id, outbound.room_id, outbound.external_channel_id).first();
    const dmTarget = channelTarget ? null : await env.AGENT_AUDIT.prepare(
      "SELECT 1 AS active FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND provider='slack' AND dm_link_id=? AND member_account_id=? AND room_id=? AND external_conversation_id=? AND active=1 AND state<>'paused' AND state<>'unlinked'",
    ).bind(outbound.tenant_id, outbound.workspace_id, outbound.link_id, outbound.member_account_id, outbound.room_id, outbound.external_channel_id).first();
    if (!channelTarget && !dmTarget) {
      await finishOutbound(env, outboundId, { status: "blocked", error: "Slack channel or DM link is no longer active.", now });
      return;
    }
    let threadTs: string | undefined;
    if (outbound.thread_root_message_id) {
      const root = await env.AGENT_AUDIT.prepare("SELECT external_message_id FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=?")
        .bind(outbound.tenant_id, outbound.workspace_id, outbound.room_id, outbound.thread_root_message_id).first<{ external_message_id: string }>();
      // A new link maps the copied messages page by page, and a reply can come before that.
      threadTs = root?.external_message_id
        ?? await copiedSlackTs(String(outbound.tenant_id), String(outbound.workspace_id), String(outbound.room_id), String(outbound.external_channel_id), String(outbound.thread_root_message_id));
    }
    const token = await memberToken(env, account);
    // The durable outbound id rides in Slack metadata/client_msg_id; the returned
    // platform ts is still persisted before normal echo processing.
    const receipt = await postSlackMessageWithReceipt(token, {
      channel: String(outbound.external_channel_id), ...(threadTs ? { threadTs } : {}), text: String(outbound.body), persona: false,
      clientMsgId: outboundId,
      native: { metadata: { event_type: "shiba_sync_outbound", event_payload: { outbound_id: outboundId } } },
    }, fetchImpl);
    await finishOutbound(env, outboundId, { status: "sent", externalTs: receipt.ts, now });
    await recordMappedMessage(env, { tenantId: String(outbound.tenant_id), workspaceId: String(outbound.workspace_id), connectionId: String(outbound.connection_id), linkId: String(outbound.link_id), channelId: dmTarget ? `dm:${String(outbound.member_account_id)}:${String(outbound.external_channel_id)}` : String(outbound.external_channel_id), externalTs: receipt.ts, threadTs: threadTs ?? null, externalUserId: String(account.external_user_id), roomId: String(outbound.room_id), messageId: String(outbound.message_id), direction: "outbound", now });
  } catch (error) {
    const known = !(error instanceof SlackPostRejectedError) || error.outcomeKnown;
    await finishOutbound(env, outboundId, { status: known ? "failed" : "unknown", error: error instanceof Error ? error.message.slice(0, 300) : "Slack delivery failed.", now: Date.now() });
  }
}
