import { verifySlackRequest, postSlackMessageWithReceipt, SlackPostRejectedError } from "./slack.js";
import { activeSlackInstallationForTeam, readSlackInstallationCredential, slackOAuthConfiguration, type SlackInstallationEnv } from "./slack-installations-store.js";
import { openSlackSecret } from "./slack-installations-crypto.js";
import {
  activeLinkForChannel, connectionForExternalWorkspace, createChannelLink, findMappedMessage, inboundEvent, markInboundEvent,
  markMappedMessageDeleted, recordInboundEvent, recordMappedMessage, syncIdentityMap, updateChannelLink, upsertSyncIdentity,
  claimOutbound, finishOutbound, outboundById,
} from "./sync-store.js";
import { createChannel, ensureCollabV2Migrated } from "./collaboration-v2-store.js";
import { attachMessageV2Metadata } from "./collaboration-mentions.js";
import { humanActorId } from "./collaboration-store.js";
import type { Env } from "./env.js";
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
  event_ts?: string; message?: { user?: string; text?: string; ts?: string; thread_ts?: string; edited?: unknown };
  previous_message?: { ts?: string }; item?: { type?: string; channel?: string; ts?: string }; reaction?: string;
}
async function sha(value: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
function decodeEntities(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}
/** Translate Slack mrkdwn into the plain collaboration mention/link spelling. */
export function slackMrkdwnToCollaboration(text: string, identities: Map<string, { shibaUserId: string | null; displayName: string | null }>): string {
  return decodeEntities(text).replace(/<([^<>\s|]+)(?:\|([^<>]+))?>/g, (_whole, target: string, label?: string) => {
    if (target.startsWith("@U") || target.startsWith("@W")) {
      const id = target.slice(1), identity = identities.get(id);
      return identity?.shibaUserId ? `@user:${identity.shibaUserId}` : `@${identity?.displayName ?? `Slack user ${id}`}`;
    }
    if (target.startsWith("#C")) return `#${label ?? target.slice(1)}`;
    if (target === "!channel") return "@channel";
    if (target === "!here") return "@here";
    if (/^https?:\/\//.test(target)) return label ? `${label} (${target})` : target;
    return label ?? target;
  });
}
async function ensureSlackAuthor(env: Db, scope: { tenantId: string; workspaceId: string }, roomId: string, linkId: string, teamId: string, externalUser: string, displayName: string | null, now: number) {
  const slackUserId = `slack:${teamId}:${externalUser}`;
  const actorId = `slack:${linkId}:${externalUser}`;
  await env.AGENT_AUDIT.prepare(
    `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
     VALUES (?,?,?,?,?,?, 'human','member','active','["room.read"]',NULL,?)
     ON CONFLICT(tenant_id,workspace_id,room_id,actor_id) DO UPDATE SET display_name=excluded.display_name`,
  ).bind(scope.tenantId, scope.workspaceId, roomId, slackUserId, displayName ?? `Slack user ${externalUser}`, actorId, now).run();
  return { userId: slackUserId, actorId, displayName: displayName ?? `Slack user ${externalUser}` };
}
async function insertSyncedMessage(env: Db, input: {
  tenantId: string; workspaceId: string; roomId: string; senderUserId: string; senderActorId: string; body: string; createdAt: number; threadRootMessageId: string | null;
}): Promise<string> {
  const messageId = `smsg_${await sha(`${input.workspaceId}:${input.roomId}:${input.senderActorId}:${input.createdAt}:${input.body}`)}`;
  const existing = await env.AGENT_AUDIT.prepare("SELECT message_id FROM collaboration_messages WHERE tenant_id=? AND workspace_id=? AND message_id=?").bind(input.tenantId, input.workspaceId, messageId).first();
  if (!existing) {
    await env.AGENT_AUDIT.prepare(
      `INSERT INTO collaboration_messages (tenant_id,workspace_id,room_id,message_id,sender_user_id,sender_actor_id,sender_kind,body,created_at)
       VALUES (?,?,?,?,?,?, 'human',?,?)`,
    ).bind(input.tenantId, input.workspaceId, input.roomId, messageId, input.senderUserId, input.senderActorId, input.body, input.createdAt).run();
  }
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
  let body: { type?: string; challenge?: string; team_id?: string; event_id?: string; event?: { type?: string } };
  try { body = JSON.parse(raw); } catch { return json({ error: "request_invalid" }, 400); }
  if (body.type === "url_verification" && typeof body.challenge === "string" && body.challenge.length <= 4096) return json({ challenge: body.challenge });
  if (body.type !== "event_callback" || typeof body.team_id !== "string" || typeof body.event_id !== "string" || body.team_id.length > 128 || body.event_id.length > 128)
    return json({ error: "slack_event_invalid" }, 400);
  const now = deps.now?.() ?? Date.now();
  const found = await connectionForExternalWorkspace(env, "slack", body.team_id);
  await recordInboundEvent(env, {
    provider: "slack", externalWorkspaceId: body.team_id, eventId: body.event_id,
    connectionId: found?.connection.connectionId ?? null, tenantId: found?.tenantId ?? null, workspaceId: found?.connection.workspaceId ?? null,
    payloadJson: raw.slice(0, 64_000), now,
  });
  const process = deps.process ?? processSlackInboundEvent;
  const work = process(env, "slack", body.team_id, body.event_id).catch((error) => log.warn("slack sync event processing failed", { eventId: body.event_id, error: error instanceof Error ? error.message : "unknown" }));
  if (execution) execution.waitUntil(work); else await work;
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
  if (!stored || stored.status === "processed" || stored.status === "ignored") return;
  await markInboundEvent(env, provider, teamId, eventId, "processing");
  try {
    const envelope = JSON.parse(String(stored.payload_json)) as { team_id?: string; event?: SlackMessageEvent; type?: string };
    const event = envelope.event;
    const found = await connectionForExternalWorkspace(env, "slack", teamId);
    if (!found || found.connection.status !== "connected" || !event) {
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
    let link = await activeLinkForChannel(env, scope.tenantId, scope.workspaceId, found.connection.connectionId, event.channel);
    if (!link && found.connection.autoLink && event.type === "message") {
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
    else if (event.type === "reaction_added" || event.type === "reaction_removed") await processSlackReactionEvent(env, scope, link, event);
    else {
      await markInboundEvent(env, provider, teamId, eventId, "ignored");
      return;
    }
    await updateChannelLink(env, scope.tenantId, scope.workspaceId, link.linkId, { state: link.historyComplete ? "syncing" : link.state, lastEventAt: now, lastError: null, now });
    await markInboundEvent(env, provider, teamId, eventId, "processed");
  } catch (error) {
    await markInboundEvent(env, provider, teamId, eventId, "failed", error instanceof Error ? error.message.slice(0, 400) : "unknown");
    throw error;
  }
}

async function processSlackMessageEvent(env: Env, tenantId: string, workspaceId: string, teamId: string, connectionId: string, link: { linkId: string; roomId: string; externalChannelId: string }, event: SlackMessageEvent) {
  const now = Date.now();
  if (event.bot_id || event.user === "USLACKBOT") return;
  if (event.subtype === "message_changed" && event.message?.ts && typeof event.message.text === "string") {
    const mapped = await findMappedMessage(env, tenantId, workspaceId, link.externalChannelId, event.message.ts);
    if (mapped) {
      const identities = await syncIdentityMap(env, tenantId, workspaceId, connectionId);
      await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body=?, edited_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=?")
        .bind(slackMrkdwnToCollaboration(event.message.text, identities), now, tenantId, workspaceId, String(mapped.message_id)).run();
    }
    return;
  }
  if (event.subtype === "message_deleted" && event.previous_message?.ts) {
    const mapped = await findMappedMessage(env, tenantId, workspaceId, link.externalChannelId, event.previous_message.ts);
    if (mapped) {
      await env.AGENT_AUDIT.prepare("UPDATE collaboration_messages SET body='', edited_at=? WHERE tenant_id=? AND workspace_id=? AND message_id=?").bind(now, tenantId, workspaceId, String(mapped.message_id)).run();
      await markMappedMessageDeleted(env, tenantId, workspaceId, link.externalChannelId, event.previous_message.ts, now);
    }
    return;
  }
  if (event.subtype && event.subtype !== "thread_broadcast") return;
  if (typeof event.ts !== "string" || typeof event.user !== "string" || typeof event.text !== "string") return;
  const existing = await findMappedMessage(env, tenantId, workspaceId, link.externalChannelId, event.ts);
  if (existing) return;
  // A member-authored outbound echo is suppressed by external message id only.
  const outboundEcho = await env.AGENT_AUDIT.prepare(
    "SELECT 1 FROM sync_outbound_messages WHERE tenant_id=? AND workspace_id=? AND external_channel_id=? AND external_message_id=? AND status='sent'",
  ).bind(tenantId, workspaceId, link.externalChannelId, event.ts).first();
  if (outboundEcho) {
    await recordMappedMessage(env, { tenantId, workspaceId, connectionId, linkId: link.linkId, channelId: link.externalChannelId, externalTs: event.ts, threadTs: event.thread_ts ?? null, externalUserId: event.user, roomId: link.roomId, messageId: "", direction: "outbound", now });
    return;
  }
  const identities = await syncIdentityMap(env, tenantId, workspaceId, connectionId);
  const identity = identities.get(event.user);
  const author = await ensureSlackAuthor(env, { tenantId, workspaceId }, link.roomId, link.linkId, teamId, event.user, identity?.displayName ?? null, now);
  const threadTs = event.thread_ts && event.thread_ts !== event.ts ? event.thread_ts : null;
  let threadRootMessageId: string | null = null;
  if (threadTs) {
    const root = await findMappedMessage(env, tenantId, workspaceId, link.externalChannelId, threadTs);
    threadRootMessageId = root ? String(root.message_id) : null;
  }
  const body = slackMrkdwnToCollaboration(event.text, identities);
  const createdAt = slackTsMillis(event.ts);
  const messageId = await insertSyncedMessage(env, { tenantId, workspaceId, roomId: link.roomId, senderUserId: author.userId, senderActorId: author.actorId, body, createdAt, threadRootMessageId });
  await recordMappedMessage(env, { tenantId, workspaceId, connectionId, linkId: link.linkId, channelId: link.externalChannelId, externalTs: event.ts, threadTs, externalUserId: event.user, roomId: link.roomId, messageId, direction: "inbound", now });
  await upsertSyncIdentity(env, { tenantId, workspaceId, connectionId, externalUserId: event.user, displayName: identity?.displayName ?? null, now });
}
async function processSlackReactionEvent(env: Env, scope: { tenantId: string; workspaceId: string }, link: { linkId: string; externalChannelId: string }, event: SlackMessageEvent) {
  if (!event.user || !event.reaction || event.item?.type !== "message" || !event.item.ts) return;
  const mapped = await findMappedMessage(env, scope.tenantId, scope.workspaceId, link.externalChannelId, event.item.ts);
  if (!mapped) return;
  const userId = `slack:${event.user}`;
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
  const link = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND room_id=? AND active=1 AND state IN ('syncing','history','catching-up')")
    .bind(input.tenantId, input.workspaceId, input.roomId).first<Record<string, unknown>>();
  if (!link) return;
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
  if (!outbound || outbound.status !== "pending") return;
  const now = Date.now();
  if (!await claimOutbound(env, outboundId, now)) return;
  try {
    const account = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND member_account_id=? AND status='active'")
      .bind(outbound.tenant_id, outbound.workspace_id, outbound.member_account_id).first<Record<string, unknown>>();
    if (!account?.token_cipher || !account.token_key_id) {
      await finishOutbound(env, outboundId, { status: "blocked", error: "Slack account disconnected.", now });
      return;
    }
    let threadTs: string | undefined;
    if (outbound.thread_root_message_id) {
      const root = await env.AGENT_AUDIT.prepare("SELECT external_message_id FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND room_id=? AND message_id=?")
        .bind(outbound.tenant_id, outbound.workspace_id, outbound.room_id, outbound.thread_root_message_id).first<{ external_message_id: string }>();
      threadTs = root?.external_message_id;
    }
    const token = await memberToken(env, account);
    // Slack does not expose a durable client-side id on the receipt. The only exact
    // echo key is the platform ts, so persist it before another event can be processed.
    const receipt = await postSlackMessageWithReceipt(token, { channel: String(outbound.external_channel_id), ...(threadTs ? { threadTs } : {}), text: String(outbound.body), persona: false }, fetchImpl);
    await finishOutbound(env, outboundId, { status: "sent", externalTs: receipt.ts, now });
    await recordMappedMessage(env, { tenantId: String(outbound.tenant_id), workspaceId: String(outbound.workspace_id), connectionId: String(outbound.connection_id), linkId: String(outbound.link_id), channelId: String(outbound.external_channel_id), externalTs: receipt.ts, threadTs: threadTs ?? null, externalUserId: String(account.external_user_id), roomId: String(outbound.room_id), messageId: String(outbound.message_id), direction: "outbound", now });
  } catch (error) {
    const known = !(error instanceof SlackPostRejectedError) || error.outcomeKnown;
    await finishOutbound(env, outboundId, { status: known ? "failed" : "unknown", error: error instanceof Error ? error.message.slice(0, 300) : "Slack delivery failed.", now: Date.now() });
  }
}
