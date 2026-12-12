import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { handleKnowledgeOutputs } from "../src/knowledge/knowledge-outputs-routes.js";
import { insertFileRecord } from "../src/files/files-store.js";
import { MAX_DOCUMENT_BYTES, saveGeneratedDocument, unsafePageMarkup } from "../src/tools/document-gen.js";
import { saveOfficeFile } from "../src/tools/office-gen.js";

vi.mock("../src/request-auth.js", async (original) => ({ ...await original<typeof import("../src/request-auth.js")>(), resolveRequestIdentity: async (request: Request) => ({ authorized: request.headers.has("x-test-user"), userId: request.headers.get("x-test-user") }) }));
vi.mock("../src/org-request-auth.js", () => ({ resolveOrgForApiRequest: async () => ({ orgId: "team:ws", workspace: { workspaceId: "ws" } }) }));

const databases: Array<{ close(): void }> = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

function fixture() {
  const { database, sqlite } = customAgentD1({ bare: true });
  databases.push(sqlite);
  for (const name of ["0050_files_notes.sql", "0062_media_generations.sql"]) sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
  sqlite.exec("CREATE TABLE run_output_archive_reservations (id TEXT, run_id TEXT, created_at INTEGER, owner_id TEXT, state TEXT, expires_at INTEGER)");
  const objects = new Map<string, Uint8Array>();
  const put = vi.fn(async (key: string, bytes: Uint8Array) => { objects.set(key, bytes); return {}; });
  const remove = vi.fn(async (key: string) => { objects.delete(key); });
  const env = { FILES: { put, delete: remove }, AGENT_AUDIT: database } as unknown as Env;
  return { env, sqlite, objects, put, remove };
}
const context = { runId: "chat-1", userId: "alice", workspaceId: "ws" };
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const list = (env: Env, query: string, user = "alice") => handleKnowledgeOutputs(new Request(`https://app.test/api/outputs${query}`, { headers: { "x-test-user": user } }), env)
  .then(async (response) => (await response!.json()) as { items: Array<{ id: string; title: string; mime: string; documentKind?: string }> });

describe("generated reports", () => {
  it("saves the Markdown with an escaped source list as a private file and returns no storage key or body", async () => {
    const { env, sqlite, objects } = fixture();
    const result = await saveGeneratedDocument(env, "report", {
      title: "Q3 market brief",
      markdown: "# Q3 market brief\n\nDemand grew [1]. <script>alert(1)</script>",
      sources: [{ title: "Survey [draft]", url: "https://example.test/survey?q=1" }, { title: "Interview notes" }],
    }, context);
    expect(result).toMatchObject({ ok: true, kind: "report", title: "Q3 market brief", mime: "text/markdown", sourceCount: 2, artifactId: expect.stringMatching(/^file_[a-f0-9]{24}$/) });
    expect(JSON.stringify(result)).not.toMatch(/generated-documents|Demand grew/);
    const row = sqlite.prepare("SELECT name, mime, scope, created_by, ingestion_state, r2_key, size FROM files").get() as Record<string, unknown>;
    expect(row).toMatchObject({ name: "Q3 market brief.md", mime: "text/markdown", scope: "personal", created_by: "alice", ingestion_state: "done" });
    expect(String(row.r2_key)).toMatch(/^generated-documents\/ws\/[0-9a-f-]+\.md$/);
    const saved = text(objects.get(String(row.r2_key)));
    expect(saved).toContain("Demand grew [1].");
    expect(saved).toContain("## Sources\n\n1. [Survey \\[draft\\]](https://example.test/survey?q=1)\n2. Interview notes\n");
    expect(row.size).toBe(new TextEncoder().encode(saved).byteLength);
  });

  it.each([
    [{ title: "", markdown: "x" }, "title"],
    [{ title: "Two\nlines", markdown: "x" }, "one-line"],
    [{ title: "Brief", markdown: "x", sources: [{ title: "Bad", url: "javascript:alert(1)" }] }, "http or https"],
    [{ title: "Brief", markdown: "x", sources: [{ title: "Creds", url: "https://user:pw@example.test" }] }, "http or https"],
    [{ title: "Brief", markdown: "x", extra: true }, ""],
  ])("refuses invalid input before storage: %j", async (input, message) => {
    const { env, put } = fixture();
    const result = await saveGeneratedDocument(env, "report", input, context);
    expect(result.ok).toBe(false);
    if (message) expect(JSON.stringify(result)).toMatch(new RegExp(message, "i"));
    expect(put).not.toHaveBeenCalled();
  });

  it("counts the final UTF-8 bytes against the limit", async () => {
    const { env, put } = fixture();
    const result = await saveGeneratedDocument(env, "report", { title: "Long", markdown: "é".repeat(MAX_DOCUMENT_BYTES / 2 + 1) }, context);
    expect(result).toEqual({ ok: false, error: "Keep the report under 128 KB." });
    expect(put).not.toHaveBeenCalled();
  });

  it("needs a signed-in user and storage", async () => {
    const { env, put } = fixture();
    expect(await saveGeneratedDocument(env, "report", { title: "Brief", markdown: "x" }, { runId: "r" })).toMatchObject({ ok: false });
    expect(await saveGeneratedDocument({ AGENT_AUDIT: env.AGENT_AUDIT } as Env, "report", { title: "Brief", markdown: "x" }, context)).toMatchObject({ ok: false });
    expect(put).not.toHaveBeenCalled();
  });

  it("removes the stored bytes when the file record cannot be written", async () => {
    const { env, sqlite, objects, remove } = fixture();
    sqlite.exec("CREATE TRIGGER fail_files BEFORE INSERT ON files BEGIN SELECT RAISE(FAIL, 'nope'); END");
    expect(await saveGeneratedDocument(env, "report", { title: "Brief", markdown: "x" }, context)).toEqual({ ok: false, error: "Your report could not be saved. Please try again." });
    expect(remove).toHaveBeenCalledOnce();
    expect(objects.size).toBe(0);
  });
});

describe("generated pages", () => {
  it("saves a static page with a restrictive policy and returns its preview path", async () => {
    const { env, sqlite, objects } = fixture();
    const html = "<!doctype html><html><head><title>Launch</title><style>body{color:#123}</style></head><body><h1>Launch</h1><img src=\"data:image/png;base64,AAAA\" alt=\"\"><a href=\"https://example.test\">More</a></body></html>";
    const result = await saveGeneratedDocument(env, "page", { title: "Launch page", html }, context);
    expect(result).toMatchObject({ ok: true, kind: "page", mime: "text/html", previewPath: expect.stringMatching(/^\/api\/files\/file_[a-f0-9]{24}\/preview$/) });
    const row = sqlite.prepare("SELECT name, mime, r2_key FROM files").get() as { name: string; mime: string; r2_key: string };
    expect(row).toMatchObject({ name: "Launch page.html", mime: "text/html" });
    expect(text(objects.get(row.r2_key))).toContain("<head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\"><title>");
  });

  it("applies the workspace brand kit: colors and font as overridable defaults and the logo inline", async () => {
    const { env, sqlite, objects } = fixture();
    sqlite.exec(readFileSync(new URL("../migrations/0099_workspace_behaviour.sql", import.meta.url), "utf8"));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);
    sqlite.prepare(`INSERT INTO workspace_behaviour_settings (org_id,brand_primary_color,brand_font_family,logo_r2_key,logo_mime,logo_bytes,logo_sha256,logo_uploaded_at,version,updated_by,updated_at)
      VALUES ('team:ws_${"c".repeat(24)}','#112233','Inter','workspace-brand/logo','image/png',9,'abc',1,1,'o',1)`).run();
    objects.set("workspace-brand/logo", png);
    (env as unknown as { FILES: { get(key: string): Promise<unknown> } }).FILES.get = async (key: string) => objects.has(key) ? { arrayBuffer: async () => objects.get(key)!.slice().buffer } : null;
    const html = "<!doctype html><html><head><style>h1{color:red}</style></head><body><h1>Launch</h1></body></html>";
    expect(await saveGeneratedDocument(env, "page", { title: "Branded", html }, { ...context, workspaceId: `ws_${"c".repeat(24)}` })).toMatchObject({ ok: true });
    const row = sqlite.prepare("SELECT r2_key FROM files").get() as { r2_key: string };
    const saved = text(objects.get(row.r2_key));
    expect(saved).toContain("--brand-primary:#112233;");
    expect(saved).toContain('body{font-family:"Inter",system-ui,sans-serif}');
    expect(saved.indexOf("data-shiba-brand")).toBeLessThan(saved.indexOf("h1{color:red}"));
    expect(saved).toContain(`<body><img class="shiba-brand-logo" alt="" src="data:image/png;base64,${btoa(String.fromCharCode(...png))}"><h1>`);
    // Apart from the page policy itself, the branding adds nothing the static-page check refuses.
    expect(unsafePageMarkup(saved.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ""))).toBeNull();
  });

  it.each([
    ["<p>hi</p><script>alert(1)</script>", "script"],
    ["<SCRIPT src=x></SCRIPT>", "script"],
    ["<body onload=\"steal()\">", "event handler"],
    ["<a href=\"javascript:alert(1)\">x</a>", "javascript:"],
    ["<img src=\"https://tracker.test/p.gif\">", "external sources"],
    ["<img srcset=\"https://tracker.test/p.gif 2x\">", "external sources"],
    ["<style>@import url(https://x.test/a.css);</style>", "@import"],
    ["<div style=\"background:url(https://x.test/a.png)\"></div>", "url()"],
    ["<meta http-equiv=\"refresh\" content=\"0;url=https://x.test\">", "meta"],
    ["<form action=\"https://x.test\"><input name=a></form>", "form"],
    ["<iframe src=\"https://x.test\"></iframe>", "embed"],
    ["<base href=\"https://x.test/\">", "base"],
  ])("refuses active or remote markup before storage: %s", async (html, label) => {
    expect(unsafePageMarkup(html)).toContain(label);
    const { env, put } = fixture();
    expect(await saveGeneratedDocument(env, "page", { title: "Page", html }, context)).toMatchObject({ ok: false, error: expect.stringContaining("Make the page static") });
    expect(put).not.toHaveBeenCalled();
  });
});

describe("charts in generated pages", () => {
  const revenue = { id: "revenue", type: "bar", title: "Revenue", categories: ["Q1", "Q2"], series: [{ name: "2026", values: [3, 5] }] };

  it("draws each placed chart as inline SVG inside the page policy", async () => {
    const { env, sqlite, objects } = fixture();
    const result = await saveGeneratedDocument(env, "page", { title: "Results", html: "<h1>Results</h1>{{chart:revenue}}<p>Done</p>", charts: [revenue] }, context);
    expect(result).toMatchObject({ ok: true, kind: "page" });
    const saved = text(objects.get((sqlite.prepare("SELECT r2_key FROM files").get() as { r2_key: string }).r2_key));
    expect(saved).toMatch(/<h1>Results<\/h1><svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]*aria-label="Revenue"/);
    expect(saved).not.toContain("{{chart:");
    expect(saved).not.toMatch(/<script|\son[a-z]+=/i);
  });

  it.each([
    ["<h1>Results</h1>", [revenue], "Place each chart"],
    ["{{chart:revenue}}{{chart:costs}}", [revenue], "No chart has the id costs"],
    ["{{chart:revenue}}", [revenue, revenue], "different id"],
  ])("refuses unplaced, unknown or repeated charts before storage: %s", async (html, charts, message) => {
    const { env, put } = fixture();
    expect(await saveGeneratedDocument(env, "page", { title: "Results", html, charts }, context)).toMatchObject({ ok: false, error: expect.stringContaining(message) });
    expect(put).not.toHaveBeenCalled();
  });
});

describe("Outputs lists generated documents", () => {
  it("lists generated spreadsheets, decks, Word documents and charts under Documents, not Images", async () => {
    const { env } = fixture();
    const chart = { type: "pie", categories: ["A"], series: [{ name: "All", values: [1] }] };
    await saveOfficeFile(env, "spreadsheet", { title: "Budget", sheets: [{ name: "One", rows: [[1]] }] }, context);
    await saveOfficeFile(env, "presentation", { title: "Deck", slides: [{ kind: "title", title: "Hi" }] }, context);
    await saveOfficeFile(env, "document", { title: "Memo", blocks: [{ kind: "paragraph", text: "Hi" }] }, context);
    await saveOfficeFile(env, "chart", { title: "Mix", chart }, context);
    const documents = await list(env, "?type=document");
    expect(documents.items.map((item) => [item.title, item.documentKind]).sort()).toEqual([
      ["Budget.xlsx", "spreadsheet"], ["Deck.pptx", "presentation"], ["Memo.docx", "document"], ["Mix.svg", "chart"],
    ]);
    expect((await list(env, "?type=image")).items).toEqual([]);
  });

  it("shows only the caller's generated reports and pages under Documents, never ordinary uploads", async () => {
    const { env } = fixture();
    const report = await saveGeneratedDocument(env, "report", { title: "Brief", markdown: "x" }, context);
    const page = await saveGeneratedDocument(env, "page", { title: "Landing", html: "<h1>Hi</h1>" }, context);
    await saveGeneratedDocument(env, "report", { title: "Bob's brief", markdown: "x" }, { ...context, userId: "bob" });
    for (const [name, mime] of [["notes.md", "text/markdown"], ["site.html", "text/html"]] as const) {
      await insertFileRecord(env, { workspaceId: "ws", scope: "personal", name, mime, size: 1, r2Key: `files/ws/${name}`, sha256: "a".repeat(64), createdBy: "alice", ingestionState: "done" });
    }
    await insertFileRecord(env, { workspaceId: "ws", scope: "personal", name: "fake.md", mime: "text/markdown", size: 1, r2Key: "files/ws/generated-documents/fake.md", sha256: "a".repeat(64), createdBy: "alice", ingestionState: "done" });
    const ids = (items: Array<{ id: string }>) => items.map((item) => item.id).sort();
    const documents = await list(env, "?type=document");
    expect(ids(documents.items)).toEqual([report, page].map((item) => (item as { artifactId: string }).artifactId).sort());
    expect(documents.items.map((item) => [item.title, item.documentKind]).sort()).toEqual([["Brief.md", "report"], ["Landing.html", "page"]]);
    expect(ids((await list(env, "")).items)).toEqual(ids(documents.items));
    expect((await list(env, "?type=image")).items).toEqual([]);
    expect((await list(env, "?type=document", "bob")).items.map((item) => item.title)).toEqual(["Bob's brief.md"]);
  });
});
