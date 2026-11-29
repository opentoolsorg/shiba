import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleFiles } from "../src/files/files-routes.js";
import { createFolder, insertFileRecord } from "../src/files/files-store.js";
import {
  acceptTeamWorkspaceInvitation,
  createTeamWorkspace,
  createTeamWorkspaceInvitation,
} from "../src/team-workspaces-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
const MEMBER = "member@example.test";

function request(path: string, workspaceId: string, userId: string, method = "GET") {
  return new Request(`https://shiba.test${path}`, {
    method,
    headers: {
      "CF-Access-Authenticated-User-Email": userId,
      "X-Shiba-Workspace": workspaceId,
      ...(method === "GET" ? {} : { Origin: "https://shiba.test" }),
    },
  });
}

describe("file archive restore routes", () => {
  it("lists workspace archives to members, keeps another member's restore forbidden, and restores placement for an owner", async () => {
    const { database, sqlite } = customAgentD1();
    try {
      const sent: unknown[] = [];
      const env = {
        AGENT_AUDIT: database,
        REQUIRE_ACCESS: true,
        INGEST_QUEUE: { send: vi.fn(async (message: unknown) => { sent.push(message); }) },
      } as unknown as Env;
      const workspace = await createTeamWorkspace(env, OWNER, { name: "Knowledge" }, 1);
      const invitation = await createTeamWorkspaceInvitation(env, workspace.workspaceId, OWNER, { email: MEMBER, role: "member" }, 2);
      await acceptTeamWorkspaceInvitation(env, MEMBER, invitation.token, 3);
      const folder = await createFolder(env, {
        workspaceId: workspace.workspaceId, scope: "workspace", name: "Shared Docs", createdBy: OWNER,
      });
      const record = await insertFileRecord(env, {
        workspaceId: workspace.workspaceId, scope: "workspace", folderId: folder.id, name: "roadmap.md", mime: "text/markdown",
        size: 24, r2Key: "roadmap", sha256: "c".repeat(64), createdBy: OWNER,
      });
      const memberRecord = await insertFileRecord(env, {
        workspaceId: workspace.workspaceId, scope: "workspace", name: "member-notes.md", mime: "text/markdown",
        size: 18, r2Key: "member-notes", sha256: "d".repeat(64), createdBy: MEMBER,
      });
      const archive = await handleFiles(request(`/api/files/${record.id}`, workspace.workspaceId, OWNER, "DELETE"), env);
      expect(archive?.status).toBe(200);
      const archiveBody = await archive?.json() as { file: { archivedAt: number | null } };
      expect(archiveBody.file.archivedAt).toEqual(expect.any(Number));
      const activeBeforeRestore = await handleFiles(request(`/api/files?scope=workspace&folderId=${encodeURIComponent(folder.id)}`, workspace.workspaceId, MEMBER), env);
      const activeBeforeRestoreBody = await activeBeforeRestore?.json() as { files: unknown[] };
      expect(activeBeforeRestoreBody.files).toEqual([]);

      const archived = await handleFiles(request(`/api/files?scope=workspace&archived=1`, workspace.workspaceId, MEMBER), env);
      expect(archived?.status).toBe(200);
      const archivedBody = await archived?.json() as { files: Array<{ id: string; folderId: string | null; archivedAt: number | null }> };
      expect(archivedBody.files).toMatchObject([{ id: record.id, folderId: folder.id, archivedAt: expect.any(Number) }]);

      const memberRestore = await handleFiles(request(`/api/files/${record.id}/restore`, workspace.workspaceId, MEMBER, "POST"), env);
      expect(memberRestore?.status).toBe(403);

      const memberArchive = await handleFiles(request(`/api/files/${memberRecord.id}`, workspace.workspaceId, MEMBER, "DELETE"), env);
      expect(memberArchive?.status).toBe(200);
      const memberOwnRestore = await handleFiles(request(`/api/files/${memberRecord.id}/restore`, workspace.workspaceId, MEMBER, "POST"), env);
      expect(memberOwnRestore?.status).toBe(200);
      const memberRestoreBody = await memberOwnRestore?.json() as { file: { id: string; folderId: string | null; archivedAt: number | null } };
      expect(memberRestoreBody.file).toMatchObject({ id: memberRecord.id, folderId: null, archivedAt: null });

      const ownerRestore = await handleFiles(request(`/api/files/${record.id}/restore`, workspace.workspaceId, OWNER, "POST"), env);
      expect(ownerRestore?.status).toBe(200);
      const restoredBody = await ownerRestore?.json() as { file: { id: string; folderId: string | null; archivedAt: number | null } };
      expect(restoredBody.file).toMatchObject({ id: record.id, folderId: folder.id, archivedAt: null });

      const folderFiles = await handleFiles(request(`/api/files?scope=workspace&folderId=${encodeURIComponent(folder.id)}`, workspace.workspaceId, MEMBER), env);
      expect(folderFiles?.status).toBe(200);
      const folderBody = await folderFiles?.json() as { files: Array<{ id: string }> };
      expect(folderBody.files.map((file) => file.id)).toEqual([record.id]);
    } finally {
      sqlite.close();
    }
  });
  it("filters archived folders server-side and paginates only visible files", async () => {
    const { database, sqlite } = customAgentD1();
    try {
      const env = { AGENT_AUDIT: database, REQUIRE_ACCESS: true } as unknown as Env;
      const workspace = await createTeamWorkspace(env, OWNER, { name: "Knowledge" }, 1);
      const invitation = await createTeamWorkspaceInvitation(
        env,
        workspace.workspaceId,
        OWNER,
        { email: MEMBER, role: "member" },
        2,
      );
      await acceptTeamWorkspaceInvitation(env, MEMBER, invitation.token, 3);
      const firstFolder = await createFolder(env, {
        workspaceId: workspace.workspaceId,
        scope: "workspace",
        name: "One",
        createdBy: OWNER,
      });
      const secondFolder = await createFolder(env, {
        workspaceId: workspace.workspaceId,
        scope: "workspace",
        name: "Two",
        createdBy: OWNER,
      });
      const archivedIds: string[] = [];
      for (const [index, folderId] of [firstFolder.id, secondFolder.id, firstFolder.id].entries()) {
        const record = await insertFileRecord(env, {
          workspaceId: workspace.workspaceId,
          scope: "workspace",
          folderId,
          name: `archive-${index}.md`,
          mime: "text/markdown",
          size: 10,
          r2Key: `archive-${index}`,
          sha256: `${index}`.repeat(64),
          createdBy: OWNER,
        });
        archivedIds.push(record.id);
        await database
          .prepare(`UPDATE files SET archived_at=? WHERE id=?`)
          .bind(100 + index, record.id)
          .run();
      }
      const visiblePersonal = await insertFileRecord(env, {
        workspaceId: workspace.workspaceId, scope: "personal", folderId: null, name: "visible.md", mime: "text/markdown",
        size: 10, r2Key: "visible", sha256: "a".repeat(64), createdBy: MEMBER,
      });
      const hiddenPersonal = await insertFileRecord(env, {
        workspaceId: workspace.workspaceId, scope: "personal", folderId: null, name: "hidden.md", mime: "text/markdown",
        size: 10, r2Key: "hidden", sha256: "f".repeat(64), createdBy: OWNER,
      });
      await database.prepare(`UPDATE files SET archived_at=199 WHERE id=?`).bind(visiblePersonal.id).run();
      await database.prepare(`UPDATE files SET archived_at=200 WHERE id=?`).bind(hiddenPersonal.id).run();

      const path = `/api/files?scope=workspace&archived=1&folderId=${encodeURIComponent(firstFolder.id)}&limit=1`;
      const first = await handleFiles(request(path, workspace.workspaceId, MEMBER), env);
      expect(first?.status).toBe(200);
      const firstPage = (await first?.json()) as {
        files: Array<{ id: string; folderId: string | null }>;
        hasMore: boolean;
        nextCursor: string | null;
      };
      expect(firstPage.files).toHaveLength(1);
      expect(firstPage.files[0]).toMatchObject({ id: archivedIds[2], folderId: firstFolder.id });
      expect(firstPage.hasMore).toBe(true);
      expect(firstPage.nextCursor).toEqual(expect.any(String));
      if (!firstPage.nextCursor) throw new Error("Expected a first-page cursor.");

      const second = await handleFiles(
        request(
          `${path}&cursor=${encodeURIComponent(firstPage.nextCursor)}`,
          workspace.workspaceId,
          MEMBER,
        ),
        env,
      );
      expect(second?.status).toBe(200);
      const secondPage = (await second?.json()) as {
        files: Array<{ id: string; folderId: string | null }>;
        hasMore: boolean;
        nextCursor: string | null;
      };
      expect(secondPage.files).toMatchObject([{ id: archivedIds[0], folderId: firstFolder.id }]);
      expect(secondPage.hasMore).toBe(false);
      expect(secondPage.nextCursor).toBeNull();
      expect(archivedIds[1]).not.toBe(secondPage.files[0]?.id);

      const personal = await handleFiles(
        request(`/api/files?scope=personal&archived=1&limit=1`, workspace.workspaceId, MEMBER),
        env,
      );
      const personalPage = await personal?.json() as { files: Array<{ id: string }>; hasMore: boolean };
      expect(personalPage.files.map((file) => file.id)).toEqual([visiblePersonal.id]);
      expect(personalPage.hasMore).toBe(false);

      for (const bad of ["limit=0", "limit=201", "cursor=not-a-cursor"]) {
        const response = await handleFiles(
          request(`/api/files?scope=workspace&archived=1&${bad}`, workspace.workspaceId, MEMBER),
          env,
        );
        expect(response?.status).toBe(400);
      }
    } finally {
      sqlite.close();
    }
  });

  it("restarts archive-interrupted indexing once and keeps concurrent restores atomic", async () => {
    const { database, sqlite } = customAgentD1();
    try {
      const sent: unknown[] = [];
      const env = {
        AGENT_AUDIT: database,
        REQUIRE_ACCESS: true,
        INGEST_QUEUE: {
          send: vi.fn(async (message: unknown) => {
            sent.push(message);
          }),
        },
      } as unknown as Env;
      const workspace = await createTeamWorkspace(env, OWNER, { name: "Knowledge" }, 1);
      const record = await insertFileRecord(env, {
        workspaceId: workspace.workspaceId,
        scope: "personal",
        name: "pending.md",
        mime: "text/markdown",
        size: 12,
        r2Key: "pending",
        sha256: "e".repeat(64),
        createdBy: OWNER,
      });
      await database
        .prepare(
          `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
         VALUES ('job_archived','file',?,?,?,?,'done',0,0)`,
        )
        .bind(record.id, record.workspaceId, record.sha256, record.version)
        .run();
      const archive = await handleFiles(
        request(`/api/files/${record.id}`, workspace.workspaceId, OWNER, "DELETE"),
        env,
      );
      expect(archive?.status).toBe(200);

      const [firstRestore, secondRestore] = await Promise.all([
        handleFiles(
          request(`/api/files/${record.id}/restore`, workspace.workspaceId, OWNER, "POST"),
          env,
        ),
        handleFiles(
          request(`/api/files/${record.id}/restore`, workspace.workspaceId, OWNER, "POST"),
          env,
        ),
      ]);
      expect([firstRestore?.status, secondRestore?.status].sort()).toEqual([200, 404]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        kind: "INGEST_QUEUE",
        body: { jobId: "job_archived", sourceId: record.id, version: record.version },
      });
      await expect(
        database.prepare(`SELECT state FROM ingestion_jobs WHERE id='job_archived'`).first(),
      ).resolves.toMatchObject({ state: "pending" });
      await expect(
        database.prepare(`SELECT ingestion_state FROM files WHERE id=?`).bind(record.id).first(),
      ).resolves.toMatchObject({ ingestion_state: "pending" });
    } finally {
      sqlite.close();
    }
  });

  it("redispatches processing ingestion interrupted by an archive restore race", async () => {
    const { database, sqlite } = customAgentD1();
    try {
      const sent: unknown[] = [];
      const env = {
        AGENT_AUDIT: database,
        REQUIRE_ACCESS: true,
        INGEST_QUEUE: { send: vi.fn(async (message: unknown) => { sent.push(message); }) },
      } as unknown as Env;
      const workspace = await createTeamWorkspace(env, OWNER, { name: "Knowledge" }, 1);
      const record = await insertFileRecord(env, {
        workspaceId: workspace.workspaceId,
        scope: "personal",
        name: "processing.md",
        mime: "text/markdown",
        size: 12,
        r2Key: "processing",
        sha256: "f".repeat(64),
        createdBy: OWNER,
      });
      await database.prepare(`UPDATE files SET ingestion_state='processing' WHERE id=?`).bind(record.id).run();
      await database
        .prepare(
          `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
           VALUES ('job_processing','file',?,?,?,?,'processing',0,0)`,
        )
        .bind(record.id, record.workspaceId, record.sha256, record.version)
        .run();
      const archive = await handleFiles(
        request(`/api/files/${record.id}`, workspace.workspaceId, OWNER, "DELETE"),
        env,
      );
      expect(archive?.status).toBe(200);
      const restore = await handleFiles(
        request(`/api/files/${record.id}/restore`, workspace.workspaceId, OWNER, "POST"),
        env,
      );
      expect(restore?.status).toBe(200);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        kind: "INGEST_QUEUE",
        body: { jobId: "job_processing", sourceId: record.id, version: record.version },
      });
      await expect(
        database.prepare(`SELECT state FROM ingestion_jobs WHERE id='job_processing'`).first(),
      ).resolves.toMatchObject({ state: "pending" });
    } finally {
      sqlite.close();
    }
  });

});
