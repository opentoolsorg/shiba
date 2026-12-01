import type { Env } from "./env.js";
import { dmLinkByRoom, queueOutboundOperation } from "./sync-store.js";

const hexSha256 = async (value: string) => Array.from(
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
  (byte) => byte.toString(16).padStart(2, "0"),
).join("");

type OperationKind = "edit" | "delete" | "reaction_add" | "reaction_remove" | "attachment";

function operationPayload(provider: "slack" | "teams", input: { kind: OperationKind; body?: string; emoji?: string }, attachment?: Record<string, unknown> | null): Record<string, unknown> {
  if (input.kind === "edit") return provider === "slack" ? { text: input.body ?? "" } : { body: input.body ?? "" };
  if (input.kind === "delete") return {};
  if (input.kind === "reaction_add" || input.kind === "reaction_remove") return provider === "slack" ? { emoji: input.emoji ?? "" } : { reactionType: input.emoji ?? "" };
  const fileName = String(attachment?.file_name ?? "attachment").slice(0, 160);
  const mime = String(attachment?.mime ?? "application/octet-stream");
  const sizeBytes = Number(attachment?.size_bytes ?? 0);
  const sha256 = attachment?.sha256 ? String(attachment.sha256) : undefined;
  const r2Key = String(attachment?.r2_key ?? "");
  if (provider === "slack") return { attachmentId: attachment?.attachment_id ? String(attachment.attachment_id) : undefined, fileName, mime, sizeBytes, sha256, r2Key };
  return { fileName, mime, sizeBytes, sha256, source: { type: "r2", r2Key } };
}

/** Queue a durable provider operation for a web-authored collaboration mutation.
 * The message-send path remains in provider modules; this hook only mirrors mutations
 * after the local write has already committed, and INSERT OR IGNORE makes retries no-ops.
 */
export async function queueSyncOutboundOperationsForMutation(env: Env, input: {
  tenantId: string; workspaceId: string; roomId: string; messageId: string; senderUserId: string; kind: OperationKind;
  body?: string; emoji?: string; now: number;
}): Promise<void> {
  if (!env.AGENT_AUDIT) return;
  for (const provider of ["slack", "teams"] as const) {
    const links = await env.AGENT_AUDIT.prepare(
      `SELECT * FROM sync_channel_links WHERE tenant_id=? AND workspace_id=? AND room_id=? AND active=1 AND state IN ('syncing','history','catching-up')`,
    ).bind(input.tenantId, input.workspaceId, input.roomId).all<Record<string, unknown>>();
    const targets: Array<Record<string, unknown>> = [...(links.results ?? [])];
    const dm = await dmLinkByRoom(env, input.tenantId, input.workspaceId, input.roomId);
    if (dm && String(dm.provider) === provider && String(dm.user_id) === input.senderUserId && String(dm.state) !== "paused") {
      targets.push({ ...dm, link_id: null, dm_link_id: dm.dm_link_id, external_channel_id: dm.external_conversation_id });
    }
    for (const target of targets) {
      if (String(target.provider ?? provider) !== provider) continue;
      const account = await env.AGENT_AUDIT.prepare(
        `SELECT * FROM sync_member_accounts WHERE tenant_id=? AND workspace_id=? AND provider=? AND user_id=? AND status='active' AND token_cipher IS NOT NULL`,
      ).bind(input.tenantId, input.workspaceId, provider, input.senderUserId).first<Record<string, unknown>>();
      if (!account) continue;
      const mapped = await env.AGENT_AUDIT.prepare(
        `SELECT external_message_id FROM sync_message_map WHERE tenant_id=? AND workspace_id=? AND provider=? AND room_id=? AND message_id=? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
      ).bind(input.tenantId, input.workspaceId, provider, input.roomId, input.messageId).first<{ external_message_id?: unknown }>();
      const attachment = input.kind === "attachment" && input.body
        ? await env.AGENT_AUDIT.prepare("SELECT * FROM sync_attachments WHERE tenant_id=? AND workspace_id=? AND attachment_id=? AND room_id=? AND message_id=?")
          .bind(input.tenantId, input.workspaceId, input.body, input.roomId, input.messageId).first<Record<string, unknown>>()
        : null;
      if (input.kind !== "attachment" && !mapped?.external_message_id) continue;
      const payload = operationPayload(provider, input, attachment);
      const keyMaterial = [provider, input.roomId, input.messageId, input.kind, input.emoji ?? "", input.body ?? "", target.dm_link_id ?? target.link_id ?? ""].join("\n");
      await queueOutboundOperation(env, {
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        provider,
        connectionId: String(target.connection_id),
        linkId: target.link_id ? String(target.link_id) : null,
        dmLinkId: target.dm_link_id ? String(target.dm_link_id) : null,
        roomId: input.roomId,
        messageId: input.messageId,
        memberAccountId: String(account.member_account_id),
        externalChannelId: String(target.external_channel_id),
        externalMessageId: mapped?.external_message_id ? String(mapped.external_message_id) : null,
        kind: input.kind,
        operationKey: `${input.kind}:${await hexSha256(keyMaterial)}`,
        payload,
        now: input.now,
      });
    }
  }
}
