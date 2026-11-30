import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MACHINE_BYPASS_PATHS } from "../src/deploy-plan.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// The alchemy deployment contract and the installer's machine-caller bypass list
// must stay identical: any path in one but not the other either breaks machine
// callers on installer-provisioned deployments or silently diverges from the
// pinned artifact contract.
function alchemyBypassPaths(): string[] {
  const source = readFileSync(join(ROOT, "alchemy.run.ts"), "utf8");
  const match = /ACCESS_BYPASS_PATHS\s*=\s*\[([\s\S]*?)\];/.exec(source);
  assert.ok(match, "ACCESS_BYPASS_PATHS array not found in alchemy.run.ts");
  const body = match[1];
  if (typeof body !== "string") throw new Error("capture group missing");
  return Array.from(body.matchAll(/"([^"]*)"/g), (m) => m[1] as string).filter((s) => s.startsWith("/"));
}

test("installer bypass list mirrors the alchemy deployment contract", () => {
  const alchemy = alchemyBypassPaths();
  const installer = [...MACHINE_BYPASS_PATHS];
  assert.deepEqual(
    [...installer].sort(),
    [...alchemy].sort(),
    "MACHINE_BYPASS_PATHS diverges from alchemy ACCESS_BYPASS_PATHS",
  );
});

test("versioned v1 bearer surface is bypassed for mobile and CLI callers", () => {
  assert.ok(MACHINE_BYPASS_PATHS.includes("/api/v1"));
  assert.ok(MACHINE_BYPASS_PATHS.includes("/api/v1/*"));
});

test("self-authenticating agent-host surface is bypassed", () => {
  assert.ok(MACHINE_BYPASS_PATHS.includes("/api/agent-host/*"));
});
