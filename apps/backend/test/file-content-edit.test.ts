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
      get: vi.fn(async (key: string) => {
        const bytes = objects.get(key);
        if (!bytes) return null;
        return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
      }),
      delete: vi.fn(async (key: string) => {
        objects.delete(key);
      }),
    },
    INGEST_QUEUE: { send: vi.fn(async (message: unknown) => { sent.push(message); }) },
  } as unknown as Env;
  return { env, database, sqlite, objects, sent };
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

  it("refuses to edit a binary file renamed to a text extension", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const record = await seed(env);
      // A PNG renamed to brief.md: NUL bytes and invalid UTF-8 sequences.
      objects.set("files/brief", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]));
      const response = await handleFiles(patch(record.id, { content: "# overwritten", expectedVersion: 1 }), env);
      expect(response?.status).toBe(422);
      const body = await response?.json() as { error?: string };
      expect(body.error).toMatch(/not valid UTF-8 text/);
      expect(sent).toHaveLength(0);
      expect(objects.get("files/brief")?.[0]).toBe(0x89);
    } finally {
      sqlite.close();
    }
  });

  it("refuses to edit Latin-1 text that the browser would decode lossy", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const record = await seed(env);
      // "caf\xe9" in Latin-1: 0xe9 is not valid UTF-8, so an edit round-trip
      // through the dashboard would replace it with U+FFFD and corrupt the file.
      objects.set("files/brief", new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]));
      const response = await handleFiles(patch(record.id, { content: "caf\u00e9\n", expectedVersion: 1 }), env);
      expect(response?.status).toBe(422);
      expect(sent).toHaveLength(0);
      expect(objects.get("files/brief")?.[3]).toBe(0xe9);
    } finally {
      sqlite.close();
    }
  });

  it("rejects edited control bytes instead of saving a file the editor cannot reopen", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const record = await seed(env);
      const response = await handleFiles(patch(record.id, { content: "\u001b[31mred\u001b[0m", expectedVersion: 1 }), env);
      expect(response?.status).toBe(422);
      const body = await response?.json() as { error?: string };
      expect(body.error).toMatch(/control characters/);
      expect(sent).toHaveLength(0);
      expect([...objects.keys()]).toEqual(["files/brief"]);
    } finally {
      sqlite.close();
    }
  });

  it("edits files containing multi-byte UTF-8 characters", async () => {
    const { env, sqlite, objects, sent } = fixture();
    try {
      const record = await seed(env);
      objects.set("files/brief", new TextEncoder().encode("# caf\u00e9 \u2014 antes"));
      const response = await handleFiles(patch(record.id, { content: "# caf\u00e9 \u2014 despu\u00e9s", expectedVersion: 1 }), env);
      expect(response?.status).toBe(200);
      expect(sent).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });

  it("restarts the terminal ingestion job when retrying a failed file", async () => {
    const { env, database, sqlite, sent } = fixture();
    try {
      const record = await seed(env);
      await database.prepare(`UPDATE files SET ingestion_state='failed', ingestion_error='embedding failed' WHERE id=?`).bind(record.id).run();
      await database.prepare(
        `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      ).bind("ingest_retry_terminal", "file", record.id, record.workspaceId, record.sha256, record.version, "failed", 1, 1).run();
      const response = await handleFiles(new Request(`https://shiba.test/api/files/${record.id}/retry-ingest`, {
        method: "POST",
        headers: {
          "CF-Access-Authenticated-User-Email": owner,
          Origin: "https://shiba.test",
        },
      }), env);
      expect(response?.status).toBe(200);
      const body = await response?.json() as { jobId?: string };
      expect(body.jobId).toBe("ingest_retry_terminal");
      expect(sent).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });
});
