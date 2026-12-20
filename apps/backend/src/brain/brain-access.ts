/**
 * Access for brain claims is the access of their source, checked on every read:
 * files and notes through `canAccessKnowledgeResource` (and only while that source
 * version is still current and not archived), rooms through `canReadCollaborationRoom`.
 * A fact a person stated (`person`) is visible to that person when personal, and to
 * workspace members when shared, the same rule as a workspace-scope knowledge source.
 */
import { isTeamWorkspaceId } from "@shiba/shared";
import { canReadCollaborationRoom } from "../collaboration-room-access.js";
import { COLLAB_TENANT_ID, COLLAB_WORKSPACE_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { canAccessKnowledgeResource } from "../knowledge/knowledge-access.js";
import { isTeamWorkspaceMember } from "../team-workspaces-store.js";
import type { BrainClaimRow } from "./brain-store.js";

/** Brain workspace ids follow knowledge (`ws_…` or the org id without `team:`); rooms use the collaboration ids. */
export function collaborationWorkspaceFor(brainWorkspaceId: string): string {
  return isTeamWorkspaceId(brainWorkspaceId) ? brainWorkspaceId : COLLAB_WORKSPACE_ID;
}

export function brainWorkspaceForCollaboration(collaborationWorkspaceId: string): string {
  return isTeamWorkspaceId(collaborationWorkspaceId) ? collaborationWorkspaceId : "self-hosted";
}

export interface SourceInfo {
  visible: boolean;
  name: string | null;
}

/** Per-request cache: one access decision per source, not per claim. */
export class BrainAccess {
  private readonly cache = new Map<string, Promise<SourceInfo>>();

  constructor(
    private readonly env: Env,
    private readonly viewerUserId: string,
  ) {}

  source(
    claim: Pick<
      BrainClaimRow,
      | "workspace_id"
      | "source_kind"
      | "source_id"
      | "source_version"
      | "source_scope"
      | "source_created_by"
      | "confirmed_at"
    >,
  ): Promise<SourceInfo> {
    const confirmed = claim.confirmed_at !== null && claim.confirmed_at !== undefined;
    // Person facts share an author id and version 1 across scopes, so the key also holds the
    // workspace, scope and author: one decision must never serve a fact with other access.
    const key = [
      claim.workspace_id,
      claim.source_kind,
      claim.source_id,
      claim.source_version,
      claim.source_scope,
      claim.source_created_by,
      confirmed ? "c" : "u",
    ].join("\u0000");
    let pending = this.cache.get(key);
    if (!pending) {
      pending = this.check(claim).catch(() => ({ visible: false, name: null }));
      this.cache.set(key, pending);
    }
    return pending;
  }

  async canSee(claim: Parameters<BrainAccess["source"]>[0]): Promise<boolean> {
    return (await this.source(claim)).visible;
  }

  async filter<T extends Parameters<BrainAccess["source"]>[0]>(claims: T[]): Promise<T[]> {
    const visible: T[] = [];
    for (const claim of claims) if (await this.canSee(claim)) visible.push(claim);
    return visible;
  }

  private async check(claim: Parameters<BrainAccess["source"]>[0]): Promise<SourceInfo> {
    const viewer = this.viewerUserId.trim().toLowerCase();
    if (claim.source_kind === "person") {
      const author = claim.source_created_by.trim().toLowerCase();
      if (author === viewer) return { visible: true, name: "Stated by you" };
      if (claim.source_scope !== "workspace") return { visible: false, name: null };
      const member =
        !isTeamWorkspaceId(claim.workspace_id) ||
        (await isTeamWorkspaceMember(this.env, claim.workspace_id, viewer));
      return member
        ? { visible: true, name: `Stated by ${claim.source_created_by}` }
        : { visible: false, name: null };
    }
    if (claim.source_kind === "room") {
      const visible = await canReadCollaborationRoom(
        this.env,
        {
          tenantId: COLLAB_TENANT_ID,
          workspaceId: collaborationWorkspaceFor(claim.workspace_id),
          roomId: claim.source_id,
        },
        viewer,
      );
      if (!visible) return { visible: false, name: null };
      const room = await this.env.AGENT_AUDIT.prepare(
        "SELECT title AS name FROM collaboration_rooms WHERE tenant_id=? AND workspace_id=? AND room_id=?",
      )
        .bind(COLLAB_TENANT_ID, collaborationWorkspaceFor(claim.workspace_id), claim.source_id)
        .first<{ name: string | null }>()
        .catch(() => null);
      return { visible: true, name: room?.name ?? null };
    }
    const table = claim.source_kind === "file" ? "files" : "notes";
    const nameColumn = claim.source_kind === "file" ? "name" : "title";
    const current = await this.env.AGENT_AUDIT.prepare(
      `SELECT ${nameColumn} AS name, version, scope, created_by FROM ${table} WHERE id=? AND workspace_id=? AND archived_at IS NULL`,
    )
      .bind(claim.source_id, claim.workspace_id)
      .first<{ name: string; version: number; scope: string; created_by: string }>();
    if (!current) return { visible: false, name: null };
    // An edit to the document hides what the old version said until it is reviewed again,
    // but a fact a person confirmed stands until a newer fact replaces it.
    const confirmed = claim.confirmed_at !== null && claim.confirmed_at !== undefined;
    if (!confirmed && Number(current.version) !== Number(claim.source_version))
      return { visible: false, name: null };
    const visible = await canAccessKnowledgeResource(this.env, this.viewerUserId, {
      workspaceId: claim.workspace_id,
      scope: current.scope === "workspace" ? "workspace" : "personal",
      createdBy: String(current.created_by),
      resourceId: claim.source_id,
      resourceKind: claim.source_kind,
    });
    return { visible, name: visible ? String(current.name) : null };
  }
}
