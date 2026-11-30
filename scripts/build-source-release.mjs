#!/usr/bin/env node
/**
 * Build the immutable source-release artifact consumed by @shiba/selfhost.
 * The tar is `git archive HEAD` plus a deterministic tracked-file manifest;
 * gzip output is reproducible because Node writes a zero gzip mtime.
 * Node stdlib only; never includes untracked operator state such as .env.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { parseVersion, versionString } from "./release.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST_NAME = ".shiba-source-manifest.json";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const git = (args, options = {}) => {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: options.buffer ? null : "utf8",
    maxBuffer: 512 * 1024 * 1024,
    ...options,
  });
  if (result.status !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr ?? result.error}`);
  return result.stdout;
};

function catFileBatch(objectIds) {
  const input = `${[...new Set(objectIds)].join("\n")}\n`;
  const result = spawnSync("git", ["cat-file", "--batch"], {
    cwd: root,
    input,
    encoding: null,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(`git cat-file --batch failed: ${result.stderr ?? result.error}`);
  const output = result.stdout;
  const objects = new Map();
  let offset = 0;
  while (offset < output.length) {
    const newline = output.indexOf(0x0a, offset);
    if (newline === -1) throw new Error("truncated git cat-file header");
    const header = output.toString("utf8", offset, newline);
    const [oid, type, sizeText] = header.split(" ");
    offset = newline + 1;
    if (type === "missing") continue;
    const size = Number(sizeText);
    if (!Number.isSafeInteger(size) || offset + size >= output.length + 1)
      throw new Error("truncated git cat-file object");
    objects.set(oid, output.subarray(offset, offset + size));
    offset += size;
    if (output[offset] !== 0x0a) throw new Error("truncated git cat-file object terminator");
    offset += 1;
  }
  return objects;
}

/**
 * Manifest entries describe the exact commit being archived, not whatever an
 * operator happens to have dirty in the working tree. `git ls-files -s` gives
 * the index blob identity and `cat-file --batch` reads those blob bytes.
 */
export function trackedFileManifest(versionInput, commit) {
  const version = versionString(parseVersion(versionInput));
  const raw = git(["ls-files", "-sz"], { encoding: null, buffer: true });
  const entries = raw
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .sort()
    .map((entry) => {
      const tab = entry.indexOf("\t");
      const meta = entry.slice(0, tab).split(" ");
      return { path: entry.slice(tab + 1), oid: meta[1] };
    });
  if (entries.some((entry) => !entry.path || !/^[0-9a-f]{40}$/.test(entry.oid))) {
    throw new Error("git ls-files returned an unexpected binary entry shape");
  }
  const blobs = catFileBatch(entries.map((entry) => entry.oid));
  const files = entries.map((entry) => {
    const body = blobs.get(entry.oid);
    if (!body) throw new Error(`git object missing for ${entry.path}`);
    return { path: entry.path, bytes: body.length, sha256: sha256(body) };
  });
  return {
    schema: "shiba-source-manifest/v1",
    version,
    tag: `v${version}`,
    commit,
    files,
  };
}

export function buildSourceRelease(versionInput, outdir) {
  const version = versionString(parseVersion(versionInput));
  const commit = git(["rev-parse", "HEAD"]).trim();
  const manifest = trackedFileManifest(version, commit);
  mkdirSync(outdir, { recursive: true });
  writeFileSync(MANIFEST_NAME, `${JSON.stringify(manifest, null, 2)}\n`);
  try {
    const tar = git(
      [
        "archive",
        "--format=tar",
        `--prefix=shiba-${version}/`,
        `--add-file=${MANIFEST_NAME}`,
        "HEAD",
      ],
      { encoding: null, buffer: true },
    );
    const artifact = gzipSync(tar, { level: 9 });
    const artifactName = `shiba-source-v${version}.tar.gz`;
    const artifactPath = resolve(outdir, artifactName);
    writeFileSync(artifactPath, artifact, { mode: 0o644 });
    const digest = sha256(artifact);
    writeFileSync(`${artifactPath}.sha256`, `${digest}  ${artifactName}\n`, { mode: 0o644 });
    writeFileSync(
      resolve(outdir, `shiba-source-v${version}.manifest.json`),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { mode: 0o644 },
    );
    return { artifactPath, digest, manifest, bytes: artifact.length };
  } finally {
    rmSync(MANIFEST_NAME, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, outdir = "release-dist"] = process.argv.slice(2);
  if (!version) {
    console.error("usage: node scripts/build-source-release.mjs <version> [outdir]");
    process.exit(2);
  }
  try {
    const result = buildSourceRelease(version, outdir);
    console.log(`${result.artifactPath}\nsha256=${result.digest}\nbytes=${result.bytes}`);
  } catch (error) {
    console.error(`  ✗ ${error.message}`);
    process.exit(1);
  }
}
