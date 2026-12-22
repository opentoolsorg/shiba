/**
 * Trusted sources: a workspace owner or admin picks sources whose new facts skip review.
 *
 * Which sources: a workspace file or note, or a shared synced room (`BrainTrustedSourceKind`).
 * These are the smallest set that covers the sources extraction reads. A personal file or note,
 * a DM and a private channel are never trusted, because one person's private text must not
 * decide facts for the workspace. Folders are not trusted: a folder would also trust files that
 * people add later and the admin never saw. Facts people state are already accepted.
 *
 * Rules:
 * - Only an owner or admin changes the list, and only for a source they can open now.
 * - Extraction auto-accepts a new claim only when it has a record, the source is still trusted
 *   and still a workspace-wide source, and the person who trusted it is still an owner or admin
 *   who can open it. The accept goes through `autoAcceptBrainClaim`, so freshness, the group
 *   lock and aliases apply. A claim whose accept would cause a conflict waits for a person.
 * - Trust never changes access: each fact keeps its source's access.
 * - Removing a source stops future auto-accepts only. `undo_auto_accept` puts one fact back.
 */
import {
  type BrainTrustedSourceKind,
  type BrainTrustedSources,
  brainTrustedSourceChangeSchema,
  isTeamWorkspaceId,
} from "@shiba/shared";
import { canReadCollaborationRoom } from "../collaboration-room-access.js";
import { COLLAB_TENANT_ID } from "../collaboration-store.js";
import type { Env } from "../env.js";
import { canAccessKnowledgeResource } from "../knowledge/knowledge-access.js";
import { DASHBOARD_ORG_ID } from "../org-request-auth.js";
import { requireApplicationJson, requireSameOriginBrowserMutation } from "../request-auth.js";
import { getTeamWorkspaceMembership } from "../team-workspaces-store.js";
import { collaborationWorkspaceFor } from "./brain-access.js";
import { autoAcceptBrainClaim } from "./brain-confirm.js";
import { BrainStore } from "./brain-store.js";

/** How many recent files, notes and rooms the picker offers. */
const CANDIDATE_LIMIT = 50;

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });

/** Owners and admins of a team workspace, or the personal dashboard user, change brain settings. */
export function canEditBrainSettings(org: {
  orgId: string;
  workspace?: { role: string } | null;
}): boolean {
  return org.workspace
    ? org.workspace.role === "owner" || org.workspace.role === "admin"
    : org.orgId === DASHBOARD_ORG_ID;
}

/**
 * The source's name when it can be trusted and `userId` can open it now; otherwise null. A file
 * or note must be workspace scope and not archived. A room must not be a DM or a private channel.
 */
export async function trustableSourceName(
  env: Env,
  workspaceId: string,
  kind: BrainTrustedSourceKind,
  sourceId: string,
  userId: string,
): Promise<string | null> {
  try {
    if (kind === "room") {
      const collabWorkspace = collaborationWorkspaceFor(workspaceId);
      const room = await env.AGENT_AUDIT.prepare(
        "SELECT title, kind, is_private FROM collaboration_rooms WHERE tenant_id=? AND workspace_id=? AND room_id=?",
      )
        .bind(COLLAB_TENANT_ID, collabWorkspace, sourceId)
        .first<{ title: string; kind: string; is_private: number }>();
      if (!room || room.kind === "dm" || Number(room.is_private) === 1) return null;
      const readable = await canReadCollaborationRoom(
        env,
        { tenantId: COLLAB_TENANT_ID, workspaceId: collabWorkspace, roomId: sourceId },
        userId,
      );
      return readable ? String(room.title) : null;
    }
    const table = kind === "file" ? "files" : "notes";
    const nameColumn = kind === "file" ? "name" : "title";
    const source = await env.AGENT_AUDIT.prepare(
      `SELECT ${nameColumn} AS name, scope, created_by FROM ${table} WHERE id=? AND workspace_id=? AND archived_at IS NULL`,
    )
      .bind(sourceId, workspaceId)
      .first<{ name: string; scope: string; created_by: string }>();
    if (source?.scope !== "workspace") return null;
    const readable = await canAccessKnowledgeResource(env, userId, {
      workspaceId,
      scope: "workspace",
      createdBy: String(source.created_by),
      resourceId: sourceId,
      resourceKind: kind,
    });
    return readable ? String(source.name) : null;
  } catch {
    return null;
  }
}

/** The person who trusted a source must still be an owner or admin when a fact is accepted. */
async function stillEditor(env: Env, workspaceId: string, userId: string): Promise<boolean> {
  if (!isTeamWorkspaceId(workspaceId)) return true;
  const membership = await getTeamWorkspaceMembership(env, workspaceId, userId).catch(() => null);
  return membership?.role === "owner" || membership?.role === "admin";
}

/**
 * Accept the new claims of one extraction when the workspace trusts their source. Returns how
 * many were accepted. Never throws: a claim that cannot be accepted stays pending for a person.
 */
export async function autoAcceptTrustedClaims(
  env: Env,
  store: BrainStore,
  workspaceId: string,
  source: { kind: string; id: string },
  claimIds: string[],
): Promise<number> {
  if (!claimIds.length || !["file", "note", "room"].includes(source.kind)) return 0;
  const kind = source.kind as BrainTrustedSourceKind;
  try {
    const trust = await store.trustedSource(workspaceId, kind, source.id);
    if (!trust) return 0;
    if (
      !(await stillEditor(env, workspaceId, trust.added_by)) ||
      !(await trustableSourceName(env, workspaceId, kind, source.id, trust.added_by))
    )
      return 0;
    let accepted = 0;
    for (const claimId of claimIds) {
      try {
        if (await autoAcceptBrainClaim(env, store, workspaceId, claimId, trust.added_by))
          accepted += 1;
      } catch (error) {
        console.error(
          "brain auto-accept failed",
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    return accepted;
  } catch (error) {
    console.error(
      "brain trusted source read failed",
      error instanceof Error ? error.message : String(error),
    );
    return 0;
  }
}

/** Recent sources this person could trust now and does not trust yet. */
async function candidateSources(
  env: Env,
  workspaceId: string,
  userId: string,
  trusted: Set<string>,
): Promise<BrainTrustedSources["candidates"]> {
  const collabWorkspace = collaborationWorkspaceFor(workspaceId);
  // Only synced rooms: extraction reads no other room.
  const rooms = await env.AGENT_AUDIT.prepare(
    `SELECT DISTINCT r.room_id AS id, r.title AS name FROM sync_channel_links l
     JOIN collaboration_rooms r ON r.tenant_id = l.tenant_id AND r.workspace_id = l.workspace_id AND r.room_id = l.room_id
     WHERE l.tenant_id=? AND l.workspace_id=? AND l.active=1 AND r.kind<>'dm' AND r.is_private=0
     ORDER BY r.title LIMIT ?`,
  )
    .bind(COLLAB_TENANT_ID, collabWorkspace, CANDIDATE_LIMIT)
    .all<{ id: string; name: string }>();
  const recent = (table: "files" | "notes", nameColumn: "name" | "title") =>
    env.AGENT_AUDIT.prepare(
      `SELECT id, ${nameColumn} AS name FROM ${table} WHERE workspace_id=? AND scope='workspace' AND archived_at IS NULL
       ORDER BY updated_at DESC LIMIT ?`,
    )
      .bind(workspaceId, CANDIDATE_LIMIT)
      .all<{ id: string; name: string }>();
  const listed: Array<{ kind: BrainTrustedSourceKind; id: string }> = [
    ...rooms.results.map((row) => ({ kind: "room" as const, id: String(row.id) })),
    ...(await recent("files", "name")).results.map((row) => ({
      kind: "file" as const,
      id: String(row.id),
    })),
    ...(await recent("notes", "title")).results.map((row) => ({
      kind: "note" as const,
      id: String(row.id),
    })),
  ];
  const candidates: BrainTrustedSources["candidates"] = [];
  for (const item of listed) {
    if (trusted.has(`${item.kind}:${item.id}`)) continue;
    const name = await trustableSourceName(env, workspaceId, item.kind, item.id, userId);
    if (name) candidates.push({ ...item, name });
  }
  return candidates;
}

async function trustedSourcesBody(
  env: Env,
  store: BrainStore,
  context: { userId: string; workspaceId: string; canEdit: boolean },
): Promise<BrainTrustedSources> {
  const rows = await store.trustedSources(context.workspaceId);
  const listed = await Promise.all(
    rows.map(async (row) => ({
      kind: row.source_kind,
      id: row.source_id,
      // A name only for readers who can open the source; the row itself stays listed.
      name: await trustableSourceName(
        env,
        context.workspaceId,
        row.source_kind,
        row.source_id,
        context.userId,
      ),
      addedBy: row.added_by,
      addedAt: Number(row.added_at),
    })),
  );
  // Members see only sources they can open. Owners and admins see every row, so they can remove
  // one they cannot open any more.
  const sources = context.canEdit ? listed : listed.filter((source) => source.name !== null);
  const trusted = new Set(rows.map((row) => `${row.source_kind}:${row.source_id}`));
  return {
    sources,
    candidates: context.canEdit
      ? await candidateSources(env, context.workspaceId, context.userId, trusted)
      : [],
    canEdit: context.canEdit,
  };
}

/**
 * `GET /api/brain/settings/trusted` lists trusted sources (members read). `PUT` trusts a source
 * or stops trusting it: owners and admins only, same-origin, JSON. The brain route refuses API
 * credentials before this runs.
 */
export async function handleBrainTrustedSources(
  request: Request,
  env: Env,
  context: { userId: string; workspaceId: string; canEdit: boolean },
): Promise<Response> {
  const store = new BrainStore(env.AGENT_AUDIT);
  if (request.method === "GET") return json(await trustedSourcesBody(env, store, context));
  if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
  const blocked = requireSameOriginBrowserMutation(request);
  if (blocked) return blocked;
  if (!context.canEdit)
    return json({ error: "Workspace owner or admin permission is required." }, 403);
  const contentError = requireApplicationJson(request);
  if (contentError) return contentError;
  const parsed = brainTrustedSourceChangeSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return json({ error: parsed.error.issues[0]?.message ?? "Invalid trusted source." }, 400);
  const { kind, id, trusted } = parsed.data;
  if (
    trusted &&
    !(await trustableSourceName(env, context.workspaceId, kind, id, context.userId))
  )
    return json(
      {
        error:
          "Only a workspace file or note, or a shared room, that you can open can be trusted.",
      },
      404,
    );
  await store.setTrustedSource(context.workspaceId, kind, id, trusted, context.userId);
  return json(await trustedSourcesBody(env, store, context));
}
