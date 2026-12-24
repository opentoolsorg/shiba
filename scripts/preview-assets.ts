/** Checks the built dashboard files before a preview upload, and the served files after it. */
import { createHash } from "node:crypto";
import { readFile, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";

const fail = (message) => { throw new Error(message); };
const sha = (value) => createHash("sha256").update(value).digest("hex");

export async function inspectAssets(directory) {
  const files = [];
  const visit = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name), stat = await lstat(full);
      if (stat.isSymbolicLink()) fail("Asset symlinks are prohibited.");
      if (stat.isDirectory()) { await visit(full); continue; }
      if (!stat.isFile() || /^(?:\.env(?:\..*)?|\.dev\.vars.*|wrangler\..*|_worker\.js)$/.test(entry.name) || /\.(?:pem|key)$/i.test(entry.name)) fail("Unsafe public asset file.");
      files.push([full.slice(directory.length + 1), stat.size]);
      if (files.length > 20_000) fail("Asset manifest is too large.");
    }
  };
  await visit(directory);
  if (!files.some(([name]) => name === "app/index.html") || files.reduce((n, row) => n + row[1], 0) > 128 * 1024 * 1024) fail("Missing dashboard build or excessive assets.");
}

export async function verifyHttpBuildAt(directory, origin, fetcher = fetch) {
  if (!/^https:\/\/shiba-ai-coworker-pr-[1-9]\d*\.[a-z0-9-]+\.workers\.dev$/.test(origin)) fail("Only a preview workers.dev origin may be probed");
  const get = (path) => fetcher(`${origin}${path}`, { redirect: "error", headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(30_000) });
  // Probe an unmatched protected path. Reading retained runs can wake work if
  // authentication is misconfigured, which is precisely what this checks.
  const privateApi = await get("/api/__shiba_preview_auth_probe__");
  if (privateApi.status !== 401) fail("Anonymous preview API is not locked; stop and inspect authentication.");
  const index = await readFile(join(directory, "app/index.html"));
  const entries = [...new Set([...index.toString("utf8").matchAll(/(?:src|href)=["'](\/[^"']+\.(?:js|css))["']/g)].map((match) => match[1]))];
  if (!entries.length || entries.length > 20 || entries.some((path) => !/^\/assets\/[a-zA-Z0-9_./-]+\.(?:js|css)$/.test(path) || path.includes("..")))
    fail("Dashboard entrypoint manifest is missing or unreviewed.");
  for (const [urlPath, filePath, expected] of [["/app/", "app/index.html", index], ...entries.map((path) => [path, path.slice(1)])]) {
    const body = expected ?? await readFile(join(directory, filePath));
    if (body.length > 16 * 1024 * 1024) fail("Static entrypoint exceeds the verification bound.");
    const response = await get(urlPath);
    if (response.status !== 200) fail(`Preview static entrypoint failed (${response.status}): ${urlPath}`);
    const reader = response.body?.getReader();
    if (!reader) fail("Preview static entrypoint returned no body.");
    const chunks = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > body.length) fail(`Preview static entrypoint differs from the reviewed build: ${urlPath}`);
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    if (size !== body.length || sha(Buffer.concat(chunks)) !== sha(body)) fail(`Preview static entrypoint differs from the reviewed build: ${urlPath}`);
  }
  return { anonymousApiStatus: 401, dashboardHtmlVerified: true, staticEntrypointsVerified: entries.length };
}
