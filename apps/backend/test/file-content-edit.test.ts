import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleFiles } from "../src/files/files-routes.js";
import { insertFileRecord } from "../src/files/files-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const owner = "owner@example.test";

function fixture() {
  const { database, sqlite } = customAgentD1({ bare: true });
  for (const migration of ["0050_files_notes.sql", "0051_knowledge_indexes.sql"]) {
    sqlite.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), "utf8"));
  }
  const objects = new Map<string, Uint8Array>([["files/brief", new TextEncoder().encode("# Before")]]);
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

async function seed(env: Env) {
  return insertFileRecord(env, {
    workspaceId: "self-hosted",
    scope: "personal",
    name: "brief.md",
    mime: "text/markdown",
    size: 8,
    r2Key: "files/brief",
    sha256: "a".repeat(64),
    createdBy: owner,
  });
}

function patch(fileId: string, body: unknown, userId = owner) {
  return new Request(`https://shiba.test/api/files/${fileId}`, {
    method: "PATCH",
    headers: {
      "CF-Access-Authenticated-User-Email": userId,
      "Content-Type": "application/json",
      Origin: "https://shiba.test",
    },
    body: JSON.stringify(body),
  });
}

describe("file content editing", () => {
  it("replaces markdown content, requeues ingestion, and returns the new version", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const record = await seed(env);
      const response = await handleFiles(patch(record.id, { content: "# After", expectedVersion: 1 }), env);
      expect(response?.status).toBe(200);
      const body = await response?.json() as { file?: { version?: number; size?: number; sha256?: string }; jobId?: string };
      expect(body.file).toMatchObject({ version: 2, size: 7 });
      expect(body.file?.sha256).not.toBe("a".repeat(64));
      expect(body.jobId).toMatch(/^ingest_/);
      expect(sent).toHaveLength(1);
      expect(objects.has("files/brief")).toBe(false);
      expect([...objects.keys()].some((key) => key.startsWith(`file-revisions/self-hosted/${record.id}/2-`))).toBe(true);
    } finally {
      sqlite.close();
    }
  });

  it("does not expose content mutation to another personal-file viewer", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const record = await seed(env);
      const response = await handleFiles(patch(record.id, { content: "# Wrong", expectedVersion: 1 }, "other@example.test"), env);
      expect(response?.status).toBe(404);
      expect(sent).toHaveLength(0);
      expect([...objects.keys()]).toEqual(["files/brief"]);
    } finally {
      sqlite.close();
    }
  });

  it("returns a conflict for a stale editor version", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const record = await seed(env);
      const response = await handleFiles(patch(record.id, { content: "# Stale", expectedVersion: 2 }), env);
      expect(response?.status).toBe(409);
      expect(sent).toHaveLength(0);
      expect([...objects.keys()]).toEqual(["files/brief"]);
    } finally {
      sqlite.close();
    }
  });
});
