import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleFiles } from "../src/files/files-routes.js";
import { createFolder } from "../src/files/files-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const owner = "owner@example.test";
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function fixture() {
  const { database, sqlite } = customAgentD1({ bare: true });
  for (const migration of ["0050_files_notes.sql", "0051_knowledge_indexes.sql"]) {
    sqlite.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), "utf8"));
  }
  const objects = new Map<string, Uint8Array>();
  const sent: unknown[] = [];
  const env = {
    REQUIRE_ACCESS: true,
    AGENT_AUDIT: database,
    FILES: {
      put: vi.fn(async (key: string, value: Uint8Array) => {
        objects.set(key, value);
        return { key };
      }),
      delete: vi.fn(async (key: string) => {
        objects.delete(key);
      }),
    },
    INGEST_QUEUE: { send: vi.fn(async (message: unknown) => { sent.push(message); }) },
  } as unknown as Env;
  return { env, sqlite, objects, sent };
}

function createRequest(body: unknown, scope = "personal") {
  return new Request(`https://shiba.test/api/files?scope=${scope}`, {
    method: "POST",
    headers: {
      "CF-Access-Authenticated-User-Email": owner,
      "Content-Type": "application/json",
      Origin: "https://shiba.test",
    },
    body: JSON.stringify(body),
  });
}

describe("empty text file creation", () => {
  it("creates a truly empty markdown object, metadata, and ingestion job in the selected folder", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const folder = await createFolder(env, {
        workspaceId: "self-hosted", scope: "personal", name: "Docs", createdBy: owner,
      });
      const response = await handleFiles(createRequest({ name: "empty.md", folderId: folder.id }), env);
      expect(response?.status).toBe(201);
      const body = await response?.json() as {
        file?: { id?: string; name?: string; mime?: string; size?: number; sha256?: string; folderId?: string };
        jobId?: string;
      };
      expect(body.file).toMatchObject({
        name: "empty.md",
        mime: "text/markdown",
        size: 0,
        sha256: EMPTY_SHA256,
        folderId: folder.id,
      });
      expect(body.jobId).toMatch(/^ingest_/);
      expect(sent).toHaveLength(1);
      expect(objects.size).toBe(1);
      expect([...objects.values()][0]?.byteLength).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  it("creates common extensionless and hidden plain-text files", async () => {
    const { env, sqlite } = fixture();
    try {
      for (const name of ["README", ".gitignore", ".env"]) {
        const response = await handleFiles(createRequest({ name }), env);
        expect(response?.status).toBe(201);
        const body = await response?.json() as { file?: { mime?: string } };
        expect(body.file?.mime).toBe("text/plain");
      }
    } finally {
      sqlite.close();
    }
  });

  it("rejects names outside the editable text-file boundary", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      for (const name of ["data.csv", "binary.exe", "nested/name.md", ".."]) {
        const response = await handleFiles(createRequest({ name }), env);
        expect(response?.status).toBe(400);
      }
      expect(objects.size).toBe(0);
      expect(sent).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  it("does not create personal files in another user's personal folder", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const foreignFolder = await createFolder(env, {
        workspaceId: "self-hosted", scope: "personal", name: "Private", createdBy: "other@example.test",
      });
      const response = await handleFiles(createRequest({ name: "empty.txt", folderId: foreignFolder.id }), env);
      expect(response?.status).toBe(404);
      expect(objects.size).toBe(0);
      expect(sent).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });
});
