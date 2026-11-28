import { describe, expect, it } from "vitest";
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
      const env = { AGENT_AUDIT: database, REQUIRE_ACCESS: true } as unknown as Env;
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
});
