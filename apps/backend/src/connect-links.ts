/**
 * Connect from chat.
 *
 * When a chat run (Slack, Teams, Discord, Telegram) stops because the employee
 * has no usable app account, Shiba replies in that thread with a Connect link.
 * The link opens the dashboard's normal connect flow for one app, for the one
 * person whose apps the employee acts with, in one workspace.
 *
 * The link is a capability, so it is kept narrow: a 256-bit secret of which
 * only the SHA-256 digest is stored, bound to one person, valid for a day and
 * redeemable once. Redeeming it starts nothing; it only tells the dashboard
 * which app to connect. Finishing re-enters the paused call through the normal
 * employee dispatch, so grants are checked again. On Ask, a write waits for
 * a fresh exact-payload approval.
 */
import { CONNECT_LINK_FRAGMENT, CONNECT_LINK_TOKEN, connectAppLabel, parseChatThreadName, type ConnectLinkResumeState } from "@shiba/shared";
import { dashboardOrigin } from "./app-host-routing.js";
import { postToChatThread } from "./chat-lane.js";
import { flag } from "./config/flags.js";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";
import { createChannelAdapter } from "./ports/channel/registry.js";
import { resumeRunConnectionPause } from "./run-connection-resume.js";
import { deliverSlackThreadReply } from "./slack-reply-review.js";
import { parseSlackThreadName } from "./slack-thread.js";
import { answerUiBlock, UiBlockError } from "./ui-block-store.js";

export const CONNECT_LINK_TTL_MS = 24 * 60 * 60 * 1000;
/** After redeeming, the person has this long to finish signing in and report back. */
export const CONNECT_LINK_COMPLETE_WINDOW_MS = 60 * 60 * 1000;

export function connectFromChatEnabled(env: unknown): boolean {
  return flag(env, "SHIBA_CONNECT_FROM_CHAT") === "1";
}

/** Chat threads that can carry a Connect link. Dashboard runs use their own connect card. */
export function isConnectLinkThread(threadName: string): boolean {
  if (parseSlackThreadName(threadName)) return true;
  const ids = parseChatThreadName(threadName);
  return ids !== null && ids.platform !== "web";
}

export interface ConnectLinkRecord {
  id: string;
  orgId: string;
  userId: string;
  providerKey: string;
  threadName: string;
  employeeId?: string;
  blockId?: string;
  createdAt: number;
  expiresAt: number;
  redeemedAt?: number;
  completedAt?: number;
}

interface Row {
  id: string; token_hash: string; org_id: string; user_id: string; provider_key: string; thread_name: string;
  employee_id: string | null; block_id: string | null; created_at: number; expires_at: number;
  redeemed_at: number | null; completed_at: number | null;
}

function record(row: Row): ConnectLinkRecord {
  return {
    id: row.id, orgId: row.org_id, userId: row.user_id, providerKey: row.provider_key, threadName: row.thread_name,
    ...(row.employee_id ? { employeeId: row.employee_id } : {}),
    ...(row.block_id ? { blockId: row.block_id } : {}),
    createdAt: Number(row.created_at), expiresAt: Number(row.expires_at),
    ...(row.redeemed_at !== null ? { redeemedAt: Number(row.redeemed_at) } : {}),
    ...(row.completed_at !== null ? { completedAt: Number(row.completed_at) } : {}),
  };
}

function database(env: Pick<Env, "AGENT_AUDIT">): D1Database {
  if (!env.AGENT_AUDIT) throw new Error("connect_link_storage_unavailable");
  return env.AGENT_AUDIT;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function secret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sameUser(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Mint one link. The token is returned once, inside the URL, and never stored. */
export async function mintConnectLink(env: Pick<Env, "AGENT_AUDIT" | "WORKER_HOSTNAME">, input: {
  orgId: string; userId: string; providerKey: string; threadName: string; employeeId?: string; blockId?: string;
}, now = Date.now()): Promise<{ id: string; url: string; expiresAt: number }> {
  const id = `ccl_${randomHex(12)}`;
  const token = `${id}.${secret()}`;
  const expiresAt = now + CONNECT_LINK_TTL_MS;
  await database(env).prepare(
    `INSERT INTO chat_connect_links
      (id, token_hash, org_id, user_id, provider_key, thread_name, employee_id, block_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, await sha256Hex(token), input.orgId, input.userId, input.providerKey, input.threadName,
    input.employeeId ?? null, input.blockId ?? null, now, expiresAt).run();
  const url = new URL("/integrations", dashboardOrigin(env));
  url.hash = `${CONNECT_LINK_FRAGMENT}=${token}`;
  return { id, url: url.href, expiresAt };
}

export async function getConnectLink(env: Pick<Env, "AGENT_AUDIT">, id: string): Promise<ConnectLinkRecord | null> {
  const row = await database(env).prepare("SELECT * FROM chat_connect_links WHERE id = ?").bind(id).first<Row>();
  return row ? record(row) : null;
}

export type RedeemResult =
  | { ok: true; link: ConnectLinkRecord }
  | { ok: false; reason: "invalid" | "wrong_user" | "expired" | "used" };

/**
 * Spend a link for the signed-in person. A wrong person, an expired link or a
 * malformed token never consumes it; a second redeem is refused.
 */
export async function redeemConnectLink(env: Pick<Env, "AGENT_AUDIT">, token: string, userId: string, now = Date.now()): Promise<RedeemResult> {
  if (!CONNECT_LINK_TOKEN.test(token)) return { ok: false, reason: "invalid" };
  const id = token.slice(0, token.indexOf("."));
  const row = await database(env).prepare("SELECT * FROM chat_connect_links WHERE id = ?").bind(id).first<Row>();
  if (!row || row.token_hash !== await sha256Hex(token)) return { ok: false, reason: "invalid" };
  if (!sameUser(row.user_id, userId)) return { ok: false, reason: "wrong_user" };
  if (row.redeemed_at !== null) return { ok: false, reason: "used" };
  if (now >= Number(row.expires_at)) return { ok: false, reason: "expired" };
  const spent = await database(env).prepare(
    "UPDATE chat_connect_links SET redeemed_at = ? WHERE id = ? AND redeemed_at IS NULL AND expires_at > ?",
  ).bind(now, id, now).run();
  if (Number(spent.meta?.changes ?? 0) !== 1) return { ok: false, reason: "used" };
  return { ok: true, link: record({ ...row, redeemed_at: now }) };
}

export type CompleteCheck =
  | { ok: true; link: ConnectLinkRecord }
  | { ok: false; reason: "not_found" | "not_redeemed" | "completed" | "expired" };

/** A redeemed link of this person that has not been reported back yet. */
export async function checkCompletableConnectLink(env: Pick<Env, "AGENT_AUDIT">, id: string, userId: string, now = Date.now()): Promise<CompleteCheck> {
  const link = await getConnectLink(env, id);
  // Another person's link reads as missing, so ids cannot be probed.
  if (!link || !sameUser(link.userId, userId)) return { ok: false, reason: "not_found" };
  if (link.redeemedAt === undefined) return { ok: false, reason: "not_redeemed" };
  if (link.completedAt !== undefined) return { ok: false, reason: "completed" };
  if (now >= link.redeemedAt + CONNECT_LINK_COMPLETE_WINDOW_MS) return { ok: false, reason: "expired" };
  return { ok: true, link };
}

/** Claim the one completion. False when another request already reported back. */
export async function markConnectLinkCompleted(env: Pick<Env, "AGENT_AUDIT">, id: string, now = Date.now()): Promise<boolean> {
  const result = await database(env).prepare(
    "UPDATE chat_connect_links SET completed_at = ? WHERE id = ? AND redeemed_at IS NOT NULL AND completed_at IS NULL",
  ).bind(now, id).run();
  return Number(result.meta?.changes ?? 0) === 1;
}

function slackEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Post into the originating thread. Slack goes through the reviewed-reply path,
 * so a channel shared outside the workspace gets a reviewed reply. Returns
 * false when the channel is not configured on this deployment.
 */
async function postToThread(env: Env, threadName: string, sourceId: string, text: string, link?: { label: string; url: string }): Promise<boolean> {
  const slack = parseSlackThreadName(threadName);
  if (slack) {
    if (!env.SLACK_BOT_TOKEN?.trim()) return false;
    const native = link
      ? { blocks: [{ type: "section", text: { type: "mrkdwn", text: `${slackEscape(text)}\n<${link.url}|${slackEscape(link.label)}>` } }] }
      : undefined;
    await deliverSlackThreadReply(env, slack, sourceId, { text: link ? `${text}\n${link.url}` : text, ...(native ? { native } : {}) });
    return true;
  }
  const ids = parseChatThreadName(threadName);
  if (!ids || ids.platform === "web") return false;
  const body = link ? `${text}\n${link.label}: ${link.url}` : text;
  if (ids.platform === "teams" || !link) {
    const posted = postToChatThread(env, threadName, body);
    if (!posted) return false;
    await posted;
    return true;
  }
  const adapter = createChannelAdapter(env, ids.platform);
  if (!adapter) return false;
  // Link buttons open the URL directly; they post no interaction back to Shiba.
  const native = ids.platform === "telegram"
    ? { reply_markup: { inline_keyboard: [[{ text: link.label, url: link.url }]] } }
    : { components: [{ type: 1, components: [{ type: 2, style: 5, label: link.label.slice(0, 80), url: link.url }] }] };
  await adapter.post({ placeId: ids.conversationId, ...(ids.topicId ? { threadId: ids.topicId } : {}), text: body.slice(0, 2000), native });
  return true;
}

/** Mint a link for a paused chat call and post it in the thread. */
export async function offerConnectLinkInChat(env: Env, input: {
  orgId: string; userId: string; providerKey: string; threadName: string; employeeId: string; employeeLabel: string; blockId: string;
}): Promise<boolean> {
  const minted = await mintConnectLink(env, input);
  const app = connectAppLabel(input.providerKey);
  const text = `${input.employeeLabel} needs a ${app} account to continue. `
    + `The link works once, only for the person whose apps ${input.employeeLabel} uses, and expires in 24 hours. `
    + "After you connect, the paused request goes on. It waits for approval on Ask, or when the action is held by the employee’s approval rules on Auto.";
  return postToThread(env, input.threadName, `connect-link:${minted.id}`, text, { label: `Connect ${app}`, url: minted.url });
}

const RESUME_TEXT: Record<ConnectLinkResumeState, string> = {
  none: "Ask again here to continue.",
  awaiting_approval: "The paused request is queued again and is waiting for approval before it runs.",
  completed: "The paused request continued.",
  unknown: "The paused request may have gone through. Check the app before you ask for it again.",
  needs_grant: "The employee is not allowed to use this account yet. Update its app access under What it may do, then ask again here.",
  not_pending: "The paused request was already handled.",
  failed: "The paused request could not continue. Ask again here to start over.",
};

/**
 * Queue the paused call again through normal dispatch and tell the thread.
 * Resuming re-checks grants. On Ask (or when its approval rules hold the action on Auto), a write waits for approval. Otherwise on Auto, it runs.
 */
export async function finishConnectLink(env: Env, link: ConnectLinkRecord): Promise<{ resume: ConnectLinkResumeState; notified: boolean }> {
  let resume: ConnectLinkResumeState = "none";
  if (link.blockId) {
    const outcome = await resumeRunConnectionPause(env, { ownerId: link.userId, runId: link.threadName, blockId: link.blockId }).catch(() => null);
    resume = !outcome ? "failed"
      : outcome.status === "pending_connection" ? "needs_grant"
        : outcome.status;
    if (outcome && outcome.status !== "pending_connection" && outcome.status !== "not_pending") {
      await answerUiBlock(env, link.userId, link.threadName, link.blockId, { blockId: link.blockId, confirmed: true }, "connect_link").catch((error) => {
        // Already answered elsewhere is the same settled pause, not a failure.
        if (!(error instanceof UiBlockError && error.status === 409)) throw error;
      });
    }
  }
  const text = `${connectAppLabel(link.providerKey)} is connected. ${RESUME_TEXT[resume]}`;
  const notified = await postToThread(env, link.threadName, `connect-link-done:${link.id}`, text).catch(() => false);
  return { resume, notified };
}
