/**
 * Notes MCP tools: list, read and version-checked edits over the notes the
 * acting member can already read in the caller's workspace.
 *
 * Access is decided per call from the verified token principal as the viewer,
 * never from tool arguments: `canAccessKnowledgeResource` gates reads and
 * `canWriteKnowledgeResource` gates writes, so a personal note stays visible to
 * its creator only and a shared note follows the same governance rules as the
 * dashboard routes. Every write carries the `expectedVersion` the caller read;
 * a stale version keeps the store's `NotesConflictError` (HTTP 409) and writes
 * nothing.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Env } from "./env.js";
import { canAccessKnowledgeResource, canWriteKnowledgeResource } from "./knowledge/knowledge-access.js";
import { filesBucket } from "./knowledge/knowledge-ingestion.js";
import type { ToolCallContext, ToolRegistry } from "./mcp-gateway.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";
import { isTeamWorkspaceId, type KnowledgeNote } from "@shiba/shared";
import { getNote, listArchivedNotes, listNotes, listProjectNotes, NotesConflictError, NotesStoreError, updateNoteMarkdown } from "./notes/notes-store.js";

export const NOTES_LIST_TOOL = "notes_list" as const;
export const NOTES_READ_TOOL = "notes_read" as const;
export const NOTES_WRITE_TOOL = "notes_write" as const;
export const NOTES_READ_SCOPE = "knowledge:read" as const;
export const NOTES_WRITE_SCOPE = "knowledge:write" as const;

/** Marks a tool result whose conflict must reach the caller as the store's own 409. */
export const EMPLOYEE_TOOL_CONFLICT_META = "com.shiba/employee-tool-conflict";

const NOTE_ID = z.string().min(1).max(200);
const MAX_LIST = 50;
const MAX_READ_CHARS = 200_000;
const MAX_MARKDOWN_CHARS = 100_000;

export const notesListArgsSchema = z.object({
  scope: z.enum(["personal", "workspace"]).optional(),
  projectId: z.string().min(1).max(120).optional(),
  archived: z.boolean().optional(),
  limit: z.number().int().min(1).max(MAX_LIST).optional(),
}).strict();

export const notesReadArgsSchema = z.object({
  noteId: NOTE_ID,
  maxChars: z.number().int().min(1).max(MAX_READ_CHARS).optional(),
}).strict();

export const notesWriteArgsSchema = z.object({
  noteId: NOTE_ID,
  markdown: z.string().max(MAX_MARKDOWN_CHARS),
  expectedVersion: z.number().int().min(1),
  title: z.string().trim().min(1).max(200).optional(),
}).strict();

export const NOTES_TOOL_INPUTS = {
  [NOTES_LIST_TOOL]: notesListArgsSchema,
  [NOTES_READ_TOOL]: notesReadArgsSchema,
  [NOTES_WRITE_TOOL]: notesWriteArgsSchema,
} as const;

function textResult(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

/**
 * A write is only reachable through employee tool dispatch, which is where the
 * Ask level and the exact-payload approval are enforced. A direct `/mcp` token
 * call carries no employee context, so it is refused here rather than trusted.
 */
export function employeeDispatchRefusal(ctx: ToolCallContext): CallToolResult | null {
  return ctx.employeeContext ? null : errorResult("This tool writes only through an approved employee tool dispatch.");
}

/** Same workspace derivation as the knowledge tools: a team org id carries the workspace after `team:`. */
export function workspaceIdForOrg(orgId: string | undefined): string {
  return (orgId ?? "self-hosted").replace(/^team:/, "");
}

function noteSummary(note: KnowledgeNote) {
  return {
    noteId: note.id, title: note.title, scope: note.scope, version: note.version,
    projectId: note.projectId, createdBy: note.createdBy, updatedAt: note.updatedAt, archivedAt: note.archivedAt,
  };
}

function conflictResult(noteId: string): CallToolResult {
  return {
    content: [{ type: "text", text: "Note version conflict: the note changed since the version you read. Re-read the note and retry with its current version. Nothing was written." }],
    isError: true,
    structuredContent: { status: "note_version_conflict", code: "note_version_conflict", noteId },
    _meta: { [EMPLOYEE_TOOL_CONFLICT_META]: { code: "note_version_conflict", noteId } },
  };
}

export function registerNotesTools(registry: ToolRegistry, env: Env): void {
  registry.registerTool(
    NOTES_LIST_TOOL,
    NOTES_READ_SCOPE,
    async (args, ctx): Promise<CallToolResult> => {
      const parsed = notesListArgsSchema.safeParse(args);
      if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid notes_list input.");
      if (!env.AGENT_AUDIT) return errorResult("Knowledge storage is not provisioned.");
      const workspaceId = workspaceIdForOrg(ctx.principal.orgId);
      const viewer = ctx.principal.principal;
      const scope = parsed.data.scope ?? "workspace";
      // Workspace scope in a team workspace is readable by members only, on every
      // branch (project, archived or plain); governance grants can only widen that,
      // so one membership check is the narrowest gate. Personal scope never needs it
      // because the store restricts those rows to their creator.
      if (scope === "workspace" && isTeamWorkspaceId(workspaceId) && !await getTeamWorkspaceMembership(env, workspaceId, viewer)) {
        return errorResult("This workspace's notes are not available to this member.");
      }
      let notes: KnowledgeNote[];
      if (parsed.data.projectId) {
        notes = await listProjectNotes(env, workspaceId, viewer, parsed.data.projectId, scope);
      } else if (parsed.data.archived) {
        notes = await listArchivedNotes(env, workspaceId, scope, viewer);
      } else {
        notes = await listNotes(env, workspaceId, scope, viewer);
      }
      const limit = parsed.data.limit ?? 20;
      return textResult({
        workspaceId, scope, archived: parsed.data.archived === true,
        notes: notes.slice(0, limit).map(noteSummary),
        returned: Math.min(notes.length, limit), total: notes.length, truncated: notes.length > limit,
      });
    },
    {
      description: "List notes in this workspace that the signed-in member can read. Personal notes appear only for their creator. Returns ids and versions for notes_read and notes_write.",
      inputSchema: notesListArgsSchema.shape,
      annotations: { readOnlyHint: true },
    },
  );

  registry.registerTool(
    NOTES_READ_TOOL,
    NOTES_READ_SCOPE,
    async (args, ctx): Promise<CallToolResult> => {
      const parsed = notesReadArgsSchema.safeParse(args);
      if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid notes_read input.");
      if (!env.AGENT_AUDIT) return errorResult("Knowledge storage is not provisioned.");
      const workspaceId = workspaceIdForOrg(ctx.principal.orgId);
      const note = await getNote(env, parsed.data.noteId);
      if (!note || note.workspaceId !== workspaceId) return errorResult("Note not found.");
      // Membership is re-checked for every note, personal ones included: a removed
      // member keeps no read of a workspace they no longer belong to.
      if (isTeamWorkspaceId(workspaceId) && !await getTeamWorkspaceMembership(env, workspaceId, ctx.principal.principal)) {
        return errorResult("This workspace's notes are not available to this member.");
      }
      const resource = { workspaceId: note.workspaceId, scope: note.scope, createdBy: note.createdBy, resourceId: note.id, resourceKind: "note" as const };
      if (!await canAccessKnowledgeResource(env, ctx.principal.principal, resource)) return errorResult("Note not found.");
      if (note.archivedAt) return errorResult("That note is archived.");
      const object = await filesBucket(env).get(note.r2Key);
      if (!object) return errorResult("Note body is missing.");
      const markdown = new TextDecoder("utf-8", { fatal: false }).decode(await object.arrayBuffer());
      const maxChars = parsed.data.maxChars ?? 20_000;
      const truncated = markdown.length > maxChars;
      return textResult({
        note: { ...noteSummary(note), markdown: markdown.slice(0, maxChars), truncated },
      });
    },
    {
      description: "Read one note's markdown and current version after a notes_list hit. Personal notes are readable only by their creator.",
      inputSchema: notesReadArgsSchema.shape,
      annotations: { readOnlyHint: true },
    },
  );

  registry.registerTool(
    NOTES_WRITE_TOOL,
    NOTES_WRITE_SCOPE,
    async (args, ctx): Promise<CallToolResult> => {
      const parsed = notesWriteArgsSchema.safeParse(args);
      if (!parsed.success) return errorResult(parsed.error.issues[0]?.message ?? "Invalid notes_write input.");
      if (!env.AGENT_AUDIT) return errorResult("Knowledge storage is not provisioned.");
      const refused = employeeDispatchRefusal(ctx);
      if (refused) return refused;
      const workspaceId = workspaceIdForOrg(ctx.principal.orgId);
      const note = await getNote(env, parsed.data.noteId);
      if (!note || note.workspaceId !== workspaceId || note.archivedAt) return errorResult("Note not found.");
      if (isTeamWorkspaceId(workspaceId) && !await getTeamWorkspaceMembership(env, workspaceId, ctx.principal.principal)) {
        return errorResult("This workspace's notes are not available to this member.");
      }
      const resource = { workspaceId: note.workspaceId, scope: note.scope, createdBy: note.createdBy, resourceId: note.id, resourceKind: "note" as const };
      if (!await canWriteKnowledgeResource(env, ctx.principal.principal, resource)) {
        return errorResult("You do not have permission to edit this note.");
      }
      try {
        const updated = await updateNoteMarkdown(env, note.id, {
          markdown: parsed.data.markdown,
          expectedVersion: parsed.data.expectedVersion,
          ...(parsed.data.title ? { title: parsed.data.title } : {}),
        });
        return textResult({ note: noteSummary(updated), previousVersion: parsed.data.expectedVersion });
      } catch (error) {
        // The store's own 409 is the contract: nothing was written, so the caller
        // re-reads and retries with the current version instead of guessing.
        if (error instanceof NotesConflictError) return conflictResult(note.id);
        if (error instanceof NotesStoreError) return errorResult(error.message);
        throw error;
      }
    },
    {
      description: "Replace one note's markdown with the version you last read. Available only to an employee through approved tool dispatch; include expectedVersion from notes_read, and a stale version returns a version conflict and writes nothing.",
      inputSchema: notesWriteArgsSchema.shape,
      annotations: { readOnlyHint: false },
    },
  );
}
