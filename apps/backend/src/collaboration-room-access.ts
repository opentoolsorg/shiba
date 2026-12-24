import { authorizeCollaborationAction, isTeamWorkspaceId } from "@shiba/shared";
import {
  COLLAB_TENANT_ID,
  COLLAB_WORKSPACE_ID,
  type CollaborationScope,
  ensureCollaborationSchema,
  getCollaborationMembership,
  getCollaborationRoom,
  isCollaborationSlackRoomAudienceAuthorized,
} from "./collaboration-store.js";
import type { Env } from "./env.js";
import { bestGrantAccess, listActiveGroupIdsForUser } from "./governance/governance-store.js";
import { canAccess, collaborationAccessForLevel } from "./governance/resource-access.js";
import { recheckWorkspaceSubscribers } from "./platform/workspace-events-do.js";
import { isTeamWorkspaceMember } from "./team-workspaces-store.js";
import { log } from "./obs/log.js";

export interface CollaborationRoomIdentity {
  tenantId: string;
  workspaceId: string;
  roomId: string;
}

export function collaborationRoomName(identity: CollaborationRoomIdentity): string {
  return JSON.stringify([
    "shiba:collaboration:v1",
    identity.tenantId,
    identity.workspaceId,
    identity.roomId,
  ]);
}

export function isCollaborationRoomIdentity(identity: CollaborationRoomIdentity): boolean {
  return (
    identity.tenantId === COLLAB_TENANT_ID &&
    (identity.workspaceId === COLLAB_WORKSPACE_ID || isTeamWorkspaceId(identity.workspaceId)) &&
    /^(?:room_[a-f0-9]{24}|(?:dm|chn)_[a-f0-9]{20})$/.test(identity.roomId)
  );
}

/** Both the upgrade and each live delivery use current grants, never a viewer nonce. */
export async function canReadCollaborationRoom(
  env: Env,
  identity: CollaborationRoomIdentity,
  userId: string,
): Promise<boolean> {
  if (
    !isCollaborationRoomIdentity(identity) ||
    !userId ||
    userId.length > 320 ||
    userId !== userId.trim().toLowerCase()
  )
    return false;
  if (
    identity.workspaceId !== COLLAB_WORKSPACE_ID &&
    !(await isTeamWorkspaceMember(env, identity.workspaceId, userId))
  )
    return false;
  const scope: CollaborationScope = {
    tenantId: identity.tenantId,
    workspaceId: identity.workspaceId,
    userId,
  };
  const room = await getCollaborationRoom(env, scope, identity.roomId);
  if (!room) return false;
  const actor = { kind: "human" as const, actorId: `human:${userId}`, ...scope };
  const membership = await getCollaborationMembership(env, scope, identity.roomId, actor.actorId);
  const roomAllowed = authorizeCollaborationAction(
    { ...scope, actor },
    room,
    membership ?? undefined,
    "room.read",
  ).allowed;
  let governanceRead = false;
  if (!roomAllowed && identity.workspaceId !== COLLAB_WORKSPACE_ID && env.AGENT_AUDIT) {
    const access = await canAccess(env, {
      actor: { workspaceId: identity.workspaceId, userId },
      resourceKind: "room",
      resourceId: identity.roomId,
      access: "view",
    });
    governanceRead = access.allowed;
  }
  return (
    (roomAllowed || governanceRead) &&
    (await isCollaborationSlackRoomAudienceAuthorized(env, scope, identity.roomId)) &&
    (identity.workspaceId === COLLAB_WORKSPACE_ID ||
      (await isTeamWorkspaceMember(env, identity.workspaceId, userId)) ||
      governanceRead)
  );
}

/** False for an invalid room, or when a room grant gives this user less than post access. */
export async function canPostCollaborationRoom(
  env: Env,
  identity: CollaborationRoomIdentity,
  userId: string,
): Promise<boolean> {
  if (!isCollaborationRoomIdentity(identity)) return false;
  if (identity.workspaceId === COLLAB_WORKSPACE_ID) return true;
  const groups = await listActiveGroupIdsForUser(env, identity.workspaceId, userId);
  const grant = await bestGrantAccess(env, identity.workspaceId, "room", identity.roomId, [
    { kind: "user", id: userId },
    ...groups.map((id) => ({ kind: "group" as const, id })),
  ]);
  if (!grant) return true;
  return collaborationAccessForLevel(grant).post;
}

/** Internal settlement hint. The room rechecks each viewer; no output travels here. */
export async function notifyCollaborationHandoffChange(env: Env, handoffId: string): Promise<void> {
  if (!env.ConversationRoom || !env.AGENT_AUDIT || !/^[A-Za-z0-9_-]{1,100}$/.test(handoffId))
    return;
  try {
    await ensureCollaborationSchema(env);
    const rows = await env.AGENT_AUDIT.prepare(
      "SELECT tenant_id AS tenantId,workspace_id AS workspaceId,room_id AS roomId FROM collaboration_handoffs WHERE tenant_id=? AND handoff_id=? LIMIT 2",
    )
      .bind(COLLAB_TENANT_ID, handoffId)
      .all<CollaborationRoomIdentity>();
    // Handoff ids normally are unique. Ambiguous legacy rows cannot select a room.
    if (rows.results.length !== 1) return;
    const identity = rows.results[0]!;
    if (isCollaborationRoomIdentity(identity))
      await env.ConversationRoom.getByName(
        collaborationRoomName(identity),
      ).notifyCollaborationChange(identity);
  } catch {
    // The committed handoff/run remains authoritative. Browser reconnect and
    // polling recover a missed notification without replaying the execution.
    log.warn("Collaboration handoff notification unavailable.");
  }
}

/**
 * Ends the live connections of a person who just left a workspace. Each room
 * and the workspace stream recheck their own viewers; nothing here grants access.
 */
export async function endWorkspaceMemberConnections(
  env: Env,
  workspaceId: string,
  userId: string,
): Promise<void> {
  try {
    const rooms = await env.AGENT_AUDIT.prepare(
      `SELECT DISTINCT room.room_id AS roomId FROM collaboration_memberships room
       JOIN team_workspace_memberships person ON person.tenant_id=room.tenant_id AND person.workspace_id=room.workspace_id
         AND person.user_id=room.user_id AND person.status='removed' AND person.removed_at=room.removed_at
       WHERE room.tenant_id=? AND room.workspace_id=? AND room.user_id=? AND room.status='removed'`,
    )
      .bind(COLLAB_TENANT_ID, workspaceId, userId.trim().toLowerCase())
      .all<{ roomId: string }>();
    await Promise.allSettled([
      recheckWorkspaceSubscribers(env, workspaceId),
      ...rooms.results.map(async ({ roomId }) => {
        const identity = { tenantId: COLLAB_TENANT_ID, workspaceId, roomId };
        await env.ConversationRoom?.getByName(
          collaborationRoomName(identity),
        ).notifyCollaborationChange(identity);
      }),
    ]);
  } catch {
    // The removal is committed. Every delivery and the room alarm still recheck access.
    log.warn("Live connections of a removed member could not be ended early.");
  }
}
