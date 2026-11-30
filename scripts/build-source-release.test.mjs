import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildSourceRelease } from "./build-source-release.mjs";
import { extractTarGz } from "../packages/selfhost/lib/tar.js";

test("source release artifact is deterministic-shaped, checksummed, and safely extractable", {
  timeout: 30000,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "shiba-source-release-test-"));
  const out = mkdtempSync(join(tmpdir(), "shiba-source-extract-test-"));
  try {
    const result = buildSourceRelease("0.1.0", dir);
    assert.equal(result.bytes > 1024 * 1024, true);
    assert.equal(
      readFileSync(`${result.artifactPath}.sha256`, "utf8"),
      `${result.digest}  shiba-source-v0.1.0.tar.gz\n`,
    );
    const entries = extractTarGz(readFileSync(result.artifactPath), out, { stripComponents: 1 });
    assert.ok(entries.length > 3000);
    assert.equal(existsSync(join(out, ".shiba-source-manifest.json")), true);
    assert.equal(existsSync(join(out, "scripts/setup.mjs")), true);
    assert.equal(existsSync(join(out, ".env")), false);
    const manifest = JSON.parse(readFileSync(join(out, ".shiba-source-manifest.json"), "utf8"));
    assert.equal(manifest.schema, "shiba-source-manifest/v1");
    assert.equal(manifest.version, "0.1.0");
    assert.equal(
      manifest.files.some((file) => file.path === ".env"),
      false,
    );
    const setupEntry = manifest.files.find((file) => file.path === "scripts/setup.mjs");
    const setupSha = createHash("sha256")
      .update(readFileSync(join(out, "scripts/setup.mjs")))
      .digest("hex");
    assert.equal(setupEntry.sha256, setupSha);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});
