import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { handleFiles } from "../src/files/files-routes.js";
import { insertFileRecord } from "../src/files/files-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const OWNER = "owner@example.test";
vi.mock("../src/request-auth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/request-auth.js")>();
  return {
    ...actual,
    resolveRequestIdentity: async () => ({ authorized: true, userId: OWNER }),
  };
});
vi.mock("../src/org-request-auth.js", () => ({
  resolveOrgForApiRequest: async () => ({
    workspace: { workspaceId: "ws", userId: OWNER, role: "member", version: 1, joinedAt: 1 },
  }),
}));

describe("file ingestion retry", () => {
  it("reuses and redispatches the stored failed job exactly once", async () => {
    const { database, sqlite } = customAgentD1({ bare: true });
    sqlite.exec(readFileSync(new URL("../migrations/0050_files_notes.sql", import.meta.url), "utf8"));
    const send = vi.fn(async () => undefined);
    const env = { AGENT_AUDIT: database, INGEST_QUEUE: { send } } as unknown as Env;
    try {
      const file = await insertFileRecord(env, {
        workspaceId: "ws", scope: "personal", name: "brief.md", mime: "text/markdown",
        size: 12, r2Key: "files/ws/brief.md", sha256: "a".repeat(64), createdBy: OWNER,
      });
      await database.prepare(`UPDATE files SET ingestion_state='failed' WHERE id=?`).bind(file.id).run();
      await database.prepare(
        `INSERT INTO ingestion_jobs (id, source_kind, source_id, workspace_id, sha256, version, state, created_at, updated_at)
         VALUES ('ingest_file_failed','file',?,?,?,?,'failed',0,0)`,
      ).bind(file.id, file.workspaceId, file.sha256, file.version).run();

      const response = await handleFiles(new Request(`https://shiba.test/api/files/${file.id}/retry-ingest`, {
        method: "POST", headers: { Origin: "https://shiba.test" },
      }), env);
      expect(response?.status).toBe(200);
      const body = await response?.json() as { jobId?: string };
      expect(body.jobId).toBe("ingest_file_failed");
      expect(send).toHaveBeenCalledTimes(1);
      expect(await database.prepare(`SELECT state FROM ingestion_jobs WHERE id='ingest_file_failed'`).first()).toMatchObject({ state: "pending" });
      expect(await database.prepare(`SELECT ingestion_state FROM files WHERE id=?`).bind(file.id).first()).toMatchObject({ ingestion_state: "pending" });
    } finally {
      sqlite.close();
    }
  });
});
