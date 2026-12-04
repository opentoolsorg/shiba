import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { libraryFileTypeFor } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { handleLibrary } from "../src/library-routes.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const internal = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(async (_binding: unknown, name: string) => ({
    fetch: (request: Request) => internal.fetch(name, request),
  })),
}));

vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(), resolveRequestIdentity: async (request: Request) => ({ authorized: request.headers.has("x-test-user"), userId: request.headers.get("x-test-user") }) }));
vi.mock("../src/org-request-auth.js", async (original) => ({
  ...await original<typeof import("../src/org-request-auth.js")>(),
  resolveOrgForApiRequest: async (request: Request) =>
    request.headers.get("x-test-org") === "personal"
      ? { orgId: "self-hosted", principal: null }
      : { orgId: "team:ws", principal: null, workspace: { workspaceId: "ws" } },
}));

const databases: Array<{ close(): void }> = [];
beforeEach(() => {
  internal.fetch.mockReset();
  internal.fetch.mockResolvedValue(Response.json({ error: "not found" }, { status: 404 }));
});
afterEach(() => { for (const db of databases.splice(0)) db.close(); });
function fixture() {
  const { database, sqlite } = customAgentD1({ bare: true });
  databases.push(sqlite);
  sqlite.exec(readFileSync(new URL("../migrations/0050_files_notes.sql", import.meta.url), "utf8"));
  const env = { AGENT_AUDIT: database } as unknown as Env;
  return { env, sqlite };
}
function request(user = "alice", org = "team", path = "/api/library") {
  return new Request(`https://app.test${path}`, { headers: { ...(user ? { "x-test-user": user } : {}), "x-test-org": org } });
}
function insertFile(sqlite: ReturnType<typeof customAgentD1>["sqlite"], row: { id: string; name: string; mime: string; createdBy?: string; scope?: string; folderId?: string | null; archivedAt?: number | null }) {
  sqlite.prepare(`INSERT INTO files (id,workspace_id,scope,folder_id,name,mime,size,r2_key,sha256,created_by,version,created_at,updated_at,ingestion_state,archived_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,'done',?)`).run(row.id,"ws",row.scope ?? "personal",row.folderId ?? null,row.name,row.mime,12,`files/${row.id}`,"a".repeat(64),row.createdBy ?? "alice",Date.now(),Date.now(),row.archivedAt ?? null);
}

function createAgentTable(sqlite: ReturnType<typeof customAgentD1>["sqlite"]) {
  sqlite.exec(`CREATE TABLE org_custom_agents (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL, slug TEXT NOT NULL, version INTEGER NOT NULL,
    config_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    archived_at INTEGER, deleted_at INTEGER
  )`);
}
function artifactRun(now = Date.now()) {
  return {
    runId: "run-artifact", task: "Create the launch chart", status: "completed",
    createdAt: now - 1000, updatedAt: now, sandboxId: "sandbox-1", customAgentId: "cag-1",
    attachments: [{ name: "input.png", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" }],
    deliverables: [{ path: "reports/chart.png", mediaType: "image/png", bytes: 4, sha256: "b".repeat(64) }],
  };
}

describe("library type classification", () => {
  it("uses real MIME and filename facts", () => {
    expect(libraryFileTypeFor("image/png", "capture.png")).toBe("images");
    expect(libraryFileTypeFor("text/csv", "report.csv")).toBe("spreadsheets");
    expect(libraryFileTypeFor("video/mp4", "clip.mp4")).toBe("audio-video");
    expect(libraryFileTypeFor("application/json", "data.json")).toBe("code");
    expect(libraryFileTypeFor("application/pdf", "brief.pdf")).toBe("documents");
    expect(libraryFileTypeFor("", ".gitignore")).toBe("other");
  });
});

describe("GET /api/library", () => {
  it("requires authentication", async () => {
    const { env } = fixture();
    expect((await handleLibrary(request(""), env))?.status).toBe(401);
  });

  it("aggregates accessible active and archived knowledge files with truthful counts", async () => {
    const { env, sqlite } = fixture();
    insertFile(sqlite, { id: "file_image", name: "chart.png", mime: "image/png" });
    insertFile(sqlite, { id: "file_csv", name: "metrics.csv", mime: "text/csv", scope: "workspace", createdBy: "teammate" });
    insertFile(sqlite, { id: "file_deleted", name: "old.md", mime: "text/markdown", archivedAt: 300 });
    insertFile(sqlite, { id: "file_private", name: "private.txt", mime: "text/plain", createdBy: "bob" });
    const response = await handleLibrary(request(), env);
    expect(response?.status).toBe(200);
    const body = await response!.json() as import("@shiba/shared").LibraryResponse;
    expect(body.items.map((item) => item.title).sort()).toEqual(["chart.png", "metrics.csv"]);
    expect(body.deletedItems.map((item) => item.title)).toEqual(["old.md"]);
    expect(body.counts).toMatchObject({ all: 2, recent: 2, notInFolder: 2, deleted: 1 });
    expect(body.counts.types).toMatchObject({ images: 1, spreadsheets: 1, documents: 0 });
    expect(body.items.find((item) => item.title === "chart.png")).toMatchObject({ downloadPath: "/api/files/file_image/download", source: { kind: "knowledge-file" } });
  });

  it("aggregates run attachments and deliverables and groups them by agent without offering team byte downloads", async () => {
    const { env, sqlite } = fixture();
    createAgentTable(sqlite);
    sqlite.prepare("INSERT INTO org_custom_agents (id,org_id,slug,version,config_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run("cag-1", "team:ws", "designer", 1, JSON.stringify({ name: "Designer" }), 1, 1);
    internal.fetch.mockImplementation(async (_name: string, request: Request) => {
      if (new URL(request.url).pathname === "/internal/operational-state") return Response.json({ runs: [artifactRun()], processes: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    });
    const response = await handleLibrary(request(), env);
    expect(response?.status).toBe(200);
    const body = await response!.json() as import("@shiba/shared").LibraryResponse;
    const titles = body.items.map((item) => item.title);
    expect(titles).toEqual(expect.arrayContaining(["input.png", "chart.png"]));
    expect(body.items.find((item) => item.title === "input.png")).toMatchObject({
      type: "images", source: { kind: "run-attachment", runId: "run-artifact", agentId: "cag-1", agentName: "Designer" },
    });
    expect(body.items.find((item) => item.title === "input.png")?.downloadPath).toBeUndefined();
    expect(body.items.find((item) => item.title === "chart.png")?.downloadPath).toBeUndefined();
    expect(body.agents).toEqual([{ id: "cag-1", name: "Designer", count: 2 }]);
  });

  it("lists personal attachment previews and serves the exact content-addressed bytes", async () => {
    const { env } = fixture();
    const hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const keys: string[] = [];
    env.CodingOrchestrator = {} as never;
    env.ATTACHMENTS = {
      get: async (key: string) => {
        keys.push(key);
        return key === `run-attachments/alice/${hash}`
          ? { size: 3, arrayBuffer: async () => new TextEncoder().encode("abc").buffer as ArrayBuffer }
          : null;
      },
    } as never;
    internal.fetch.mockImplementation(async (name: string, request: Request) => {
      const path = new URL(request.url).pathname;
      if (path === "/internal/web-sessions") return Response.json({ sessions: [] });
      if (path === "/internal/operational-state" && name === "alice") return Response.json({ runs: [artifactRun()], processes: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    });
    const list = await handleLibrary(request("alice", "personal"), env);
    expect(list?.status).toBe(200);
    const body = await list!.json() as import("@shiba/shared").LibraryResponse;
    const attachment = body.items.find((item) => item.title === "input.png");
    expect(attachment?.previewPath).toBe("/api/library/run-attachments/run-artifact/0?session=default");
    expect(attachment?.source.sessionId).toBe("default");
    const download = await handleLibrary(request("alice", "personal", "/api/library/run-attachments/run-artifact/0?session=default"), env);
    expect(download?.status).toBe(200);
    expect(download?.headers.get("Content-Type")).toBe("image/png");
    expect(keys).toEqual([`run-attachments/alice/${hash}`]);
  });
});

