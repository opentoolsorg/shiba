import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { archiveNote, createNote } from "../src/notes/notes-store.js";
import { handleNotes } from "../src/notes/notes-routes.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const CREATOR = "creator@example.test";
const MEMBER = "member@example.test";
const state = vi.hoisted(() => ({ userId: "creator@example.test", workspaceId: "" }));

vi.mock("../src/request-auth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/request-auth.js")>();
  return {
    ...actual,
    resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
  };
});
vi.mock("../src/org-request-auth.js", () => ({
  resolveOrgForApiRequest: async () => ({
    workspace: { workspaceId: state.workspaceId, userId: state.userId, role: "member", version: 1, joinedAt: 1 },
  }),
}));

function makeEnv() {
  const { database, sqlite } = customAgentD1();
  const objects = new Map<string, Uint8Array>();
  const send = vi.fn(async () => undefined);
  const env = {
    AGENT_AUDIT: database,
    INGEST_QUEUE: { send },
    FILES: {
      put: async (key: string, bytes: Uint8Array) => { objects.set(key, bytes); return {}; },
      get: async (key: string) => {
        const bytes = objects.get(key);
        return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
      },
    },
  } as unknown as Env;
  return { env, sqlite, send };
}

function restoreRequest(noteId: string, sameOrigin = true) {
  return new Request(`https://shiba.test/api/notes/${noteId}/restore`, {
    method: "POST",
    ...(sameOrigin ? { headers: { Origin: "https://shiba.test" } } : {}),
  });
}

describe("archived notes", () => {
  beforeEach(() => { state.userId = CREATOR; state.workspaceId = ""; });

  it("lists only archived notes visible in the requested scope", async () => {
    const { env } = makeEnv();
    state.workspaceId = "ws_notes";
    const active = await createNote(env, {
      workspaceId: "ws_notes", scope: "personal", title: "Active", markdown: "active", createdBy: CREATOR,
    });
    const archived = await createNote(env, {
      workspaceId: "ws_notes", scope: "personal", title: "Archived", markdown: "archived", createdBy: CREATOR,
    });
    const otherViewer = await createNote(env, {
      workspaceId: "ws_notes", scope: "personal", title: "Someone else", markdown: "hidden", createdBy: MEMBER,
    });
    await archiveNote(env, archived.id);
    await archiveNote(env, otherViewer.id);

    const response = await handleNotes(new Request("https://shiba.test/api/notes/archived?scope=personal"), env);
    expect(response?.status).toBe(200);
    const body = await response?.json() as { notes: { id: string; title: string; archivedAt?: number | null }[] };
    expect(body.notes.map((note) => note.id)).toEqual([archived.id]);
    expect(body.notes[0]).toMatchObject({ title: "Archived" });
    expect(body.notes[0]?.archivedAt).toEqual(expect.any(Number));
    expect(body.notes.some((note) => note.id === active.id)).toBe(false);
  });

  it("requires a same-origin browser request before restoring", async () => {
    const { env } = makeEnv();
    state.workspaceId = "ws_notes";
    const note = await createNote(env, {
      workspaceId: "ws_notes", scope: "personal", title: "Archived", markdown: "archived", createdBy: CREATOR,
    });
    await archiveNote(env, note.id);

    const crossSite = await handleNotes(restoreRequest(note.id, false), env);
    expect(crossSite?.status).toBe(403);
    expect((await handleNotes(new Request(`https://shiba.test/api/notes/${note.id}`), env))?.status).toBe(404);

    const restored = await handleNotes(restoreRequest(note.id), env);
    expect(restored?.status).toBe(200);
    const body = await restored?.json() as { note: { archivedAt?: number | null; ingestion?: { state?: string } }; jobId?: string };
    expect(body.note.archivedAt).toBeNull();
    expect(body.note.ingestion?.state).toBe("pending");
    expect(body.jobId).toEqual(expect.any(String));
    expect((await handleNotes(new Request(`https://shiba.test/api/notes/${note.id}`), env))?.status).toBe(200);
  });

  it("hides another user's personal archived note instead of revealing restore authority", async () => {
    const { env } = makeEnv();
    state.workspaceId = "ws_notes";
    const note = await createNote(env, {
      workspaceId: "ws_notes", scope: "personal", title: "Private", markdown: "private", createdBy: CREATOR,
    });
    await archiveNote(env, note.id);
    state.userId = MEMBER;
    expect((await handleNotes(restoreRequest(note.id), env))?.status).toBe(404);
  });

  it("lets a creator or workspace owner restore a shared note but not another member", async () => {
    const { env, sqlite } = makeEnv();
    const workspace = await createTeamWorkspace(env, OWNER, { name: "Knowledge" }, 1);
    state.workspaceId = workspace.workspaceId;
    for (const [userId, joinedAt] of [[CREATOR, 2], [MEMBER, 3]] as const) {
      sqlite.prepare(`INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at)
        VALUES('self-hosted',?,?, 'member','active',1,?)`).run(workspace.workspaceId, userId, joinedAt);
    }
    const creatorNote = await createNote(env, {
      workspaceId: workspace.workspaceId, scope: "workspace", title: "Creator note", markdown: "shared", createdBy: CREATOR,
    });
    await archiveNote(env, creatorNote.id);

    state.userId = MEMBER;
    expect((await handleNotes(restoreRequest(creatorNote.id), env))?.status).toBe(403);
    state.userId = CREATOR;
    expect((await handleNotes(restoreRequest(creatorNote.id), env))?.status).toBe(200);

    const ownerNote = await createNote(env, {
      workspaceId: workspace.workspaceId, scope: "workspace", title: "Owner restore", markdown: "shared", createdBy: CREATOR,
    });
    await archiveNote(env, ownerNote.id);
    state.userId = OWNER;
    expect((await handleNotes(restoreRequest(ownerNote.id), env))?.status).toBe(200);
  });

  it("reuses an unfinished ingestion job when restoring", async () => {
    const { env, send } = makeEnv();
    state.workspaceId = "ws_notes";
    const note = await createNote(env, {
      workspaceId: "ws_notes", scope: "personal", title: "Interrupted", markdown: "archived", createdBy: CREATOR,
    });
    await archiveNote(env, note.id);
    await env.AGENT_AUDIT.prepare(
      `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
       VALUES ('ingest_existing','note',?,?,?,?,'failed',0,0)`,
    ).bind(note.id, note.workspaceId, note.sha256, note.version).run();

    const restored = await handleNotes(restoreRequest(note.id), env);
    expect(restored?.status).toBe(200);
    const body = await restored?.json() as { jobId?: string };
    expect(body.jobId).toBe("ingest_existing");
    expect(send).toHaveBeenCalledTimes(1);
    const job = await env.AGENT_AUDIT.prepare(`SELECT state FROM ingestion_jobs WHERE id='ingest_existing'`).first();
    expect(job).toMatchObject({ state: "pending" });
  });

  it("does not restore an active note", async () => {
    const { env } = makeEnv();
    state.workspaceId = "ws_notes";
    const note = await createNote(env, {
      workspaceId: "ws_notes", scope: "personal", title: "Active", markdown: "active", createdBy: CREATOR,
    });
    expect((await handleNotes(restoreRequest(note.id), env))?.status).toBe(404);
  });
});
