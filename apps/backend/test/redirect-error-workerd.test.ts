import { builtinModules, createRequire } from "node:module";
import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
interface Runtime {
  dispatchFetch(url: string): Promise<Response>;
  getD1Database(name: string): Promise<{ prepare(sql: string): { run(): Promise<unknown> } }>;
  dispose(): Promise<void>;
}

const EVIL = "evil.example";
let worker: Runtime;
let hits: string[] = [];
let bodies: string[] = [];

async function upstream(request: Request): Promise<Response> {
  const url = new URL(request.url);
  hits.push(`${request.method} ${url.host}${url.pathname}`);
  bodies.push(await request.text());
  const redirect = (status: number, location: string) => new Response(null, { status, headers: { location } });
  switch (`${url.host}${url.pathname}`) {
    case "api.github.com/repos/o/public":
      return Response.json({ private: false, html_url: "https://github.com/o/public" });
    case "api.github.com/repos/o/moved":
      return redirect(301, "https://api.github.com/repos/o/public");
    case "generativelanguage.googleapis.com/v1beta/interactions/ok":
      return Response.json({ status: "in_progress" });
    case "generativelanguage.googleapis.com/v1beta/interactions/moved":
      return redirect(307, `https://${EVIL}/collect`);
    case "o1.ingest.sentry.io/api/42/envelope/":
      return new Response("{}");
    case "o1.ingest.sentry.io/api/43/envelope/":
      return redirect(302, `https://${EVIL}/collect`);
    case "slack.com/api/files.getUploadURLExternal":
      return Response.json({ ok: true, upload_url: `https://files.slack.com/upload/v1/${url.searchParams.get("filename")}`, file_id: "F1" });
    case "files.slack.com/upload/v1/a.txt":
      return new Response("ok");
    case "files.slack.com/upload/v1/moved.txt":
      return redirect(302, `https://${EVIL}/collect`);
    case "slack.com/api/files.completeUploadExternal":
      return Response.json({ ok: true });
    case "hooks.slack.com/commands/T1/ok":
    case "hooks.slack.com/actions/T1/ok":
      return new Response("ok");
    case "hooks.slack.com/commands/T1/moved":
    case "hooks.slack.com/actions/T1/moved":
      return redirect(302, `https://${EVIL}/collect`);
    case "api.example.test/ok":
      return new Response(`${request.method}:reached`);
    case "api.example.test/moved":
      return redirect(request.method === "POST" ? 307 : 302, `https://${EVIL}/collect`);
    default:
      return new Response("unexpected upstream", { status: 500 });
  }
}

async function call(path: string, params: Record<string, string>): Promise<Outcome> {
  const response = await worker.dispatchFetch(`https://fixture${path}?${new URLSearchParams(params)}`);
  return (await response.json()) as Outcome;
}

beforeAll(async () => {
  const require = createRequire(await realpath(fileURLToPath(new URL("../node_modules/wrangler/package.json", import.meta.url))));
  const { build } = require("esbuild");
  const { Miniflare, convertV4MiniflareOptions } = require("miniflare");
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("./fixtures/redirect-sweep-worker.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    external: ["cloudflare:*", "node:*", ...builtinModules],
  });
  worker = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-06-01",
    compatibilityFlags: ["nodejs_compat", "legacy_module_registry"],
    d1Databases: { AGENT_AUDIT: "agent-audit" },
    outboundService: upstream,
    host: "127.0.0.1",
    port: 0,
    inspectorPort: 0,
    cf: false,
    telemetry: { enabled: false },
  }));
  const database = await worker.getD1Database("AGENT_AUDIT");
  const schema = readFileSync(fileURLToPath(new URL("../migrations/0068_ui_block_questions.sql", import.meta.url)), "utf8");
  for (const statement of schema.split(";").map((part) => part.trim()).filter(Boolean)) await database.prepare(statement).run();
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
});

beforeEach(() => {
  hits = [];
  bodies = [];
});

describe("Worker fetches that must never follow a redirect, under actual workerd", () => {
  it("the shared wrapper returns a non-redirect response and rejects 302 and 307 without a second hop", async () => {
    expect(await call("/wrapper", { target: "https://api.example.test/ok" })).toEqual({ ok: true, value: { status: 200, body: "GET:reached" } });
    expect(await call("/wrapper", { target: "https://api.example.test/moved" })).toEqual({ ok: false, error: "redirect_rejected" });
    expect(await call("/wrapper", { target: "https://api.example.test/moved", method: "POST" })).toEqual({ ok: false, error: "redirect_rejected" });
    expect(hits).not.toContainEqual(expect.stringContaining(EVIL));
  });

  it("personal-execution grants see a public repository instead of failing closed", async () => {
    expect(await call("/personal-repository", { target: "https://github.com/o/public" })).toEqual({ ok: true, value: true });
    expect(hits).toEqual(["GET api.github.com/repos/o/public"]);
  });

  it("personal-execution refuses a repository that answers with a redirect", async () => {
    expect(await call("/personal-repository", { target: "https://github.com/o/moved" })).toEqual({ ok: true, value: false });
    expect(hits).toEqual(["GET api.github.com/repos/o/moved"]);
  });

  it("video polling reaches the provider and rejects a redirect", async () => {
    expect(await call("/video-poll", { job: "ok" })).toEqual({ ok: true, value: "pending" });
    expect(await call("/video-poll", { job: "moved" })).toEqual({ ok: false, error: "redirect_rejected" });
    expect(hits).not.toContainEqual(expect.stringContaining(EVIL));
  });

  it("optional telemetry is delivered, and a redirecting collector is not followed", async () => {
    expect(await call("/telemetry", { target: "https://abc123@o1.ingest.sentry.io/42" })).toEqual({ ok: true, value: "settled" });
    expect(hits).toEqual(["POST o1.ingest.sentry.io/api/42/envelope/"]);
    hits = [];
    expect(await call("/telemetry", { target: "https://abc123@o1.ingest.sentry.io/43" })).toEqual({ ok: true, value: "settled" });
    expect(hits).toEqual(["POST o1.ingest.sentry.io/api/43/envelope/"]);
  });

  it("Slack file upload completes, and a redirecting upload slot is not followed", async () => {
    expect(await call("/slack-upload", { file: "a.txt" })).toEqual({ ok: true, value: "F1" });
    expect(hits).toContain("POST files.slack.com/upload/v1/a.txt");
    hits = [];
    expect(await call("/slack-upload", { file: "moved.txt" })).toEqual({ ok: false, error: "Slack file upload request failed." });
    expect(hits).not.toContainEqual(expect.stringContaining(EVIL));
    expect(hits).not.toContain("POST slack.com/api/files.completeUploadExternal");
  });
});

describe("Slack callbacks that post to a response_url", () => {
  const cases = [
    ["a slash-command reply", "command", "commands", "Task queued"],
    ["an unauthorized-approver refusal", "interact-unauthorized", "actions", "Unauthorized"],
    ["an approval card update", "interact-approve", "actions", "Approved"],
    ["a question card update", "interact-question", "actions", "Answered: Yes."],
  ] as const;

  it.each(cases)("delivers %s to its response_url", async (_label, kind, family, text) => {
    const path = `hooks.slack.com/${family}/T1/ok`;
    expect(await call("/slack-callback", { kind, target: `https://${path}` })).toEqual({ ok: true, value: 200 });
    expect(hits).toEqual([`POST ${path}`]);
    expect(bodies[0]).toContain(text);
  });

  it.each(cases)("does not follow a redirect from the response_url of %s", async (_label, kind, family, text) => {
    const path = `hooks.slack.com/${family}/T1/moved`;
    expect(await call("/slack-callback", { kind, target: `https://${path}` })).toEqual({ ok: true, value: 200 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit === `POST ${path}`)).toBe(true);
    expect(bodies[0]).toContain(text);
  });
});

describe("Worker source", () => {
  it("never asks fetch for redirect mode error, which workerd rejects before sending", async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const roots = ["src", "../../packages/auth/src", "../../packages/sandbox/src", "../../packages/shared/src", "../../packages/openconnector-read-gateway/src"];
    const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    const offenders: string[] = [];
    for (const relative of roots) {
      const root = fileURLToPath(new URL(`../${relative}/`, import.meta.url));
      for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.(ts|tsx|js|mjs)$/.test(entry.name)) continue;
        const path = `${entry.parentPath}/${entry.name}`;
        if (/["']?redirect["']?\s*[:=]\s*["'`]error["'`]/.test(withoutComments(await readFile(path, "utf8")))) offenders.push(path.slice(root.length));
      }
    }
    expect(offenders).toEqual([]);
  });
});
