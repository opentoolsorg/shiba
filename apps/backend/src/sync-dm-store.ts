import { COLLABORATION_CAPABILITIES } from "@shiba/shared";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";
import { humanActorId } from "./collaboration-store.js";
import { upsertDmLink } from "./sync-store.js";

type Db = Pick<Env, "AGENT_AUDIT">;

/** Create or reuse the private per-member mirror room for one external DM/chat.
 * This intentionally bypasses workspace auto-link and openDm(): external participants
 * are projections, not Shiba workspace members, and membership is limited to the
 * consenting native member plus external read-only authors.
 */
export async function ensureExternalDmMirror(env: Db, input: {
  tenantId: string; workspaceId: string; provider: "slack" | "teams"; connectionId: string; memberAccountId: string;
  userId: string; externalConversationId: string; externalConversationName?: string | null; now: number;
}): Promise<{ dmLinkId: string; roomId: string }> {
  const existing = await env.AGENT_AUDIT.prepare(
    `SELECT dm_link_id,room_id FROM sync_dm_links WHERE tenant_id=? AND workspace_id=? AND provider=? AND member_account_id=? AND external_conversation_id=? AND active=1`,
  ).bind(input.tenantId, input.workspaceId, input.provider, input.memberAccountId, input.externalConversationId)
    .first<{ dm_link_id: string; room_id: string }>();
  if (existing) return { dmLinkId: existing.dm_link_id, roomId: existing.room_id };
  const roomId = `xdm_${randomHex(10)}`;
  const title = input.externalConversationName?.trim()
    ? `${input.provider === "slack" ? "Slack" : "Teams"} DM: ${input.externalConversationName.trim().slice(0, 80)}`
    : `${input.provider === "slack" ? "Slack" : "Teams"} direct message`;
  const dmKey = `external-dm:${input.provider}:${input.memberAccountId}:${input.externalConversationId}`.slice(0, 240);
  await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `INSERT INTO collaboration_rooms (room_id,tenant_id,workspace_id,title,visibility,created_by_user_id,created_at,kind,is_private,dm_key)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).bind(roomId, input.tenantId, input.workspaceId, title, "private", input.userId, input.now, "dm", 1, dmKey),
    env.AGENT_AUDIT.prepare(
      `INSERT INTO collaboration_memberships (tenant_id,workspace_id,room_id,user_id,display_name,actor_id,actor_kind,role,status,capabilities_json,profile_version,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(input.tenantId, input.workspaceId, roomId, input.userId, input.userId, humanActorId(input.userId), "human", "owner", "active", JSON.stringify(COLLABORATION_CAPABILITIES), null, input.now),
  ]);
  const dmLinkId = await upsertDmLink(env, { ...input, roomId });
  return { dmLinkId, roomId };
}

