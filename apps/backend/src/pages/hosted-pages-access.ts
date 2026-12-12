/**
 * Who may see, change and publish a hosted page.
 *
 * A team workspace page is visible to every active member; its creator and the
 * workspace owners and admins may change, unpublish or delete it; only owners
 * and admins approve "anyone with the link". A personal page (the deployment's
 * own scope, no team workspace) is visible to its creator only, and only a
 * creator listed in DASHBOARD_APPROVERS can approve its public link, matching
 * the posture of other shared approvals on the personal dashboard.
 */
import { isTeamWorkspaceId } from "@shiba/shared";
import type { Env } from "../env.js";
import { flag } from "../config/flags.js";
import { isApprover, parseApproverAllowlist } from "../slack-approvers.js";
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import { getTeamWorkspaceMembership } from "../team-workspaces-store.js";
import type { HostedPageRow } from "./hosted-pages-store.js";

export interface HostedPageAccess {
  view: boolean;
  manage: boolean;
  approve: boolean;
}

const NONE: HostedPageAccess = { view: false, manage: false, approve: false };

export function hostedPagesEnabled(env: Env): boolean {
  return flag(env, "SHIBA_HOSTED_PAGES") === "1";
}

export function sameUser(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Current role of `userId` in the workspace a page belongs to, re-read on every call. */
export async function workspacePageRole(
  env: Env,
  workspaceId: string,
  userId: string,
): Promise<"owner" | "admin" | "member" | "personal" | null> {
  if (!userId) return null;
  if (isTeamWorkspaceId(workspaceId)) {
    const membership = await getTeamWorkspaceMembership(env, workspaceId, userId);
    return membership ? membership.role : null;
  }
  return "personal";
}

export async function hostedPageAccess(env: Env, page: Pick<HostedPageRow, "workspaceId" | "createdBy">, userId: string): Promise<HostedPageAccess> {
  const role = await workspacePageRole(env, page.workspaceId, userId);
  if (!role) return NONE;
  const creator = sameUser(page.createdBy, userId);
  if (role === "personal") {
    if (!creator) return NONE;
    return { view: true, manage: true, approve: isApprover(userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS)) };
  }
  const admin = role === "owner" || role === "admin";
  return { view: true, manage: creator || admin, approve: admin };
}

/** Whether `userId` may approve public links anywhere in this workspace (shown before a page exists). */
export async function canApproveInWorkspace(env: Env, workspaceId: string, userId: string): Promise<boolean> {
  const role = await workspacePageRole(env, workspaceId, userId);
  if (role === "owner" || role === "admin") return true;
  return role === "personal" && isApprover(userId, parseApproverAllowlist(env.DASHBOARD_APPROVERS));
}

/**
 * Optional separate hostname for serving pages. When set, page files are only
 * served there, so page scripts never share an origin, cookies or a service
 * worker scope with the dashboard. A value equal to the dashboard host is ignored.
 */
export function hostedPagesHost(env: Env): string | null {
  const raw = env.PAGES_HOST?.trim().toLowerCase();
  if (!raw || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(raw)) return null;
  if (raw === env.WORKER_HOSTNAME?.trim().toLowerCase()) return null;
  return raw;
}

/** Origin page links point at: the pages host when configured, else the request's own origin. */
export function hostedPagesOrigin(env: Env, requestUrl: string): string {
  const host = hostedPagesHost(env);
  return host ? `https://${host}` : new URL(requestUrl).origin;
}

/**
 * The workspace sharing policy's public-link switch, read on every request
 * without a member identity so an admin turning it off also stops existing
 * page links. Personal scope has no policy row and allows links.
 */
export async function workspaceAllowsPublicPages(env: Env, workspaceId: string): Promise<boolean> {
  if (!isTeamWorkspaceId(workspaceId) || !env.AGENT_AUDIT) return true;
  const row = await env.AGENT_AUDIT.prepare(
    `SELECT public_links_allowed AS allowed FROM workspace_sharing_policy WHERE tenant_id=? AND workspace_id=?`,
  ).bind(COLLAB_TENANT_ID, workspaceId).first<{ allowed: number }>();
  return row ? row.allowed === 1 : true;
}
