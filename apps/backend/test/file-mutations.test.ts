import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import {
  archiveFile, createFolder, insertFileRecord, listArchivedFiles, listFiles, restoreFile, updateFileDetails, updateTextFileContent,
} from "../src/files/files-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

function fixture() {
  const { database, sqlite } = customAgentD1({ bare: true });
  for (const migration of ["0050_files_notes.sql", "0051_knowledge_indexes.sql"]) {
    sqlite.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), "utf8"));
  }
  return { env: { AGENT_AUDIT: database } as unknown as Env, sqlite };
}

function editableFixture() {
  const base = fixture();
  const objects = new Map<string, Uint8Array>([["brief", new TextEncoder().encode("# Before")]]);
  const bucket = {
    put: async (key: string, value: Uint8Array) => {
      objects.set(key, value);
      return { key };
    },
    get: async (key: string) => {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
  } as unknown as R2Bucket;
  return { ...base, objects, env: { ...base.env, FILES: bucket } as Env };
}

async function file(env: Env) {
  return insertFileRecord(env, {
    workspaceId: "ws", scope: "personal", name: "brief.md", mime: "text/markdown",
    size: 12, r2Key: "brief", sha256: "a".repeat(64), createdBy: "alice@example.test",
  });
}

describe("file mutations", () => {
  it("renames, moves, and archives files within their owning scope", async () => {
    const { env, sqlite } = fixture();
    try {
      const folder = await createFolder(env, {
        workspaceId: "ws", scope: "personal", name: "Docs", createdBy: "alice@example.test",
      });
      const record = await file(env);
      const moved = await updateFileDetails(env, record.id, { name: "renamed.md", folderId: folder.id });
      expect(moved).toMatchObject({ name: "renamed.md", folderId: folder.id });
      const rooted = await updateFileDetails(env, record.id, { folderId: null });
      expect(rooted.folderId).toBeNull();
      const archived = await archiveFile(env, record.id);
      expect(archived.archivedAt).toEqual(expect.any(Number));
      expect(await listFiles(env, "ws", "personal", "alice@example.test")).toEqual([]);
      expect(await listArchivedFiles(env, "ws", "personal", "alice@example.test")).toHaveLength(1);
      const restored = await restoreFile(env, record.id);
      expect(restored.archivedAt).toBeNull();
      expect(await listFiles(env, "ws", "personal", "alice@example.test")).toHaveLength(1);
      expect(await listArchivedFiles(env, "ws", "personal", "alice@example.test")).toEqual([]);
    } finally {
      sqlite.close();
    }
  });

  it("restores workspace files into their original folder for workspace members", async () => {
    const { env, sqlite } = fixture();
    try {
      const folder = await createFolder(env, {
        workspaceId: "ws", scope: "workspace", name: "Shared Docs", createdBy: "alice@example.test",
      });
      const record = await insertFileRecord(env, {
        workspaceId: "ws", scope: "workspace", folderId: folder.id, name: "roadmap.md", mime: "text/markdown",
        size: 24, r2Key: "roadmap", sha256: "b".repeat(64), createdBy: "alice@example.test",
      });
      const archived = await archiveFile(env, record.id);
      expect(archived.folderId).toBe(folder.id);
      expect(await listFiles(env, "ws", "workspace", "bob@example.test", folder.id)).toEqual([]);
      expect((await listArchivedFiles(env, "ws", "workspace", "bob@example.test")).map((item) => item.id)).toEqual([record.id]);

      const restored = await restoreFile(env, record.id);
      expect(restored).toMatchObject({ scope: "workspace", folderId: folder.id, archivedAt: null });
      expect(await listArchivedFiles(env, "ws", "workspace", "bob@example.test")).toEqual([]);
      expect((await listFiles(env, "ws", "workspace", "bob@example.test", folder.id)).map((item) => item.id)).toEqual([record.id]);
    } finally {
      sqlite.close();
    }
  });

  it("rejects folders outside the file scope", async () => {
    const { env, sqlite } = fixture();
    try {
      const folder = await createFolder(env, {
        workspaceId: "ws", scope: "workspace", name: "Shared", createdBy: "alice@example.test",
      });
      const record = await file(env);
      await expect(updateFileDetails(env, record.id, { folderId: folder.id })).rejects.toThrow("Folder not found.");
    } finally {
      sqlite.close();
    }
  });

  it("replaces editable text content in a new object and increments the file version", async () => {
    const { env, sqlite, objects } = editableFixture();
    try {
      const record = await file(env);
      const edited = await updateTextFileContent(env, record.id, {
        content: "# After\n\nEdited completely.",
        expectedVersion: 1,
      });
      expect(edited.file).toMatchObject({ version: 2, ingestion: { state: "pending" } });
      expect(edited.file.size).toBe(new TextEncoder().encode("# After\n\nEdited completely.").byteLength);
      expect(edited.file.sha256).not.toBe("a".repeat(64));
      expect(objects.has("brief")).toBe(false);
      expect(new TextDecoder().decode(objects.get(edited.r2Key))).toBe("# After\n\nEdited completely.");
    } finally {
      sqlite.close();
    }
  });

  it("fails text replacement closed on version conflicts without replacing the live object", async () => {
    const { env, sqlite, objects } = editableFixture();
    try {
      const record = await file(env);
      await expect(updateTextFileContent(env, record.id, {
        content: "# Conflict",
        expectedVersion: 2,
      })).rejects.toThrow("The file changed elsewhere. Reload it before saving.");
      expect([...objects.keys()]).toEqual(["brief"]);
    } finally {
      sqlite.close();
    }
  });

  it("rejects binary or spreadsheet content editing", async () => {
    const { env, sqlite } = editableFixture();
    try {
      const record = await insertFileRecord(env, {
        workspaceId: "ws", scope: "personal", name: "data.csv", mime: "text/csv",
        size: 12, r2Key: "brief", sha256: "a".repeat(64), createdBy: "alice@example.test",
      });
      await expect(updateTextFileContent(env, record.id, {
        content: "a,b",
        expectedVersion: 1,
      })).rejects.toThrow("Only complete text, Markdown, HTML, and source files");
    } finally {
      sqlite.close();
    }
  });

  it("does not move a personal file into another user's personal folder", async () => {
    const { env, sqlite } = fixture();
    try {
      const foreignFolder = await createFolder(env, {
        workspaceId: "ws", scope: "personal", name: "Private", createdBy: "other@example.test",
      });
      const record = await file(env);
      await expect(updateFileDetails(env, record.id, { folderId: foreignFolder.id })).rejects.toThrow("Folder not found.");
    } finally {
      sqlite.close();
    }
  });
});
