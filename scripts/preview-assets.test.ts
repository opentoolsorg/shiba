import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectAssets, verifyHttpBuildAt } from "./preview-assets.ts";

test("checks built assets and rejects secret files and symlink escapes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "preview-assets-test-"));
  try {
    await mkdir(join(dir, "app")); await writeFile(join(dir, "app/index.html"), "<html>New build</html>");
    await inspectAssets(dir);
    await writeFile(join(dir, ".env"), "PRIVATE=never-upload");
    await assert.rejects(inspectAssets(dir), /Unsafe public asset/);
    await rm(join(dir, ".env")); await symlink("/outside", join(dir, "escape"));
    await assert.rejects(inspectAssets(dir), /symlinks/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("post-deploy HTTP proof requires locked API and exact built HTML/entrypoint bytes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "preview-http-test-"));
  try {
    await mkdir(join(dir, "app")); await mkdir(join(dir, "assets"));
    const html = '<html><link href="/assets/app.css"/><script src="/assets/app.js"></script></html>';
    await writeFile(join(dir, "app/index.html"), html); await writeFile(join(dir, "assets/app.css"), "body{}"); await writeFile(join(dir, "assets/app.js"), "new build");
    const replies = new Map([["/api/__shiba_preview_auth_probe__", [401, "Unauthorized"]], ["/app/", [200, html]], ["/assets/app.css", [200, "body{}"]], ["/assets/app.js", [200, "new build"]]]);
    const hostname = "shiba-ai-coworker-pr-277.preview.workers.dev";
    const verify = () => verifyHttpBuildAt(dir, `https://${hostname}`, fetcher);
    const fetcher = async (url, options) => {
      assert.equal(new URL(url).hostname, hostname); assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, undefined);
      const [status, body] = replies.get(new URL(url).pathname);
      return new Response(body, { status });
    };
    assert.deepEqual(await verify(), { anonymousApiStatus: 401, dashboardHtmlVerified: true, staticEntrypointsVerified: 2 });
    for (const origin of ["https://app.example.com", "https://shiba-ai-coworker-dogfood.preview.workers.dev", "http://shiba-ai-coworker-pr-277.preview.workers.dev"]) await assert.rejects(verifyHttpBuildAt(dir, origin, fetcher), /Only a preview/);
    replies.set("/api/__shiba_preview_auth_probe__", [404, "Unmatched route"]);
    await assert.rejects(verify(), /not locked/);
    replies.set("/api/__shiba_preview_auth_probe__", [401, "Unauthorized"]); replies.set("/assets/app.js", [200, "old build"]);
    await assert.rejects(verify(), /differs/);
    replies.set("/assets/app.js", [404, "Missing"]);
    await assert.rejects(verify(), /entrypoint failed/);
    await writeFile(join(dir, "app/index.html"), '<script src="/assets/../private.js"></script>');
    await assert.rejects(verify(), /unreviewed/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
