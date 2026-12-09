import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleFiles } from "../src/files/files-routes.js";
import { getFile, insertFileRecord, updateTextFileContent } from "../src/files/files-store.js";
import { handleNotes } from "../src/notes/notes-routes.js";
import { createNote, getNote, updateNoteMarkdown } from "../src/notes/notes-store.js";
import { createTeamWorkspace } from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const PEER = "peer@example.test";
const OUTSIDER = "outsider@example.test";
const state = vi.hoisted(() => ({ userId: "owner@example.test", workspaceId: "" }));

vi.mock("../src/request-auth.js", () => ({
  resolveRequestIdentity: async () => ({ authorized: true, userId: state.userId }),
  requireSameOriginBrowserMutation: () => null,
}));
vi.mock("../src/org-request-auth.js", () => ({
  resolveOrgForApiRequest: async () => ({
    workspace: { workspaceId: state.workspaceId, userId: state.userId, role: "member", version: 1, joinedAt: 1 },
  }),
}));

const enc = (text: string) => new TextEncoder().encode(text);

const control = { failQueue: false, beforeFailure: null as null | (() => void), rateLimit: null as null | { limit: (input: { key: string }) => Promise<{ success: boolean }> } };

async function setup(options: { maxUploadBytes?: string } = {}) {
  const { database, sqlite } = customAgentD1();
  const objects = new Map<string, Uint8Array>();
  const queued: unknown[] = [];
  const env = {
    AGENT_AUDIT: database,
    INGEST_QUEUE: { send: async (message: unknown) => { if (control.failQueue) { control.beforeFailure?.(); throw new Error("queue down"); } queued.push(message); } },
    ...(control.rateLimit ? { UPLOAD_RATE_LIMIT: control.rateLimit } : {}),
    ...(options.maxUploadBytes ? { FILES_MAX_UPLOAD_BYTES: options.maxUploadBytes } : {}),
    FILES: {
      put: async (key: string, bytes: ArrayBuffer | Uint8Array) => {
        objects.set(key, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        return {};
      },
      get: async (key: string) => {
        const bytes = objects.get(key);
        return bytes ? { size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer } : null;
      },
      delete: async (key: string) => { objects.delete(key); },
    },
  } as unknown as Env;
  const workspace = await createTeamWorkspace(env, OWNER, { name: "Knowledge" }, 1);
  const other = await createTeamWorkspace(env, OUTSIDER, { name: "Elsewhere" }, 2);
  sqlite.prepare(`INSERT INTO team_workspace_memberships(tenant_id,workspace_id,user_id,role,status,version,joined_at)
    VALUES('self-hosted',?,?, 'member','active',1,3)`).run(workspace.workspaceId, PEER);
  state.workspaceId = workspace.workspaceId;
  return { env, sqlite, objects, queued, workspaceId: workspace.workspaceId, otherWorkspaceId: other.workspaceId };
}

async function personalFile(ctx: Awaited<ReturnType<typeof setup>>, content = "original body", name = "brief.md") {
  const r2Key = `files/${ctx.workspaceId}/personal/created/seed-${Math.random().toString(16).slice(2)}`;
  const bytes = enc(content);
  ctx.objects.set(r2Key, bytes);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return insertFileRecord(ctx.env, {
    workspaceId: ctx.workspaceId, scope: "personal", name, mime: "text/markdown", size: bytes.byteLength,
    r2Key, sha256, createdBy: OWNER, ingestionState: "done",
  });
}

const post = (path: string) => new Request(`https://shiba.test${path}`, { method: "POST" });
const rows = (ctx: Awaited<ReturnType<typeof setup>>, table: "files" | "notes") =>
  (ctx.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("copy a personal file into the workspace", () => {
  beforeEach(() => { state.userId = OWNER; control.failQueue = false; control.beforeFailure = null; control.rateLimit = null; });

  it("creates an independent workspace copy with the same name and leaves the original personal", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    const response = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(response?.status).toBe(201);
    const { file: copy } = await response!.json() as { file: Awaited<ReturnType<typeof getFile>> & object };
    expect(copy).toMatchObject({
      scope: "workspace", workspaceId: ctx.workspaceId, name: "brief.md", mime: "text/markdown",
      size: original.size, folderId: null, createdBy: OWNER, version: 1, archivedAt: null,
    });
    expect(copy.id).not.toBe(original.id);
    expect(copy).not.toHaveProperty("r2Key");
    const stillPersonal = await getFile(ctx.env, original.id);
    expect(stillPersonal).toMatchObject({ scope: "personal", name: "brief.md", archivedAt: null });
    const keys = ctx.sqlite.prepare(`SELECT id, r2_key FROM files`).all() as Array<{ id: string; r2_key: string }>;
    const originalKey = keys.find((row) => row.id === original.id)!.r2_key;
    const copyKey = keys.find((row) => row.id === copy.id)!.r2_key;
    expect(copyKey).not.toBe(originalKey);
    expect(copyKey.startsWith(`files/${ctx.workspaceId}/workspace/`)).toBe(true);
    expect(new TextDecoder().decode(ctx.objects.get(copyKey))).toBe("original body");
    expect(ctx.queued).toHaveLength(1);
  });

  it("keeps the copy unchanged when the original changes or is archived", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    const { file: copy } = await (await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))!.json() as { file: { id: string } };
    await updateTextFileContent(ctx.env, original.id, { content: "edited later", expectedVersion: 1 });
    ctx.sqlite.prepare(`UPDATE files SET name='renamed.md', archived_at=1 WHERE id=?`).run(original.id);
    const stored = ctx.sqlite.prepare(`SELECT r2_key, name, version, sha256, archived_at FROM files WHERE id=?`).get(copy.id) as { r2_key: string; name: string; version: number; sha256: string; archived_at: number | null };
    expect(stored).toMatchObject({ name: "brief.md", version: 1, archived_at: null });
    expect(new TextDecoder().decode(ctx.objects.get(stored.r2_key))).toBe("original body");
  });

  it("lets a peer member see the copy in the workspace listing but not copy the owner's personal file", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    state.userId = PEER;
    const listing = await handleFiles(new Request("https://shiba.test/api/files?scope=workspace"), ctx.env);
    const body = await listing!.json() as { files: Array<{ name: string }> };
    expect(body.files.map((file) => file.name)).toEqual(["brief.md"]);
    const before = rows(ctx, "files");
    const refused = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(refused?.status).toBe(404);
    expect(rows(ctx, "files")).toBe(before);
  });

  it("refuses a caller who is no longer an active member", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    ctx.sqlite.prepare(`UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?`).run(ctx.workspaceId, OWNER);
    const before = rows(ctx, "files");
    expect((await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(403);
    expect(rows(ctx, "files")).toBe(before);
  });

  it("refuses a caller acting from another workspace", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    state.workspaceId = ctx.otherWorkspaceId;
    state.userId = OUTSIDER;
    const before = rows(ctx, "files");
    expect((await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(404);
    state.userId = OWNER;
    expect((await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(404);
    expect(rows(ctx, "files")).toBe(before);
  });

  it("refuses items that are already shared, archived or too large", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    const { file: copy } = await (await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))!.json() as { file: { id: string } };
    expect((await handleFiles(post(`/api/files/${copy.id}/copy-to-workspace`), ctx.env))?.status).toBe(409);
    ctx.sqlite.prepare(`UPDATE files SET archived_at=1 WHERE id=?`).run(original.id);
    expect((await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(404);
    const small = await setup({ maxUploadBytes: "4" });
    const big = await personalFile(small);
    small.sqlite.prepare(`UPDATE files SET size=1 WHERE id=?`).run(big.id);
    expect((await handleFiles(post(`/api/files/${big.id}/copy-to-workspace`), small.env))?.status).toBe(413);
    expect(rows(small, "files")).toBe(1);
  });

  it("only accepts POST", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    expect((await handleFiles(new Request(`https://shiba.test/api/files/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(405);
  });
});

describe("copy a personal note into the workspace", () => {
  beforeEach(() => { state.userId = OWNER; control.failQueue = false; control.beforeFailure = null; control.rateLimit = null; });

  it("creates an independent workspace note with the same title and body", async () => {
    const ctx = await setup();
    const original = await createNote(ctx.env, { workspaceId: ctx.workspaceId, scope: "personal", title: "Standup", markdown: "- decided", createdBy: OWNER });
    const response = await handleNotes(post(`/api/notes/${original.id}/copy-to-workspace`), ctx.env);
    expect(response?.status).toBe(201);
    const { note: copy } = await response!.json() as { note: { id: string; scope: string; title: string; createdBy: string; workspaceId: string } };
    expect(copy).toMatchObject({ scope: "workspace", title: "Standup", createdBy: OWNER, workspaceId: ctx.workspaceId });
    expect(copy).not.toHaveProperty("r2Key");
    expect(copy.id).not.toBe(original.id);
    const stored = await getNote(ctx.env, copy.id);
    expect(stored!.r2Key).not.toBe(original.r2Key);
    expect(new TextDecoder().decode(ctx.objects.get(stored!.r2Key))).toBe("- decided");
    expect(await getNote(ctx.env, original.id)).toMatchObject({ scope: "personal", title: "Standup", archivedAt: null });

    await updateNoteMarkdown(ctx.env, original.id, { markdown: "changed", expectedVersion: 1, title: "Renamed" });
    const after = await getNote(ctx.env, copy.id);
    expect(after).toMatchObject({ title: "Standup", version: 1 });
    expect(new TextDecoder().decode(ctx.objects.get(after!.r2Key))).toBe("- decided");
    expect(ctx.queued).toHaveLength(1);
  });

  it("refuses non-owners, removed members, other workspaces and shared notes", async () => {
    const ctx = await setup();
    const original = await createNote(ctx.env, { workspaceId: ctx.workspaceId, scope: "personal", title: "Private", markdown: "x", createdBy: OWNER });
    const before = rows(ctx, "notes");
    state.userId = PEER;
    expect((await handleNotes(post(`/api/notes/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(404);
    state.workspaceId = ctx.otherWorkspaceId;
    state.userId = OUTSIDER;
    expect((await handleNotes(post(`/api/notes/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(404);
    state.workspaceId = ctx.workspaceId;
    state.userId = OWNER;
    const shared = await createNote(ctx.env, { workspaceId: ctx.workspaceId, scope: "workspace", title: "Shared", markdown: "x", createdBy: OWNER });
    expect((await handleNotes(post(`/api/notes/${shared.id}/copy-to-workspace`), ctx.env))?.status).toBe(409);
    ctx.sqlite.prepare(`UPDATE team_workspace_memberships SET status='removed' WHERE workspace_id=? AND user_id=?`).run(ctx.workspaceId, OWNER);
    expect((await handleNotes(post(`/api/notes/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(403);
    expect(rows(ctx, "notes")).toBe(before + 1);
  });
});

describe("repeated and failing copies", () => {
  beforeEach(() => { state.userId = OWNER; control.failQueue = false; control.beforeFailure = null; control.rateLimit = null; });

  it("returns the existing file copy for repeated and concurrent requests", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    const responses = await Promise.all([1, 2, 3].map(() => handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env)));
    const bodies = await Promise.all(responses.map((response) => response!.json() as Promise<{ file: { id: string } }>));
    expect(new Set(bodies.map((body) => body.file.id)).size).toBe(1);
    expect(responses.filter((response) => response!.status === 201)).toHaveLength(1);
    expect(responses.every((response) => [200, 201].includes(response!.status))).toBe(true);
    const again = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(again?.status).toBe(200);
    expect(rows(ctx, "files")).toBe(2);
    expect(ctx.queued).toHaveLength(1);
  });

  it("copies a changed source again, and refuses while only an archived copy exists", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    const first = await (await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))!.json() as { file: { id: string } };
    ctx.sqlite.prepare(`UPDATE files SET archived_at=1 WHERE id=?`).run(first.file.id);
    expect((await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))?.status).toBe(409);
    await updateTextFileContent(ctx.env, original.id, { content: "edited later", expectedVersion: 1 });
    const second = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(second?.status).toBe(201);
    expect(((await second!.json()) as { file: { id: string } }).file.id).not.toBe(first.file.id);
  });

  it("keeps the copy when queueing fails and converges on retry without a duplicate", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    control.failQueue = true;
    const failed = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(failed?.status).toBe(201);
    const { file: copy } = await failed!.json() as { file: { id: string; ingestion: { state: string } } };
    expect(copy.ingestion.state).toBe("failed");
    expect(rows(ctx, "files")).toBe(2);
    control.failQueue = false;
    const retried = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(retried?.status).toBe(200);
    const { file: again } = await retried!.json() as { file: { id: string; ingestion: { state: string } } };
    expect(again.id).toBe(copy.id);
    expect(again.ingestion.state).toBe("pending");
    expect(rows(ctx, "files")).toBe(2);
    expect(ctx.queued).toHaveLength(1);
  });

  it("returns the existing note copy for repeated and concurrent requests and recovers from a queue failure", async () => {
    const ctx = await setup();
    const original = await createNote(ctx.env, { workspaceId: ctx.workspaceId, scope: "personal", title: "Standup", markdown: "- decided", createdBy: OWNER });
    control.failQueue = true;
    const failed = await handleNotes(post(`/api/notes/${original.id}/copy-to-workspace`), ctx.env);
    expect(failed?.status).toBe(201);
    const first = await failed!.json() as { note: { id: string; ingestion: { state: string } } };
    expect(first.note.ingestion.state).toBe("failed");
    control.failQueue = false;
    const responses = await Promise.all([1, 2, 3].map(() => handleNotes(post(`/api/notes/${original.id}/copy-to-workspace`), ctx.env)));
    const bodies = await Promise.all(responses.map((response) => response!.json() as Promise<{ note: { id: string } }>));
    expect(new Set(bodies.map((body) => body.note.id))).toEqual(new Set([first.note.id]));
    expect(responses.every((response) => response!.status === 200)).toBe(true);
    expect(rows(ctx, "notes")).toBe(2);
    expect(ctx.queued).toHaveLength(1);
  });

  it("spends the rate limit only for authorized copies, on both routes", async () => {
    const ctx = await setup();
    const spent: string[] = [];
    control.rateLimit = { limit: async ({ key }) => { spent.push(key); return { success: true }; } };
    const limited = await setup();
    const file = await personalFile(limited);
    const note = await createNote(limited.env, { workspaceId: limited.workspaceId, scope: "personal", title: "Standup", markdown: "x", createdBy: OWNER });
    state.userId = PEER;
    await handleFiles(post(`/api/files/${file.id}/copy-to-workspace`), limited.env);
    await handleNotes(post(`/api/notes/${note.id}/copy-to-workspace`), limited.env);
    expect(spent).toEqual([]);
    state.userId = OWNER;
    await handleFiles(post(`/api/files/${file.id}/copy-to-workspace`), limited.env);
    await handleNotes(post(`/api/notes/${note.id}/copy-to-workspace`), limited.env);
    expect(spent).toEqual([OWNER, OWNER]);
    void ctx;
    control.rateLimit = { limit: async () => ({ success: false }) };
    const blocked = await setup();
    const other = await personalFile(blocked);
    expect((await handleFiles(post(`/api/files/${other.id}/copy-to-workspace`), blocked.env))?.status).toBe(429);
    expect(rows(blocked, "files")).toBe(1);
  });

  it("copies into the caller's own non-team workspace only", async () => {
    const ctx = await setup();
    const r2Key = "files/self-hosted/personal/created/seed";
    ctx.objects.set(r2Key, enc("hello"));
    const local = await insertFileRecord(ctx.env, {
      workspaceId: "self-hosted", scope: "personal", name: "local.md", mime: "text/markdown", size: 5, r2Key, sha256: "x", createdBy: OWNER, ingestionState: "done",
    });
    state.workspaceId = "self-hosted";
    const copied = await handleFiles(post(`/api/files/${local.id}/copy-to-workspace`), ctx.env);
    expect(copied?.status).toBe(201);
    expect((await copied!.json() as { file: { workspaceId: string } }).file.workspaceId).toBe("self-hosted");
    state.workspaceId = ctx.workspaceId;
    expect((await handleFiles(post(`/api/files/${local.id}/copy-to-workspace`), ctx.env))?.status).toBe(404);
    state.workspaceId = "self-hosted";
    state.userId = PEER;
    expect((await handleFiles(post(`/api/files/${local.id}/copy-to-workspace`), ctx.env))?.status).toBe(404);
  });

  it("re-queues a repeat copy of an edited, pending copy with the copy's current object and version", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    const { file: copy } = await (await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env))!.json() as { file: { id: string } };
    const edited = await updateTextFileContent(ctx.env, copy.id, { content: "edited copy", expectedVersion: 1 });
    const repeat = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(repeat?.status).toBe(200);
    const message = (ctx.queued.at(-1) as { body: { sourceId: string; r2Key: string; version: number; sha256: string } }).body;
    expect(message).toMatchObject({ sourceId: copy.id, r2Key: edited.r2Key, version: 2, sha256: edited.file.sha256 });
    expect(new TextDecoder().decode(ctx.objects.get(message.r2Key))).toBe("edited copy");
  });

  it("does not let a losing dispatch failure overwrite a job that already finished", async () => {
    const ctx = await setup();
    const original = await personalFile(ctx);
    control.failQueue = true;
    control.beforeFailure = () => {
      ctx.sqlite.prepare(`UPDATE files SET ingestion_state='done' WHERE scope='workspace'`).run();
      ctx.sqlite.prepare(`UPDATE ingestion_jobs SET state='done'`).run();
    };
    const response = await handleFiles(post(`/api/files/${original.id}/copy-to-workspace`), ctx.env);
    expect(response?.status).toBe(201);
    expect(((await response!.json()) as { file: { ingestion: { state: string } } }).file.ingestion.state).toBe("done");
    expect((ctx.sqlite.prepare(`SELECT state FROM ingestion_jobs`).get() as { state: string }).state).toBe("done");
  });
});
