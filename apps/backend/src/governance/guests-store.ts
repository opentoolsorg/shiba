/**
 * Guests: people without an account who can read one file or note of a team workspace, through a link.
 * The item of a guest is a row in `workspace_resource_grants`. Only this file writes and reads those rows.
 */
import type { GuestInvitation, GuestItemKind } from "@shiba/shared";
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { getFile } from "../files/files-store.js";
import { randomHex } from "../mailbox-store.js";
import { getNote } from "../notes/notes-store.js";
import { normalizeTeamWorkspaceEmail } from "../team-workspaces-store.js";
import {
  GovernanceError,
  getWorkspaceSharingPolicy,
  hashOpaqueToken,
  newGrantId,
  newGuestId,
  requireManager,
} from "./governance-store.js";

const GUEST_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Each invite can send an email to any address, so a workspace cannot send them without a limit. */
const INVITES_PER_WINDOW = 100;
const INVITE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type GuestItem =
  | { kind: "file"; name: string; id: string; size: number }
  | { kind: "note"; name: string; r2Key: string };

/** Null for a personal item, an archived one and one of another workspace. */
async function guestItem(env: Env, workspaceId: string, kind: GuestItemKind, id: string): Promise<GuestItem | null> {
  const record = kind === "file" ? await getFile(env, id) : await getNote(env, id);
  if (record?.workspaceId !== workspaceId || record.scope !== "workspace" || record.archivedAt) return null;
  return "r2Key" in record
    ? { kind: "note", name: record.title, r2Key: record.r2Key }
    : { kind: "file", name: record.name, id: record.id, size: record.size };
}

export async function inviteWorkspaceGuest(
  env: Env,
  workspaceId: string,
  actorId: string,
  input: { email: unknown; resourceKind: unknown; resourceId: unknown },
  now = Date.now(),
): Promise<{ guestId: string; token: string; email: string; itemName: string }> {
  await requireManager(env, workspaceId, actorId);
  const policy = await getWorkspaceSharingPolicy(env, workspaceId, actorId);
  if (!policy.guestInvitesAllowed)
    throw new GovernanceError("Guest invites are disabled for this workspace.", 403);
  const email = normalizeTeamWorkspaceEmail(input.email);
  if ((input.resourceKind !== "file" && input.resourceKind !== "note") || typeof input.resourceId !== "string")
    throw new GovernanceError("A guest can open a file or a note.");
  const item = await guestItem(env, workspaceId, input.resourceKind, input.resourceId);
  if (!item) throw new GovernanceError("This file or note is not shared in the workspace.", 404);
  const guestId = newGuestId();
  const token = randomHex(32);
  const [guest] = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      `INSERT INTO workspace_guests(tenant_id,workspace_id,guest_id,email,invited_by,token_hash,expires_at,created_at)
       SELECT ?1,?2,?3,?4,?5,?6,?7,?8
       WHERE (SELECT COUNT(*) FROM workspace_guests WHERE tenant_id=?1 AND workspace_id=?2 AND created_at>?9)<?10`,
    ).bind(COLLAB_TENANT_ID, workspaceId, guestId, email, actorId, await hashOpaqueToken(token), now + GUEST_LINK_TTL_MS, now, now - INVITE_WINDOW_MS, INVITES_PER_WINDOW),
    env.AGENT_AUDIT.prepare(
      `INSERT INTO workspace_resource_grants(tenant_id,workspace_id,grant_id,resource_kind,resource_id,principal_kind,principal_id,access,created_at,created_by)
       SELECT tenant_id,workspace_id,?4,?5,?6,'guest',guest_id,'view',created_at,invited_by
       FROM workspace_guests WHERE tenant_id=?1 AND workspace_id=?2 AND guest_id=?3`,
    ).bind(COLLAB_TENANT_ID, workspaceId, guestId, newGrantId(), item.kind, input.resourceId),
  ]);
  if (Number(guest?.meta.changes ?? 0) !== 1)
    throw new GovernanceError(`A workspace can invite ${INVITES_PER_WINDOW} guests in 7 days. Try again later.`, 429);
  return { guestId, token, email, itemName: item.name };
}

const GRANTED = `workspace_resource_grants granted ON granted.tenant_id=guest.tenant_id AND granted.workspace_id=guest.workspace_id
  AND granted.principal_kind='guest' AND granted.principal_id=guest.guest_id AND granted.revoked_at IS NULL AND granted.resource_kind IN ('file','note')`;
const INVITER = `team_workspace_memberships inviter ON inviter.tenant_id=guest.tenant_id AND inviter.workspace_id=guest.workspace_id
  AND inviter.user_id=guest.invited_by AND inviter.status='active' AND inviter.role IN ('owner','admin')`;
/** An older version let the caller choose a longer life, and its links must not open. */
const NOT_ENDED = `guest.revoked_at IS NULL AND guest.expires_at>? AND guest.expires_at<=guest.created_at+${GUEST_LINK_TTL_MS}`;

/** Also shows a guest whose link does not open now, because the link can open again after the role or the item comes back. */
export async function listWorkspaceGuests(
  env: Env,
  workspaceId: string,
  actorId: string,
  now = Date.now(),
): Promise<GuestInvitation[]> {
  await requireManager(env, workspaceId, actorId);
  const rows = await env.AGENT_AUDIT.prepare(
    `SELECT guest.guest_id AS guestId, guest.email, guest.expires_at AS expiresAt, guest.accepted_at AS openedAt,
       COALESCE(file.name, note.title) AS itemName, CASE WHEN inviter.user_id IS NULL THEN guest.invited_by END AS formerInviter
     FROM workspace_guests guest JOIN ${GRANTED} LEFT JOIN ${INVITER}
     LEFT JOIN files file ON granted.resource_kind='file' AND file.id=granted.resource_id AND file.workspace_id=guest.workspace_id AND file.scope='workspace' AND file.archived_at IS NULL
     LEFT JOIN notes note ON granted.resource_kind='note' AND note.id=granted.resource_id AND note.workspace_id=guest.workspace_id AND note.scope='workspace' AND note.archived_at IS NULL
     WHERE guest.tenant_id=? AND guest.workspace_id=? AND ${NOT_ENDED} ORDER BY guest.created_at DESC LIMIT 200`,
  )
    .bind(COLLAB_TENANT_ID, workspaceId, now)
    .all<GuestInvitation>();
  return rows.results;
}

export async function removeWorkspaceGuest(
  env: Env,
  workspaceId: string,
  actorId: string,
  guestId: string,
  now = Date.now(),
): Promise<void> {
  await requireManager(env, workspaceId, actorId);
  const [guest] = await env.AGENT_AUDIT.batch([
    env.AGENT_AUDIT.prepare(
      "UPDATE workspace_guests SET revoked_at=? WHERE tenant_id=? AND workspace_id=? AND guest_id=? AND revoked_at IS NULL",
    ).bind(now, COLLAB_TENANT_ID, workspaceId, guestId),
    env.AGENT_AUDIT.prepare(
      "UPDATE workspace_resource_grants SET revoked_at=? WHERE tenant_id=? AND workspace_id=? AND principal_kind='guest' AND principal_id=? AND revoked_at IS NULL",
    ).bind(now, COLLAB_TENANT_ID, workspaceId, guestId),
  ]);
  if (Number(guest?.meta.changes ?? 0) !== 1) throw new GovernanceError("Guest not found.", 404);
}

export interface OpenGuestLink {
  item: GuestItem;
  invitedBy: string;
  workspaceName: string;
  expiresAt: number;
}

/** The token is the only credential, so each call checks the guest, the grant, the inviter, the policy and the item again. */
export async function openGuestLink(
  env: Env,
  token: string,
  now = Date.now(),
): Promise<OpenGuestLink | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const guest = await env.AGENT_AUDIT.prepare(
    `SELECT guest.workspace_id AS workspaceId, guest.invited_by AS invitedBy, guest.expires_at AS expiresAt,
       workspace.name AS workspaceName, granted.resource_kind AS itemKind, granted.resource_id AS itemId
     FROM workspace_guests guest JOIN ${GRANTED} JOIN ${INVITER}
     JOIN team_workspaces workspace ON workspace.tenant_id=guest.tenant_id AND workspace.workspace_id=guest.workspace_id
     LEFT JOIN workspace_sharing_policy policy ON policy.tenant_id=guest.tenant_id AND policy.workspace_id=guest.workspace_id
     WHERE guest.tenant_id=? AND guest.token_hash=? AND ${NOT_ENDED} AND COALESCE(policy.guest_invites_allowed,1)=1 LIMIT 1`,
  )
    .bind(COLLAB_TENANT_ID, await hashOpaqueToken(token), now)
    .first<{ workspaceId: string; invitedBy: string; expiresAt: number; workspaceName: string; itemKind: GuestItemKind; itemId: string }>();
  const item = guest && await guestItem(env, guest.workspaceId, guest.itemKind, guest.itemId);
  return item && { item, invitedBy: guest.invitedBy, workspaceName: guest.workspaceName, expiresAt: guest.expiresAt };
}

/** Keeps the time of the first opening, for the list of the owner. */
export async function recordGuestOpening(env: Env, token: string, now = Date.now()): Promise<void> {
  await env.AGENT_AUDIT.prepare("UPDATE workspace_guests SET accepted_at=? WHERE tenant_id=? AND token_hash=? AND accepted_at IS NULL")
    .bind(now, COLLAB_TENANT_ID, await hashOpaqueToken(token))
    .run();
}
