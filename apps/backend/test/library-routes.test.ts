import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type LibraryResponse, libraryFileTypeFor } from "@shiba/shared";
import type { Env } from "../src/env.js";
import { handleLibrary } from "../src/library-routes.js";
import { setEmployeeAccess } from "../src/governance/employee-access.js";
import { acceptTeamWorkspaceInvitation, createTeamWorkspace, createTeamWorkspaceInvitation, getTeamWorkspaceMembership } from "../src/team-workspaces-store.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import { saveEmployeeFiles } from "../src/employee-files.js";
import { insertMediaGeneration } from "../src/tools/media-store.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { governanceD1Fixture } from "./fixtures/governance-d1.js";

const internal = vi.hoisted(() => ({ fetch: vi.fn() }));
const nativeSession = vi.hoisted(() => ({ account: null as null | { accountId: string; email: string } }));
vi.mock("@shiba/auth/better-auth", async (original) => ({ ...await original<typeof import("@shiba/auth/better-auth")>(),
  resolveBetterAuthSessionAccount: async () => nativeSession.account
    ? { policy: { ...nativeSession.account, kind: "bootstrap" }, emailVerified: true, sessionId: "native-session", sessionExpiresAt: Date.now() + 86_400_000 }
    : null,
}));
vi.mock("agents/routing", () => ({
  getAgentByName: vi.fn(async (_binding: unknown, name: string) => ({
    fetch: (request: Request) => internal.fetch(name, request),
  })),
}));

vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(), resolveRequestIdentity: async (request: Request) => ({ authorized: request.headers.has("x-test-user"), userId: request.headers.get("x-test-user") }) }));
vi.mock("../src/org-request-auth.js", async (original) => ({
  ...await original<typeof import("../src/org-request-auth.js")>(),
  resolveOrgForApiRequest: async (request: Request, env: Env) =>
    request.headers.get("x-test-org") === "personal"
      ? { orgId: "self-hosted", principal: null }
      : request.headers.get("x-test-org")?.startsWith("ws_")
        ? { orgId: `team:${request.headers.get("x-test-org")}`, principal: null, workspace: await getTeamWorkspaceMembership(env, request.headers.get("x-test-org")!, request.headers.get("x-test-user")!) }
        : { orgId: "team:ws", principal: null, workspace: { workspaceId: "ws", role: "owner" } },
}));

const databases: Array<{ close(): void }> = [];
beforeEach(() => {
  nativeSession.account = null;
  internal.fetch.mockReset();
  internal.fetch.mockResolvedValue(Response.json({ error: "not found" }, { status: 404 }));
});
afterEach(() => { for (const db of databases.splice(0)) db.close(); });
function fixture() {
  const { database, sqlite } = customAgentD1({ bare: true });
  databases.push(sqlite);
  for (const file of ["0050_files_notes.sql", "0051_knowledge_indexes.sql", "0062_media_generations.sql", "0109_agent_jobs.sql"])
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  const env = { AGENT_AUDIT: database } as unknown as Env;
  return { env, sqlite };
}
function request(user = "alice", org = "team", path = "/api/library") {
  return new Request(`https://app.test${path}`, { headers: { ...(user ? { "x-test-user": user } : {}), "x-test-org": org } });
}
function insertFile(sqlite: ReturnType<typeof customAgentD1>["sqlite"], row: { id: string; name: string; mime: string; createdBy?: string; scope?: string; folderId?: string | null; archivedAt?: number | null; r2Key?: string; at?: number }) {
  sqlite.prepare(`INSERT INTO files (id,workspace_id,scope,folder_id,name,mime,size,r2_key,sha256,created_by,version,created_at,updated_at,ingestion_state,archived_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,'done',?)`).run(row.id,"ws",row.scope ?? "personal",row.folderId ?? null,row.name,row.mime,12,row.r2Key ?? `files/${row.id}`,"a".repeat(64),row.createdBy ?? "alice",row.at ?? Date.now(),row.at ?? Date.now(),row.archivedAt ?? null);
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

  it("adds notes, pages and finished jobs under the rule of each page", async () => {
    const { env, sqlite } = fixture();
    sqlite.exec(readFileSync(new URL("../migrations/0103_hosted_pages.sql", import.meta.url), "utf8"));
    const note = sqlite.prepare("INSERT INTO notes (id,workspace_id,scope,title,r2_key,sha256,version,created_by,created_at,updated_at,archived_at) VALUES (?,?,?,?,'k','s',1,?,1,1,?)");
    note.run("n1", "ws", "personal", "My plan", "alice", null);
    note.run("n2", "ws", "workspace", "House style", "bob", null);
    note.run("n3", "ws", "personal", "Bob's private note", "bob", null);
    note.run("n4", "ws", "personal", "Archived", "alice", 2);
    note.run("n5", "other", "workspace", "Another team", "alice", null);
    const job = sqlite.prepare("INSERT INTO agent_jobs (id,org_id,created_by,kind,title,status,result_json,created_at,updated_at) VALUES (?,?,?,'ad_report',?,?,?,1,1)");
    job.run("j1", "team:ws", "alice", "Ads in May", "ready", "{}");
    job.run("j2", "team:ws", "bob", "Bob's report", "ready", "{}");
    job.run("j3", "team:ws", "alice", "Failed one", "failed", null);
    sqlite.prepare("INSERT INTO hosted_pages (page_id,workspace_id,title,created_by,created_at,updated_at) VALUES ('p1','ws','Launch page','bob',1,1)").run();
    const read = async (pages: string) => await (await handleLibrary(request(), { ...env, SHIBA_HOSTED_PAGES: pages } as Env))!.json() as LibraryResponse;
    const library = await read("1");
    expect(library.items.map((item) => item.open)).toHaveLength(4);
    expect(library.items.map((item) => [item.type, item.title, item.open])).toEqual(expect.arrayContaining([
      ["notes", "My plan", { view: "notes", id: "n1", scope: "personal" }],
      ["notes", "House style", { view: "notes", id: "n2", scope: "workspace" }],
      ["pages", "Launch page", { view: "pages", id: "p1" }],
      ["results", "Ads in May", { view: "jobs", id: "j1" }],
    ]));
    expect(library.counts).toMatchObject({ all: 4, notInFolder: 0, types: { notes: 2, pages: 1, results: 1 } });
    expect((await read("0")).counts.types.pages).toBe(0);
  });

  it("aggregates run attachments and deliverables and groups them by agent without offering team byte downloads", async () => {
    const { env, sqlite } = fixture();
    createAgentTable(sqlite);
    sqlite.prepare("INSERT INTO org_custom_agents (id,org_id,slug,version,config_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run("cag-1", "team:ws", "designer", 1, JSON.stringify({ name: "Designer" }), 1, 1);
    internal.fetch.mockImplementation(async (_name: string, request: Request) => {
      if (new URL(request.url).pathname === "/internal/operational-state") return Response.json({ runs: [{ ...artifactRun(), orgId: "team:ws" }], processes: [] });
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
    env.WorkOrchestrator = {} as never;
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

describe("generated files in the library", () => {
  const read = async (env: Env, user = "alice", org = "team") => await (await handleLibrary(request(user, org), env))!.json() as LibraryResponse;

  it("marks what a tool made, with the prompt, and not an upload with a similar name", async () => {
    const { env, sqlite } = fixture();
    insertFile(sqlite, { id: "img", name: "Generated image.png", mime: "image/png", r2Key: "files/ws/1.png" });
    await insertMediaGeneration(env, "img", "ws", "alice", { kind: "image", mode: "text-to-image", model: "m", prompt: "A town\nat sunrise", aspectRatio: "1:1", sourceIds: [] });
    insertFile(sqlite, { id: "xlsx", name: "Plan.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", r2Key: "generated-documents/ws/2.xlsx" });
    insertFile(sqlite, { id: "rec", name: "Cloud computer recording.mp4", mime: "video/mp4", r2Key: "files/ws/computer-3.mp4" });
    insertFile(sqlite, { id: "up", name: "computer-notes.txt", mime: "text/plain", r2Key: "files/ws/personal/s1/computer-notes.txt" });
    insertFile(sqlite, { id: "bob", name: "Bob.md", mime: "text/markdown", createdBy: "bob", r2Key: "generated-documents/ws/4.md" });
    const { items } = await read(env);
    const shown = Object.fromEntries(items.map((item) => [item.id.replace("knowledge-file:", ""), [item.generated, item.description, item.prompt]]));
    expect(shown).toEqual({
      img: [true, "Image", "A town at sunrise"], xlsx: [true, "Spreadsheet", undefined],
      rec: [true, "Video", undefined], up: [undefined, "File", undefined],
    });
  });

  it("keeps an old generated file when newer uploads fill the limit", async () => {
    const { env, sqlite } = fixture();
    insertFile(sqlite, { id: "old", name: "Report.md", mime: "text/markdown", r2Key: "generated-documents/ws/old.md", at: 1 });
    for (let index = 0; index <= 500; index++) insertFile(sqlite, { id: `up${index}`, name: `${index}.txt`, mime: "text/plain", at: 1000 + index });
    const body = await read(env);
    expect(body.items).toHaveLength(501);
    expect(body.items.at(-1)).toMatchObject({ title: "Report.md", generated: true });
    expect(body.truncated).toBe(true);
  });

  it("lists the files and the page preview of a run, and leaves its attachments as they are", async () => {
    const { env } = fixture();
    env.WorkOrchestrator = {} as never;
    internal.fetch.mockImplementation(async (name: string, req: Request) => {
      const path = new URL(req.url).pathname;
      if (path === "/internal/web-sessions") return Response.json({ sessions: [] });
      if (path === "/internal/operational-state" && name === "alice") return Response.json({ runs: [{ ...artifactRun(), screenshotUrl: "https://app.test/api/screenshots/sandbox-1" }] });
      return Response.json({}, { status: 404 });
    });
    const { items } = await read(env, "alice", "personal");
    expect(items.map((item) => [item.source.kind, item.generated, item.previewPath])).toEqual(expect.arrayContaining([
      ["run-attachment", undefined, "/api/library/run-attachments/run-artifact/0?session=default"],
      ["run-deliverable", true, "/api/runs/run-artifact/deliverables/0?session=default"],
      ["run-preview", true, "/api/screenshots/sandbox-1"],
    ]));
  });
});

describe("saved employee files in the library", () => {
  async function savedFixture() {
    const { database, sqlite } = customAgentD1();
    databases.push(sqlite);
    const objects = new Map<string, Uint8Array<ArrayBuffer>>();
    const env = { AGENT_AUDIT: database, ARTIFACTS: {
      put: async (key: string, bytes: Uint8Array<ArrayBuffer>) => { objects.set(key, bytes.slice()); return { key }; },
      get: async (key: string) => { const bytes = objects.get(key); return bytes ? { arrayBuffer: async () => bytes.slice().buffer } : null; },
      delete: async (key: string) => { objects.delete(key); },
    } } as unknown as Env;
    const nova = await createCustomAgent(env, "self-hosted", "nova", { name: "Nova", instructions: "Help." });
    await saveEmployeeFiles(env, { orgId: "self-hosted", employeeId: nova.id, ownerId: "alice" }, { files: [{ path: "plans/may 1.md", content: "plan", encoding: "utf8" }], removed: [] }, "run-1");
    const saved = async (user: string, org: string, headers: Record<string, string> = {}) => {
      const body = await (await handleLibrary(new Request("https://app.test/api/library", { headers: { "x-test-user": user, "x-test-org": org, ...headers } }), env))!.json() as LibraryResponse;
      return { items: body.items.filter((item) => item.source.kind === "saved-file"), incomplete: body.incompleteSources ?? [] };
    };
    return { objects, saved, nova };
  }

  it("shows them to the person who owns them, and to nobody else", async () => {
    const { saved, nova } = await savedFixture();
    expect((await saved("alice", "personal")).items).toMatchObject([{
      title: "may 1.md", type: "documents", bytes: 4, generated: true, description: "plans/may 1.md",
      downloadPath: `/api/custom-agents/${nova.id}/files?path=plans%2Fmay%201.md`,
      source: { label: "Saved by Nova", agentId: nova.id, agentName: "Nova" },
    }]);
    expect((await saved("bob", "personal")).items).toEqual([]);
    expect((await saved("alice", "team")).items).toEqual([]);
    expect((await saved("alice", "personal", { authorization: "Bearer key" })).items).toEqual([]);
  });

  it("says that the source is incomplete when the files cannot be read", async () => {
    const { saved, objects } = await savedFixture();
    objects.clear();
    expect(await saved("alice", "personal")).toMatchObject({ items: [], incomplete: expect.arrayContaining(["saved files"]) });
  });
});

describe("library deleted rows, agent roster, and workflows", () => {
  type Body = import("@shiba/shared").LibraryResponse;
  const insertAgent = (sqlite: ReturnType<typeof customAgentD1>["sqlite"], id: string, name: string, archivedAt: number | null = null) =>
    sqlite.prepare("INSERT INTO org_custom_agents (id,org_id,slug,version,config_json,created_at,updated_at,archived_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, "team:ws", id, 1, JSON.stringify({ name }), 1, 1, archivedAt);

  it("keeps deleted knowledge files metadata-only", async () => {
    const { env, sqlite } = fixture();
    insertFile(sqlite, { id: "file_live", name: "live.md", mime: "text/markdown" });
    insertFile(sqlite, { id: "file_gone", name: "gone.md", mime: "text/markdown", archivedAt: 300 });
    const body = await (await handleLibrary(request(), env))!.json() as Body;
    expect(body.items[0]).toMatchObject({ downloadPath: "/api/files/file_live/download", previewPath: "/api/files/file_live/download" });
    expect(body.deletedItems).toHaveLength(1);
    expect(body.deletedItems[0]!.downloadPath).toBeUndefined();
    expect(body.deletedItems[0]!.previewPath).toBeUndefined();
  });

  it("lists the full active agent roster, flags deleted-agent items, and counts them separately", async () => {
    const { env, sqlite } = fixture();
    createAgentTable(sqlite);
    insertAgent(sqlite, "cag-1", "Designer");
    insertAgent(sqlite, "cag-2", "Analyst");
    insertAgent(sqlite, "cag-old", "Retired", 5);
    env.WorkOrchestrator = {} as never;
    const now = Date.now();
    internal.fetch.mockImplementation(async (_name: string, req: Request) => {
      if (new URL(req.url).pathname !== "/internal/operational-state") return Response.json({}, { status: 404 });
      return Response.json({ runs: [{ ...artifactRun(now), orgId: "team:ws" }, { ...artifactRun(now), orgId: "team:ws", runId: "run-old", customAgentId: "cag-old" }], processes: [] });
    });
    const body = await (await handleLibrary(request(), env))!.json() as Body;
    expect(body.agents).toEqual([{ id: "cag-2", name: "Analyst", count: 0 }, { id: "cag-1", name: "Designer", count: 2 }]);
    const oldItems = body.items.filter((item) => item.source.runId === "run-old");
    expect(oldItems).toHaveLength(2);
    expect(oldItems.every((item) => item.source.agentDeleted === true)).toBe(true);
    expect(body.items.filter((item) => item.source.runId === "run-artifact").some((item) => item.source.agentDeleted)).toBe(false);
    expect(body.counts.deletedAgents).toBe(2);
    expect(body.counts.all).toBe(4);
  });

  it("hides an employee that the member cannot see, with its results", async () => {
    const { env, database, sqlite } = await governanceD1Fixture();
    databases.push(sqlite);
    const workspace = await createTeamWorkspace({ AGENT_AUDIT: database }, "owner@example.test", { name: "Team" });
    const invite = await createTeamWorkspaceInvitation({ AGENT_AUDIT: database }, workspace.workspaceId, "owner@example.test", { email: "member@example.test", role: "member" });
    await acceptTeamWorkspaceInvitation({ AGENT_AUDIT: database }, "member@example.test", invite.token);
    const orgId = `team:${workspace.workspaceId}`;
    const add = (id: string, name: string) => sqlite.prepare("INSERT INTO org_custom_agents (id,org_id,slug,version,config_json,created_at,updated_at) VALUES (?,?,?,?,?,1,1)")
      .run(id, orgId, id, 1, JSON.stringify({ name }));
    add("cag-1", "Designer");
    add("cag-hidden", "Secret hire");
    await setEmployeeAccess(env, workspace.workspaceId, "cag-hidden", "owner@example.test", { principalKind: "everyone", level: "none" });
    env.WorkOrchestrator = {} as never;
    internal.fetch.mockImplementation(async (_name: string, req: Request) => new URL(req.url).pathname === "/internal/operational-state"
      ? Response.json({ runs: [{ ...artifactRun(), orgId }, { ...artifactRun(), orgId, runId: "run-hidden", customAgentId: "cag-hidden" }], processes: [] })
      : Response.json({}, { status: 404 }));
    const read = async (user: string) => JSON.stringify(await (await handleLibrary(request(user, workspace.workspaceId), env))!.json());
    const seen = await read("member@example.test");
    expect(seen).toContain("Designer");
    expect(seen).toContain("run-artifact");
    expect(seen).not.toMatch(/Secret hire|run-hidden|cag-hidden/);
    expect(await read("owner@example.test")).toMatch(/Secret hire/);
    // A soft-deleted employee must not become visible when normal access resolution stops finding it.
    sqlite.prepare("UPDATE org_custom_agents SET deleted_at=2 WHERE id=?").run("cag-hidden");
    expect(await read("member@example.test")).not.toMatch(/Secret hire|run-hidden|cag-hidden/);
    expect(await read("owner@example.test")).toMatch(/Secret hire|run-hidden/);
  });

  it("flags items from soft-deleted agents and excludes them from the roster", async () => {
    const { env, sqlite } = fixture();
    createAgentTable(sqlite);
    insertAgent(sqlite, "cag-1", "Designer");
    sqlite.prepare("INSERT INTO org_custom_agents (id,org_id,slug,version,config_json,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,?)")
      .run("cag-gone", "team:ws", "gone", 1, JSON.stringify({ name: "Gone" }), 1, 1, 9);
    env.WorkOrchestrator = {} as never;
    internal.fetch.mockImplementation(async (_name: string, req: Request) => {
      if (new URL(req.url).pathname !== "/internal/operational-state") return Response.json({}, { status: 404 });
      return Response.json({ runs: [{ ...artifactRun(), orgId: "team:ws", runId: "run-gone", customAgentId: "cag-gone" }], processes: [] });
    });
    const body = await (await handleLibrary(request(), env))!.json() as Body;
    expect(body.items.filter((item) => item.source.runId === "run-gone").every((item) => item.source.agentDeleted === true && item.source.agentName === "Gone")).toBe(true);
    expect(body.counts.deletedAgents).toBe(2);
    expect(body.agents).toEqual([{ id: "cag-1", name: "Designer", count: 0 }]);
  });

  it("reports agent metadata read failures as incomplete", async () => {
    const { env } = fixture();
    const real = env.AGENT_AUDIT.prepare.bind(env.AGENT_AUDIT);
    env.AGENT_AUDIT = { prepare: (sql: string) => { if (sql.includes("org_custom_agents")) throw new Error("boom"); return real(sql); } } as never;
    const body = await (await handleLibrary(request(), env))!.json() as Body;
    expect(body.incomplete).toBe(true);
    expect(body.incompleteSources).toContain("agents");
  });

  const workflowFixture = (orgId: string) => {
    const { env } = fixture();
    const routine = (id: string, name: string) => ({ id, name, prompt: name, triggers: [{ kind: "schedule", cron: "0 9 * * *" }], enabled: true });
    env.WorkOrchestrator = {} as never;
    env.Automations = {
      idFromName: () => "id",
      get: () => ({ fetch: async () => Response.json({ automations: [routine("auto-b", "Weekly digest"), routine("auto-a", "Daily sweep")] }) }),
    } as never;
    internal.fetch.mockImplementation(async (_name: string, req: Request) => {
      const path = new URL(req.url).pathname;
      if (path === "/internal/web-sessions") return Response.json({ sessions: [] });
      if (path !== "/internal/operational-state") return Response.json({}, { status: 404 });
      return Response.json({ runs: [
        { ...artifactRun(), orgId, routineRun: { automationId: "auto-b", test: false } },
        { ...artifactRun(), orgId, runId: "run-unknown", routineRun: { automationId: "auto-gone", test: false } },
      ], processes: [] });
    });
    return env;
  };
  const everyRoutine = [
    { id: "auto-a", name: "Daily sweep", count: 0 },
    { id: "auto-b", name: "Weekly digest", count: 2 },
    { id: "auto-gone", name: "Workflow auto-gone", count: 2 },
  ];

  it("lists every routine as a workflow, including ones with no items", async () => {
    const env = workflowFixture("self-hosted");
    const body = await (await handleLibrary(request("alice", "personal"), env))!.json() as Body;
    expect(body.workflows).toEqual(everyRoutine);
  });

  it("groups a team's own artifacts without names from the shared routine list", async () => {
    const env = workflowFixture("team:ws");
    const body = await (await handleLibrary(request(), env))!.json() as Body;
    expect(body.workflows).toEqual([
      { id: "auto-b", name: "Workflow auto-b", count: 2 },
      { id: "auto-gone", name: "Workflow auto-gone", count: 2 },
    ]);
    expect(body.items).toHaveLength(4);
    expect(JSON.stringify(body)).not.toMatch(/Weekly digest|Daily sweep/);
  });

  it("names a team's routines when each workspace has its own automations object", async () => {
    const env = workflowFixture("team:ws");
    env.SHIBA_SCOPED_DO = "1";
    const body = await (await handleLibrary(request(), env))!.json() as Body;
    expect(body.workflows).toEqual(everyRoutine);
  });
});

describe("library attachment route input", () => {
  it("returns 404 for a malformed percent-encoded run id without touching the orchestrator or R2", async () => {
    const { env } = fixture();
    env.WorkOrchestrator = {} as never;
    const get = vi.fn();
    env.ATTACHMENTS = { get } as never;
    const response = await handleLibrary(request("alice", "personal", "/api/library/run-attachments/%E0%A4%A/0"), env);
    expect(response?.status).toBe(404);
    expect(await response!.json()).toEqual({ error: "Attachment not found." });
    expect(get).not.toHaveBeenCalled();
    expect(internal.fetch).not.toHaveBeenCalled();
  });
});

describe("library team and shared-store scope", () => {
  const hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const bundle = (now: number) => ({ path: "out.zip", mediaType: "application/zip", bytes: 9, sha256: "c".repeat(64), downloadUrl: "/api/artifacts/signed", expiresAt: now + 60_000 });
  type Body = import("@shiba/shared").LibraryResponse;

  it("fences team-scoped records out of personal aggregation and attachment bytes", async () => {
    const { env } = fixture();
    env.WorkOrchestrator = {} as never;
    let bytesRead = 0;
    env.ATTACHMENTS = { get: async () => { bytesRead += 1; return { size: 3, arrayBuffer: async () => new TextEncoder().encode("abc").buffer as ArrayBuffer }; } } as never;
    const teamRun = { ...artifactRun(), runId: "run-team", orgId: "team:ws" };
    internal.fetch.mockImplementation(async (name: string, req: Request) => {
      const path = new URL(req.url).pathname;
      if (path === "/internal/web-sessions") return Response.json({ sessions: [] });
      if (path === "/internal/operational-state" && name === "alice") return Response.json({ runs: [artifactRun(), teamRun], processes: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    });
    const list = await (await handleLibrary(request("alice", "personal"), env))!.json() as Body;
    expect(list.items.some((item) => item.source.runId === "run-team")).toBe(false);
    expect(list.items.some((item) => item.source.runId === "run-artifact")).toBe(true);
    const denied = await handleLibrary(request("alice", "personal", "/api/library/run-attachments/run-team/0?session=default"), env);
    expect(denied?.status).toBe(404);
    expect(bytesRead).toBe(0);
  });

  it("keeps team scope metadata-only and drops other workspaces' runs", async () => {
    const { env, sqlite } = fixture();
    sqlite.exec("CREATE TABLE IF NOT EXISTS run_output_archive_reservations (id TEXT PRIMARY KEY, run_id TEXT, session_id TEXT, owner_id TEXT, state TEXT, created_at INTEGER, expires_at INTEGER)");
    sqlite.prepare("INSERT INTO run_output_archive_reservations VALUES ('arc1','run-mine','default','alice','reserved',1,?)").run(Date.now() + 60_000);
    env.WorkOrchestrator = {} as never;
    const now = Date.now();
    internal.fetch.mockImplementation(async (_name: string, req: Request) => {
      if (new URL(req.url).pathname !== "/internal/operational-state") return Response.json({}, { status: 404 });
      return Response.json({ runs: [
        { ...artifactRun(now), runId: "run-mine", orgId: "team:ws", artifactBundle: bundle(now) },
        { ...artifactRun(now), runId: "run-other", orgId: "team:other", artifactBundle: bundle(now) },
      ], processes: [] });
    });
    const body = await (await handleLibrary(request(), env))!.json() as Body;
    const runIds = new Set(body.items.map((item) => item.source.runId));
    expect(runIds.has("run-mine")).toBe(true);
    expect(runIds.has("run-other")).toBe(false);
    expect(body.items.some((item) => item.source.kind === "workspace-archive")).toBe(true);
    expect(body.items.some((item) => item.source.kind === "output-archive")).toBe(false);
    expect(body.items.filter((item) => item.source.kind !== "knowledge-file").every((item) => !item.downloadPath && !item.previewPath)).toBe(true);
  });

  it("hides untagged default-store runs from a team workspace and never exposes byte capabilities for proven ones", async () => {
    const { env } = fixture();
    env.WorkOrchestrator = {} as never;
    const now = Date.now();
    internal.fetch.mockImplementation(async () => Response.json({ runs: [
      { ...artifactRun(now), runId: "run-untagged", artifactBundle: bundle(now) },
      { ...artifactRun(now), runId: "run-owned", orgId: "team:ws", artifactBundle: bundle(now) },
      { ...artifactRun(now), runId: "run-by-workspace", teamWorkspaceId: "ws", artifactBundle: bundle(now) },
      { ...artifactRun(now), runId: "run-other-workspace", teamWorkspaceId: "other", artifactBundle: bundle(now) },
    ], processes: [] }));
    const body = await (await handleLibrary(request("alice", "team"), env))!.json() as Body;
    const runIds = new Set(body.items.map((item) => item.source.runId));
    expect(runIds.has("run-untagged")).toBe(false);
    expect(runIds.has("run-other-workspace")).toBe(false);
    expect(runIds.has("run-owned")).toBe(true);
    expect(runIds.has("run-by-workspace")).toBe(true);
    expect(body.items.filter((item) => item.source.kind !== "knowledge-file").every((item) => !item.downloadPath && !item.previewPath)).toBe(true);
    expect(JSON.stringify(body)).not.toContain("/api/artifacts/signed");
  });

  it("lists shared-store entries for personal approvers without byte links, keeping own-store links", async () => {
    const { env } = fixture();
    env.WorkOrchestrator = {} as never;
    env.DASHBOARD_APPROVERS = "alice";
    const now = Date.now();
    internal.fetch.mockImplementation(async (name: string, req: Request) => {
      const path = new URL(req.url).pathname;
      if (path === "/internal/web-sessions") return Response.json({ sessions: [] });
      if (path !== "/internal/operational-state") return Response.json({}, { status: 404 });
      if (name === "default") return Response.json({ runs: [{ ...artifactRun(now), runId: "run-shared", artifactBundle: bundle(now) }], processes: [] });
      if (name === "alice") return Response.json({ runs: [{ ...artifactRun(now), runId: "run-own", artifactBundle: bundle(now) }], processes: [] });
      return Response.json({ runs: [], processes: [] });
    });
    const body = await (await handleLibrary(request("alice", "personal"), env))!.json() as Body;
    const shared = body.items.filter((item) => item.source.runId === "run-shared");
    const own = body.items.filter((item) => item.source.runId === "run-own");
    expect(shared).toHaveLength(3);
    expect(shared.every((item) => !item.downloadPath && !item.previewPath)).toBe(true);
    expect(own.every((item) => item.downloadPath && item.previewPath !== undefined || item.source.kind === "workspace-archive")).toBe(true);
    expect(own.find((item) => item.source.kind === "workspace-archive")?.downloadPath).toBe("/api/artifacts/signed");
  });

  it("lists only output archives owned by the signed-in native account, keyed like the archive route", async () => {
    const { database, sqlite } = customAgentD1();
    databases.push(sqlite);
    const env = { AGENT_AUDIT: database } as unknown as Env;
    const insertUser = (accountId: string, email: string) =>
      sqlite.prepare(`INSERT INTO "user"(id,email,emailVerified,name,createdAt,updatedAt) VALUES(?,?,1,'Fixture',1,1)`).run(accountId, email);
    const insertArchive = (id: string, accountId: string, email: string) =>
      sqlite.prepare(`INSERT INTO run_output_archive_reservations (id,owner_id,owner_account_id,session_id,run_id,sandbox_id,job_id,digest,contract_json,max_bytes,expires_at,state,created_at)
        VALUES (?,?,?,'default',?,'sandbox',?,'d','{}',8388608,?,'reserved',1)`).run(id, email, accountId, `run-${id}`, id, Date.now() + 60_000);
    insertUser("acct-alice", "alice@example.test");
    insertUser("acct-bob", "bob@example.test");
    sqlite.prepare("INSERT INTO shiba_auth_account_policy(account_id,email,kind) VALUES('acct-alice','alice@example.test','bootstrap')").run();
    insertArchive("a".repeat(64), "acct-alice", "alice@example.test");
    insertArchive("b".repeat(64), "acct-bob", "bob@example.test");
    nativeSession.account = { accountId: "acct-alice", email: "alice@example.test" };
    env.WorkOrchestrator = {} as never;
    internal.fetch.mockImplementation(async () => Response.json({ runs: [], processes: [], sessions: [] }));
    const body = await (await handleLibrary(request("acct-alice", "personal"), env))!.json() as Body;
    const archives = body.items.filter((item) => item.source.kind === "output-archive");
    expect(archives.map((item) => item.downloadPath)).toEqual([`/api/run-output-archives/${"a".repeat(64)}`]);
    expect(body.incompleteSources ?? []).not.toContain("archives");
  });
});
