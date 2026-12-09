import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleFiles } from "../src/files/files-routes.js";
import { insertFileRecord } from "../src/files/files-store.js";
import { handleNotes } from "../src/notes/notes-routes.js";
import { createNote } from "../src/notes/notes-store.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const state = vi.hoisted(() => ({ userId: "owner@example.test", restricted: false }));

vi.mock("../src/request-auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/request-auth.js")>()),
  isAuthorizedRequest: async () => true,
  resolveUserId: async () => state.userId,
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
  requireSameOriginBrowserMutation: () => null,
}));
vi.mock("../src/team-member-auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/team-member-auth.js")>()),
  isRestrictedTeamMember: async () => state.restricted,
}));

async function setup() {
  const { database, sqlite } = customAgentD1();
  const objects = new Map<string, Uint8Array>();
  const env = {
    AGENT_AUDIT: database,
    BETTER_AUTH_SECRET: "x".repeat(32),
    INGEST_QUEUE: { send: async () => {} },
    FILES: {
      put: async (key: string, bytes: ArrayBuffer | Uint8Array) => { objects.set(key, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); return {}; },
      get: async (key: string) => {
        const bytes = objects.get(key);
        return bytes ? { size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer } : null;
      },
      delete: async (key: string) => { objects.delete(key); },
    },
  } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Knowledge" }, 1);
  const r2Key = `files/${workspace.workspaceId}/personal/created/seed`;
  objects.set(r2Key, new TextEncoder().encode("body"));
  const file = await insertFileRecord(env, {
    workspaceId: workspace.workspaceId, scope: "personal", name: "brief.md", mime: "text/markdown", size: 4,
    r2Key, sha256: "a".repeat(64), createdBy: OWNER, ingestionState: "done",
  });
  const note = await createNote(env, { workspaceId: workspace.workspaceId, scope: "personal", title: "Plan", markdown: "body", createdBy: OWNER });
  return { env, sqlite, workspaceId: workspace.workspaceId, fileId: file.id, noteId: note.id };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

type Kind = "file" | "note";

const copyTarget = (ctx: Ctx, kind: Kind, workspaceHeader: string | null) => kind === "file"
  ? { handle: handleFiles, request: () => request(`/api/files/${ctx.fileId}/copy-to-workspace`, workspaceHeader), table: "files" as const }
  : { handle: handleNotes, request: () => request(`/api/notes/${ctx.noteId}/copy-to-workspace`, workspaceHeader), table: "notes" as const };

const request = (path: string, workspaceHeader: string | null) =>
  new Request(`https://shiba.test${path}`, { method: "POST", headers: workspaceHeader ? { "X-Shiba-Workspace": workspaceHeader } : {} });

const count = (ctx: Ctx, table: "files" | "notes") => (ctx.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("copy to workspace through the real workspace resolver", () => {
  beforeEach(() => { state.userId = OWNER; state.restricted = false; });

  it.each(["file", "note"] as const)("answers a removed member's %s copy with 404 and copies nothing", async (kind) => {
    const ctx = await setup();
    ctx.sqlite.prepare(`UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?`).run(ctx.workspaceId, OWNER);
    const target = copyTarget(ctx, kind, ctx.workspaceId);
    const before = count(ctx, target.table);
    const response = await target.handle(target.request(), ctx.env);
    expect(response?.status).toBe(404);
    expect(await response?.json()).toEqual({ error: "Workspace access is unavailable." });
    expect(count(ctx, target.table)).toBe(before);
  });

  it.each(["file", "note"] as const)("answers a team member with no workspace selected on a %s copy with 403 and copies nothing", async (kind) => {
    state.restricted = true;
    const ctx = await setup();
    const target = copyTarget(ctx, kind, null);
    const before = count(ctx, target.table);
    const response = await target.handle(target.request(), ctx.env);
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ error: "Select an active team workspace." });
    expect(count(ctx, target.table)).toBe(before);
  });

  it.each(["file", "note"] as const)("lets an active member's %s copy past the resolver", async (kind) => {
    const ctx = await setup();
    const target = copyTarget(ctx, kind, ctx.workspaceId);
    const response = await target.handle(target.request(), ctx.env);
    expect(response?.status).toBe(201);
  });
});
