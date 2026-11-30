import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));

test("manifest keeps reviewed permissions and stable extension key", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(typeof manifest.key, "string");
  assert.deepEqual(manifest.permissions.sort(), ["scripting", "sidePanel", "storage", "tabGroups", "tabs"].sort());
  assert.deepEqual(manifest.host_permissions.sort(), ["http://*/*", "https://*/*"].sort());
  assert.equal(manifest.side_panel.default_path, "panel.html");
  assert.ok(manifest.externally_connectable.matches.some((match) => match.startsWith("https://")));
});
