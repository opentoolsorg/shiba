import type { Env } from "./env.js";
import { openSlackSecret, sealSlackSecret } from "./slack-installations-crypto.js";
import { claimOutboundOperation, finishOutboundOperation, pendingOutboundOperations } from "./sync-store.js";
import { teamsSettings } from "./channels/teams/connection.js";

type Fetch = typeof fetch;
const esc = (value: string) => value.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);

async function slackMemberToken(env: Env, row: Record<string, unknown>): Promise<string> {
  const opened = await openSlackSecret(env, { workspaceId: String(row.workspace_id), subject: String(row.member_account_id), purpose: `member:${row.connection_id}:${row.external_user_id}` }, { keyId: String(row.token_key_id), cipher: String(row.token_cipher) });
  const parsed = JSON.parse(opened) as { accessToken?: unknown };
  if (typeof parsed.accessToken !== "string" || !parsed.accessToken) throw new Error("Slack member credential unavailable.");
  return parsed.accessToken;
}
async function slackApi(token: string, method: string, payload: Record<string, string>, fetchImpl: Fetch): Promise<Record<string, unknown>> {
  const response = await fetchImpl(`https://slack.com/api/${method}`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(payload).toString(),
  });
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || !body || body.ok !== true) {
    const code = typeof body?.error === "string" ? body.error : `http_${response.status}`;
    if (["already_reacted", "no_reaction", "message_not_found"].includes(code)) return { ok: true, idempotent: code };
    const error = new Error(`Slack ${method} failed: ${code}`) as Error & { uncertain?: boolean; retryAfter?: number };
    error.uncertain = response.status >= 500 || response.status === 0;
    if (response.status === 429) error.retryAfter = Number(response.headers.get("retry-after") ?? 60) * 1000;
    throw error;
  }
  return body;
}

interface TeamsCredential { accessToken?: string; refreshToken?: string | null; expiresAt?: number | null }
async function openTeamsCredential(env: Env, row: Record<string, unknown>): Promise<TeamsCredential> {
  const opened = await openSlackSecret(env, { workspaceId: String(row.workspace_id), subject: String(row.member_account_id), purpose: `teams-member:${row.connection_id}:${row.external_user_id}` }, { keyId: String(row.token_key_id), cipher: String(row.token_cipher) });
  return JSON.parse(opened) as TeamsCredential;
}
export async function teamsAccessToken(env: Env, row: Record<string, unknown>, fetchImpl: Fetch): Promise<string> {
  const credential = await openTeamsCredential(env, row);
  if (credential.accessToken && (!credential.expiresAt || credential.expiresAt > Date.now() + 60_000)) return credential.accessToken;
  if (!credential.refreshToken) throw new Error("Teams member credential requires reauthorization.");
  const cfg = teamsSettings(env);
  if (!cfg) throw new Error("Teams app is not configured.");
  const response = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.appId, client_secret: cfg.appPassword, grant_type: "refresh_token", refresh_token: credential.refreshToken, scope: "offline_access openid profile ChannelMessage.Send Chat.ReadWrite" }).toString(),
  });
  const body = await response.json().catch(() => null) as { access_token?: string; refresh_token?: string; expires_in?: number } | null;
  if (!response.ok || !body?.access_token) throw new Error("Teams member token refresh failed; reauthorization required.");
  const next = { accessToken: body.access_token, refreshToken: body.refresh_token ?? credential.refreshToken, expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000 };
  const sealed = await sealSlackSecret(env, { workspaceId: String(row.workspace_id), subject: String(row.member_account_id), purpose: `teams-member:${row.connection_id}:${row.external_user_id}` }, JSON.stringify(next));
  await env.AGENT_AUDIT.prepare("UPDATE sync_member_accounts SET token_key_id=?,token_cipher=?,updated_at=? WHERE member_account_id=?")
    .bind(sealed.keyId, sealed.cipher, Date.now(), row.member_account_id).run();
  return body.access_token;
}
async function graph(token: string, url: string, init: RequestInit, fetchImpl: Fetch): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) } });
  if (!response.ok) {
    const error = new Error(`Microsoft Graph failed (${response.status}).`) as Error & { uncertain?: boolean; retryAfter?: number };
    error.uncertain = response.status >= 500;
    if (response.status === 429) error.retryAfter = Number(response.headers.get("retry-after") ?? 60) * 1000;
    throw error;
  }
  return response;
}

async function targetMessageId(env: Env, op: Record<string, unknown>): Promise<string | null> {
  if (typeof op.external_message_id === "string" && op.external_message_id) return op.external_message_id;
  const row = await env.AGENT_AUDIT.prepare("SELECT external_message_id FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND provider=? AND room_id=? AND message_id=? AND deleted_at IS NULL")
    .bind(op.tenant_id, op.workspace_id, op.provider, op.room_id, op.message_id).first<{ external_message_id?: unknown }>();
  return row?.external_message_id ? String(row.external_message_id) : null;
}
async function accountForOperation(env: Env, op: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  return await env.AGENT_AUDIT.prepare("SELECT * FROM sync_member_accounts WHERE member_account_id=? AND status='active' AND token_cipher IS NOT NULL")
    .bind(op.member_account_id).first<Record<string, unknown>>() ?? null;
}

export async function processSyncOutboundOperation(env: Env, operationId: string, fetchImpl: Fetch = fetch): Promise<void> {
  if (!env.AGENT_AUDIT) return;
  const op = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_outbound_operations WHERE operation_id=?").bind(operationId).first<Record<string, unknown>>();
  if (!op || op.status !== "pending") return;
  const now = Date.now();
  if (!await claimOutboundOperation(env, operationId, now)) return;
  try {
    const account = await accountForOperation(env, op);
    if (!account) {
      await finishOutboundOperation(env, operationId, { status: "blocked", error: "External member account disconnected.", now });
      return;
    }
    if (op.dm_link_id) {
      const dm = await env.AGENT_AUDIT.prepare("SELECT state FROM sync_dm_links WHERE dm_link_id=? AND active=1").bind(op.dm_link_id).first<{ state?: unknown }>();
      if (!dm || dm.state === "paused") {
        await finishOutboundOperation(env, operationId, { status: "blocked", error: "DM sync consent revoked or mirror paused.", now });
        return;
      }
    }
    const externalMessageId = await targetMessageId(env, op);
    if (!externalMessageId) {
      await finishOutboundOperation(env, operationId, { status: "failed", error: "The provider message has not been mapped yet.", now });
      return;
    }
    const payload = JSON.parse(String(op.payload_json ?? "{}")) as { body?: string | null; emoji?: string | null };
    if (op.provider === "slack") {
      const token = await slackMemberToken(env, account);
      if (op.kind === "edit") {
        if (typeof payload.body !== "string" || !payload.body.trim()) throw new Error("Slack edit body is empty.");
        await slackApi(token, "chat.update", { channel: String(op.external_channel_id), ts: externalMessageId, text: payload.body }, fetchImpl);
      } else if (op.kind === "delete") {
        await slackApi(token, "chat.delete", { channel: String(op.external_channel_id), ts: externalMessageId }, fetchImpl);
      } else if (op.kind === "reaction_add" || op.kind === "reaction_remove") {
        if (!payload.emoji) throw new Error("Slack reaction is empty.");
        await slackApi(token, op.kind === "reaction_add" ? "reactions.add" : "reactions.remove", { channel: String(op.external_channel_id), timestamp: externalMessageId, name: payload.emoji }, fetchImpl);
      } else if (op.kind === "attachment") {
        const attachmentId = typeof payload.body === "string" ? payload.body : "";
        const attachment = await env.AGENT_AUDIT.prepare("SELECT * FROM sync_attachments WHERE tenant_id=? AND workspace_id=? AND attachment_id=? AND status='mirrored'")
          .bind(op.tenant_id, op.workspace_id, attachmentId).first<Record<string, unknown>>();
        if (!attachment?.r2_key) throw new Error("Synced attachment bytes are unavailable.");
        const bucket = env.ATTACHMENTS ?? env.FILES ?? env.ARTIFACTS;
        const object = bucket ? await bucket.get(String(attachment.r2_key)) : null;
        if (!object) throw new Error("Synced attachment object is unavailable.");
        const bytes = new Uint8Array(await object.arrayBuffer());
        const filename = String(attachment.file_name ?? "attachment").replace(/[\/"]/g, "_").slice(0, 180) || "attachment";
        const upload = await slackApi(token, "files.getUploadURLExternal", { filename, length: String(bytes.byteLength) }, fetchImpl);
        const uploadUrl = typeof upload.upload_url === "string" ? upload.upload_url : null;
        const fileId = typeof upload.file_id === "string" ? upload.file_id : null;
        if (!uploadUrl || !fileId || !uploadUrl.startsWith("https://files.slack.com/")) throw new Error("Slack upload URL was not trusted.");
        const put = await fetchImpl(uploadUrl, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/octet-stream" }, body: bytes });
        if (!put.ok) throw new Error(`Slack file byte upload failed (${put.status}).`);
        await slackApi(token, "files.completeUploadExternal", {
          files: JSON.stringify([{ id: fileId, title: filename }]), channel_id: String(op.external_channel_id),
        }, fetchImpl);
        await env.AGENT_AUDIT.prepare("UPDATE sync_attachments SET provider='slack',connection_id=COALESCE(NULLIF(connection_id,''),?),dm_link_id=?,external_file_id=?,external_message_id=?,updated_at=? WHERE attachment_id=?")
          .bind(op.connection_id, op.dm_link_id ?? null, fileId, externalMessageId, Date.now(), attachmentId).run();
      } else {
        await finishOutboundOperation(env, operationId, { status: "unsupported", error: "Unsupported Slack outbound operation.", now });
        return;
      }
    } else {
      if (!(JSON.parse(String(account.scopes_json ?? "[]")) as string[]).includes("Chat.ReadWrite")) {
        await finishOutboundOperation(env, operationId, { status: "unsupported", error: "Teams member must reauthorize with Chat.ReadWrite before edit, delete, or reaction sync.", now });
        return;
      }
      const token = await teamsAccessToken(env, account, fetchImpl);
      const isChat = Boolean(op.dm_link_id);
      let base: string;
      if (isChat) base = `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(String(op.external_channel_id))}/messages/${encodeURIComponent(externalMessageId)}`;
      else {
        const link = await env.AGENT_AUDIT.prepare("SELECT external_team_id FROM sync_channel_links WHERE link_id=?").bind(op.link_id).first<{ external_team_id?: unknown }>();
        if (!link?.external_team_id) throw new Error("Teams channel link is unavailable.");
        base = `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(String(link.external_team_id))}/channels/${encodeURIComponent(String(op.external_channel_id))}/messages/${encodeURIComponent(externalMessageId)}`;
      }
      if (op.kind === "edit") {
        if (typeof payload.body !== "string" || !payload.body.trim()) throw new Error("Teams edit body is empty.");
        await graph(token, base, { method: "PATCH", body: JSON.stringify({ body: { contentType: "html", content: `<p>${esc(payload.body).replaceAll("\n", "<br>")}</p>` } }) }, fetchImpl);
      } else if (op.kind === "delete") {
        const softDelete = isChat
          ? `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(String(account.external_user_id))}/chats/${encodeURIComponent(String(op.external_channel_id))}/messages/${encodeURIComponent(externalMessageId)}/softDelete`
          : `${base}/softDelete`;
        await graph(token, softDelete, { method: "POST", body: "{}" }, fetchImpl);
      } else if (op.kind === "reaction_add" || op.kind === "reaction_remove") {
        if (!payload.emoji) throw new Error("Teams reaction is empty.");
        await graph(token, `${base}/${op.kind === "reaction_add" ? "setReaction" : "unsetReaction"}`, { method: "POST", body: JSON.stringify({ reactionType: payload.emoji }) }, fetchImpl);
      } else {
        await finishOutboundOperation(env, operationId, { status: "unsupported", error: "Teams attachment upload requires a separate OneDrive/SharePoint drive-item flow and is not connected to a collaboration upload yet.", now });
        return;
      }
    }
    await finishOutboundOperation(env, operationId, { status: "sent", externalMessageId, now });
  } catch (error) {
    const uncertain = (error as { uncertain?: boolean }).uncertain === true;
    const retryAfter = (error as { retryAfter?: number }).retryAfter;
    await finishOutboundOperation(env, operationId, {
      status: uncertain ? "unknown" : "failed",
      error: `${error instanceof Error ? error.message.slice(0, 220) : "Outbound operation failed."}${retryAfter ? ` Retry after ${Math.ceil(retryAfter / 1000)} seconds.` : ""}`,
      now,
    });
  }
}

export async function processPendingSyncOutboundOperations(env: Env, limit = 20, fetchImpl: Fetch = fetch): Promise<void> {
  for (const row of await pendingOutboundOperations(env, limit)) {
    await processSyncOutboundOperation(env, String(row.operation_id), fetchImpl).catch(() => undefined);
  }
}
