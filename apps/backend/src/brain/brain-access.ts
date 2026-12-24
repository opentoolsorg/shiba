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

/** A file or note as it is now. */
interface CurrentDocument {
  id: string;
  workspace_id: string;
  name: string;
  version: number;
  scope: string;
  created_by: string;
}

const documentKey = (kind: string, workspaceId: string, id: string) =>
  [kind, workspaceId, id].join("\u0000");

/** Per-request cache: one access decision per source, not per claim. */
export class BrainAccess {
  private readonly cache = new Map<string, Promise<SourceInfo>>();
  private readonly documents = new Map<string, Promise<CurrentDocument | undefined>>();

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
    this.readDocuments("file", claims);
    this.readDocuments("note", claims);
    const seen = await Promise.all(claims.map((claim) => this.canSee(claim)));
    return claims.filter((_, index) => seen[index]);
  }

  /**
   * Reads the files or notes behind these claims in one query, not in one for each source.
   * A read that fails hides all of them.
   */
  private readDocuments(
    kind: "file" | "note",
    claims: Array<Parameters<BrainAccess["source"]>[0]>,
  ): void {
    const unread = new Map<string, string>();
    for (const claim of claims) {
      const key = documentKey(kind, claim.workspace_id, claim.source_id);
      if (claim.source_kind === kind && !this.documents.has(key)) unread.set(key, claim.source_id);
    }
    if (!unread.size) return;
    const [table, name] = kind === "file" ? ["files", "name"] : ["notes", "title"];
    const found = this.env.AGENT_AUDIT.prepare(
      `SELECT id, workspace_id, ${name} AS name, version, scope, created_by FROM ${table}
       WHERE id IN (SELECT value FROM json_each(?)) AND archived_at IS NULL`,
    )
      .bind(JSON.stringify([...unread.values()]))
      .all<CurrentDocument>()
      .then(
        ({ results }) =>
          new Map(results.map((row) => [documentKey(kind, row.workspace_id, row.id), row])),
      );
    for (const key of unread.keys())
      this.documents.set(key, found.then((documents) => documents.get(key)));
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
    this.readDocuments(claim.source_kind, [claim]);
    const current = await this.documents.get(
      documentKey(claim.source_kind, claim.workspace_id, claim.source_id),
    );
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
