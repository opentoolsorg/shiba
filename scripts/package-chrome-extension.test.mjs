import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildChromeExtensionPackages, loadAndValidateManifest } from "./package-chrome-extension.mjs";

test("chrome extension packaging emits reviewed development and store-candidate archives", () => {
  const outDir = mkdtempSync(join(tmpdir(), "shiba-chrome-package-test-"));
  try {
    const result = buildChromeExtensionPackages({ outDir });
    assert.equal(result.extension, "Shiba Chrome browser");
    assert.deepEqual(result.artifacts.map((artifact) => artifact.kind), ["unpacked-development", "chrome-web-store-candidate"]);
    for (const artifact of result.artifacts) assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
    const evidence = JSON.parse(readFileSync(join(outDir, "packaging-manifest.json"), "utf8"));
    assert.equal(evidence.version, loadAndValidateManifest().version);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
