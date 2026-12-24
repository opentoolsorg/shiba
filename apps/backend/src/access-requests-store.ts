import { ACCESS_REQUEST_LIMITS, TEAM_WORKSPACE_INVITATION_TTL_MS, type AccessRequest, type AccessRequestList } from "@shiba/shared";
import { COLLAB_TENANT_ID } from "./collaboration-store.js";
import type { Env } from "./env.js";
import { randomHex } from "./mailbox-store.js";
import {
  createTeamWorkspace, createTeamWorkspaceInvitation, getTeamWorkspace, normalizeTeamWorkspaceEmail,
  revokeTeamWorkspaceInvitation, TeamWorkspaceError,
} from "./team-workspaces-store.js";

const DAY_MS = 24 * 60 * 60_000;
/** New requests of all people together in 24 hours. */
export const ACCESS_REQUEST_DAILY_LIMIT = 200;
const LIST_LIMIT = 100;
/** Personal details do not stay longer than they are useful. */
const OPEN_KEPT_MS = 180 * DAY_MS, INVITED_KEPT_MS = 30 * DAY_MS;

type StoreEnv = Pick<Env, "AGENT_AUDIT">;
interface Row {
  request_id: string; email: string; name: string | null; company: string; note: string | null
  created_at: number; invited_at: number | null; workspace_id: string | null; invitation_id: string | null
}
const dto = (row: Row): AccessRequest => ({
  id: row.request_id, email: row.email, name: row.name, company: row.company, note: row.note,
  createdAt: row.created_at, invitedAt: row.invited_at,
});

/** One line of plain text. The company name becomes a workspace name, which refuses control characters. */
function line(value: unknown, limit: number, label: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new TeamWorkspaceError(`${label} must be text.`);
  const text = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  if (text.length > limit) throw new TeamWorkspaceError(`${label} can have ${limit} characters at most.`);
  return text;
}

/** Runs with the scheduled jobs, so old details go away also when nobody asks for access anymore. */
export async function pruneAccessRequests(env: StoreEnv, now = Date.now()): Promise<void> {
  await env.AGENT_AUDIT.prepare("DELETE FROM access_requests WHERE (invited_at IS NULL AND created_at < ?) OR invited_at < ?")
    .bind(now - OPEN_KEPT_MS, now - INVITED_KEPT_MS).run();
}

/** Says nothing about an address that is already here: the caller gives everybody the same answer. */
export async function addAccessRequest(env: StoreEnv, input: Record<string, unknown>, now = Date.now()): Promise<void> {
  const email = normalizeTeamWorkspaceEmail(input.email);
  const company = line(input.company, ACCESS_REQUEST_LIMITS.company, "Company name");
  if (!company) throw new TeamWorkspaceError("A company name is required.");
  const name = line(input.name, ACCESS_REQUEST_LIMITS.name, "Your name") || null;
  const note = line(input.note, ACCESS_REQUEST_LIMITS.note, "The note") || null;
  await pruneAccessRequests(env, now);
  // Counted before the address is looked up, so a full day answers the same for every address.
  const today = await env.AGENT_AUDIT.prepare("SELECT COUNT(*) AS count FROM access_requests WHERE created_at > ?")
    .bind(now - DAY_MS).first<{ count: number }>();
  if ((today?.count ?? 0) >= ACCESS_REQUEST_DAILY_LIMIT) throw new TeamWorkspaceError("Too many people asked today. Try again tomorrow.", 429);
  // An invitation works for 24 hours. A person who missed it asks again, and the request opens again.
  await env.AGENT_AUDIT.prepare(`INSERT INTO access_requests (request_id, email, name, company, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (email) DO UPDATE SET
      note = CASE WHEN excluded.note IS NULL OR instr(COALESCE(access_requests.note, ''), excluded.note) > 0 THEN access_requests.note
        ELSE substr(excluded.note || COALESCE(' Earlier: ' || access_requests.note, ''), 1, ?) END,
      created_at = CASE WHEN access_requests.invited_at <= ? THEN excluded.created_at ELSE access_requests.created_at END,
      invited_at = CASE WHEN access_requests.invited_at <= ? THEN NULL ELSE access_requests.invited_at END`)
    .bind(`acr_${randomHex(12)}`, email, name, company, note, now,
      ACCESS_REQUEST_LIMITS.note, now - TEAM_WORKSPACE_INVITATION_TTL_MS, now - TEAM_WORKSPACE_INVITATION_TTL_MS).run();
}

export async function listAccessRequests(env: StoreEnv, now = Date.now()): Promise<AccessRequestList> {
  const rows = await env.AGENT_AUDIT.prepare(`SELECT * FROM access_requests AS r
    WHERE (invited_at IS NOT NULL OR created_at >= ?) AND (invited_at IS NULL OR invited_at >= ?)
      AND NOT EXISTS (SELECT 1 FROM team_workspace_memberships m
        WHERE m.tenant_id = ? AND m.workspace_id = r.workspace_id AND m.user_id = r.email AND m.status = 'active')
    ORDER BY invited_at IS NOT NULL, created_at, request_id LIMIT ?`)
    .bind(now - OPEN_KEPT_MS, now - INVITED_KEPT_MS, COLLAB_TENANT_ID, LIST_LIMIT + 1).all<Row>();
  return { requests: rows.results.slice(0, LIST_LIMIT).map(dto), more: rows.results.length > LIST_LIMIT };
}

/**
 * Makes a workspace for the company and invites the person as its owner. A second call for the same
 * request sends a new link to the same workspace. `expectedInvitedAt` is what the inviter saw, so two
 * clicks do not make two workspaces.
 */
export async function inviteAccessRequest(
  env: StoreEnv,
  inviter: string,
  requestId: string,
  expectedInvitedAt: number | null,
  now = Date.now(),
): Promise<{ request: AccessRequest; workspaceName: string; token: string }> {
  const row = await env.AGENT_AUDIT.prepare("UPDATE access_requests SET invited_at = ? WHERE request_id = ? AND invited_at IS ? RETURNING *")
    .bind(now, requestId, expectedInvitedAt).first<Row>();
  if (!row) throw new TeamWorkspaceError("This request changed. Load the page again.", 409);
  try {
    const workspace = row.workspace_id
      ? await getTeamWorkspace(env, row.workspace_id, inviter, now)
      : await createTeamWorkspace(env, inviter, { name: row.company }, now);
    if (!workspace) throw new TeamWorkspaceError("You left this company's workspace. Ask one of its owners to invite this person.", 409);
    await env.AGENT_AUDIT.prepare("UPDATE access_requests SET workspace_id = ? WHERE request_id = ?").bind(workspace.workspaceId, requestId).run();
    // Only the newest link works. An old one that ended by itself has nothing left to revoke.
    if (row.invitation_id) await revokeTeamWorkspaceInvitation(env, workspace.workspaceId, inviter, row.invitation_id, now).catch(() => {});
    const created = await createTeamWorkspaceInvitation(env, workspace.workspaceId, inviter, { email: row.email, role: "owner" }, now);
    await env.AGENT_AUDIT.prepare("UPDATE access_requests SET invitation_id = ? WHERE request_id = ?").bind(created.invitation.invitationId, requestId).run();
    return { request: dto(row), workspaceName: workspace.name, token: created.token };
  } catch (error) {
    await env.AGENT_AUDIT.prepare("UPDATE access_requests SET invited_at = ? WHERE request_id = ? AND invited_at = ?")
      .bind(expectedInvitedAt, requestId, now).run();
    throw error;
  }
}

export async function deleteAccessRequest(env: StoreEnv, requestId: string): Promise<void> {
  await env.AGENT_AUDIT.prepare("DELETE FROM access_requests WHERE request_id = ?").bind(requestId).run();
}
