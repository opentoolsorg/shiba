import { knowledgeNoteSchema, type KnowledgeNote, type KnowledgeScope } from "@shiba/shared";
import { publishWorkspaceEvent } from "../platform/workspace-events-do.js";
import type { Env } from "../env.js";
import { requireSameOriginBrowserMutation, resolveRequestIdentity } from "../request-auth.js";
import { resolveOrgForApiRequest } from "../org-request-auth.js";
import { assertCopyToWorkspace, assertKnowledgeRead, assertKnowledgeWrite, KnowledgeAccessError } from "../knowledge/knowledge-access.js";
import { enqueueIngestion, enqueueOrMarkFailed } from "../knowledge/knowledge-ingestion.js";
import { filesBucket } from "../knowledge/knowledge-ingestion.js";
import { archiveNote, copyNoteToWorkspace, createNote, getNote, listArchivedNotes, listNotes, NotesConflictError, NotesStoreError, restoreNote, updateNoteMarkdown } from "./notes-store.js";
import { handleNoteChat } from "./note-chat.js";
import { canMutateProject } from "../knowledge/knowledge-projects-routes.js";
import { getProject } from "../knowledge/knowledge-projects.js";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
} });

async function publishNote(env: Env, kind: "note.created" | "note.updated" | "note.deleted", note: KnowledgeNote): Promise<void> {
  // Parse the public DTO to exclude storage keys and any future internal fields.
  await publishWorkspaceEvent(env, note.workspaceId, {
    kind, entityId: note.id, payload: { note: knowledgeNoteSchema.parse(note) },
    ...(note.scope === "personal" ? { audience: { userIds: [note.createdBy] } } : {}),
  }).catch(() => { /* HTTP remains authoritative when realtime is unavailable. */ });
}

export async function handleNotes(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/notes")) return null;
  if (!env.AGENT_AUDIT) return json({ error: "Knowledge storage is unavailable." }, 503);
  const { userId, authorized } = await resolveRequestIdentity(request, env);
  if (!authorized) return json({ error: "Authentication required." }, 401);
  if (!userId) return json({ error: "Authentication required." }, 401);
  const org = await resolveOrgForApiRequest(request, env, { allowMemberWrite: true });
  if (org instanceof Response) return org;
  const workspaceId = org.workspace?.workspaceId ?? org.orgId.replace(/^team:/, "");
  const scope: KnowledgeScope = url.searchParams.get("scope") === "workspace" ? "workspace" : "personal";

  if (url.pathname === "/api/notes/archived") {
    if (request.method === "GET") return json({ notes: await listArchivedNotes(env, workspaceId, scope, userId) });
    return json({ error: "Method not allowed." }, 405);
  }

  if (url.pathname === "/api/notes") {
    if (request.method === "GET") return json({ notes: await listNotes(env, workspaceId, scope, userId) });
    if (request.method === "POST") {
      const blocked = requireSameOriginBrowserMutation(request);
      if (blocked) return blocked;
      const body = await request.json().catch(() => null) as { title?: string; markdown?: string; projectId?: string | null } | null;
      if (body?.projectId) {
        const project = await getProject(env, workspaceId, body.projectId);
        if (!project) return json({ error: "Project not found." }, 404);
        if (!canMutateProject(project, userId, org)) {
          return json({ error: "Only the project creator or a workspace owner/admin can change this project." }, 403);
        }
      }
      try {
        const note = await createNote(env, {
          workspaceId, scope, title: body?.title ?? "Untitled", markdown: body?.markdown ?? "", createdBy: userId,
          projectId: body?.projectId ?? null,
        });
        const jobId = await enqueueIngestion(env, {
          sourceKind: "note", sourceId: note.id, workspaceId, scope, sha256: note.sha256, version: note.version,
          r2Key: note.r2Key, mime: "text/markdown",
        });
        await publishNote(env, "note.created", note);
        return json({ note, jobId }, 201);
      } catch (error) {
        if (error instanceof NotesStoreError) return json({ error: error.message }, error.status);
        throw error;
      }
    }
    return json({ error: "Method not allowed." }, 405);
  }

  const restoreMatch = /^\/api\/notes\/([^/]+)\/restore$/.exec(url.pathname);
  if (restoreMatch) {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const blocked = requireSameOriginBrowserMutation(request);
    if (blocked) return blocked;
    const noteId = restoreMatch[1];
    if (!noteId) return json({ error: "Archived note not found." }, 404);
    const note = await getNote(env, noteId);
    if (!note?.archivedAt || note.workspaceId !== workspaceId) return json({ error: "Archived note not found." }, 404);
    try {
      const resource = {
        workspaceId: note.workspaceId,
        scope: note.scope,
        createdBy: note.createdBy,
        resourceId: note.id,
        resourceKind: "note" as const,
      };
      await assertKnowledgeRead(env, userId, resource);
      await assertKnowledgeWrite(env, userId, resource);
      const restored = await restoreNote(env, noteId);
      const jobId = restored.ingestion.state === "done" ? undefined : await enqueueIngestion(env, {
        sourceKind: "note", sourceId: restored.id, workspaceId, scope: restored.scope,
        sha256: restored.sha256, version: restored.version, r2Key: note.r2Key, mime: "text/markdown",
      }, { restartExisting: true });
      await publishNote(env, "note.updated", restored);
      return json({ note: restored, ...(jobId ? { jobId } : {}) });
    } catch (error) {
      if (error instanceof KnowledgeAccessError) return json({ error: error.message }, error.status);
      if (error instanceof NotesStoreError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  const match = /^\/api\/notes\/([^/]+)(\/body|\/chat|\/copy-to-workspace)?$/.exec(url.pathname);
  if (!match) return json({ error: "Not found." }, 404);
  const noteId = match[1]!;
  const note = await getNote(env, noteId);
  if (!note || note.archivedAt || note.workspaceId !== workspaceId) return json({ error: "Note not found." }, 404);
  try {
    await assertKnowledgeRead(env, userId, {
      workspaceId: note.workspaceId, scope: note.scope, createdBy: note.createdBy, resourceId: note.id, resourceKind: "note",
    });
  } catch (error) {
    if (error instanceof KnowledgeAccessError) return json({ error: error.message }, error.status);
    throw error;
  }

  if (match[2] === "/chat") return handleNoteChat(request, env, userId, note);

  if (match[2] === "/copy-to-workspace" && request.method === "POST") {
    const blocked = requireSameOriginBrowserMutation(request);
    if (blocked) return blocked;
    try {
      await assertCopyToWorkspace(env, userId, {
        workspaceId: note.workspaceId, scope: note.scope, createdBy: note.createdBy, resourceId: note.id, resourceKind: "note",
      });
      if (env.UPLOAD_RATE_LIMIT) {
        const outcome = await env.UPLOAD_RATE_LIMIT.limit({ key: userId });
        if (!outcome.success) return json({ error: "Upload rate limit exceeded." }, 429);
      }
      const copied = await copyNoteToWorkspace(env, note, userId);
      let current = copied.note;
      if (copied.created || current.ingestion.state === "pending" || current.ingestion.state === "failed") {
        await enqueueOrMarkFailed(env, "notes", {
          sourceKind: "note", sourceId: current.id, workspaceId, scope: current.scope,
          sha256: current.sha256, version: current.version, r2Key: current.r2Key, mime: "text/markdown",
        }, { restartExisting: !copied.created });
        current = (await getNote(env, current.id)) ?? current;
      }
      if (copied.created) await publishNote(env, "note.created", current);
      return json({ note: knowledgeNoteSchema.parse(current) }, copied.created ? 201 : 200);
    } catch (error) {
      if (error instanceof KnowledgeAccessError || error instanceof NotesStoreError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  if (match[2] === "/body" && request.method === "GET") {
    const object = await filesBucket(env).get(note.r2Key);
    if (!object) return json({ error: "Note body missing." }, 404);
    return new Response(object.body, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "private, no-store" } });
  }

  if (!match[2] && request.method === "GET") return json({ note });

  if (!match[2] && request.method === "PATCH") {
    const blocked = requireSameOriginBrowserMutation(request);
    if (blocked) return blocked;
    try {
      await assertKnowledgeWrite(env, userId, {
        workspaceId: note.workspaceId,
        scope: note.scope,
        createdBy: note.createdBy,
        resourceId: note.id,
        resourceKind: "note",
      });
    } catch (error) {
      if (error instanceof KnowledgeAccessError) return json({ error: error.message }, error.status);
      throw error;
    }
    const body = await request.json().catch(() => null) as {
      markdown?: string; title?: string; expectedVersion?: number;
    } | null;
    try {
      const updated = await updateNoteMarkdown(env, noteId, {
        markdown: body?.markdown ?? "",
        expectedVersion: Number(body?.expectedVersion),
        title: body?.title,
      });
      const jobId = await enqueueIngestion(env, {
        sourceKind: "note", sourceId: updated.id, workspaceId, scope: updated.scope,
        sha256: updated.sha256, version: updated.version, r2Key: updated.r2Key, mime: "text/markdown",
      });
      await publishNote(env, "note.updated", updated);
      return json({ note: updated, jobId });
    } catch (error) {
      if (error instanceof NotesConflictError) return json({ error: error.message }, 409);
      if (error instanceof NotesStoreError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  if (!match[2] && request.method === "DELETE") {
    const blocked = requireSameOriginBrowserMutation(request);
    if (blocked) return blocked;
    try {
      await assertKnowledgeWrite(env, userId, {
        workspaceId: note.workspaceId,
        scope: note.scope,
        createdBy: note.createdBy,
        resourceId: note.id,
        resourceKind: "note",
      });
      const archived = await archiveNote(env, noteId);
      await publishNote(env, "note.deleted", archived);
      return json({ note: archived });
    } catch (error) {
      if (error instanceof KnowledgeAccessError) return json({ error: error.message }, error.status);
      if (error instanceof NotesStoreError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  return json({ error: "Method not allowed." }, 405);
}