import assert from "node:assert/strict";
import test from "node:test";
import { ACCESS_BYPASS_PATHS } from "../../../scripts/stage-config.ts";
import { MACHINE_BYPASS_PATHS } from "../src/deploy-plan.ts";

// The self-host deployment contract and the installer's machine-caller bypass list
// must stay identical: any path in one but not the other either breaks machine
// callers on installer-provisioned deployments or silently diverges from the
// pinned artifact contract.
test("installer bypass list mirrors the self-host deployment contract", () => {
  assert.deepEqual(
    [...MACHINE_BYPASS_PATHS].sort(),
    [...ACCESS_BYPASS_PATHS].sort(),
    "MACHINE_BYPASS_PATHS diverges from ACCESS_BYPASS_PATHS in scripts/stage-config.ts",
  );
});

test("versioned v1 bearer surface is bypassed for mobile and CLI callers", () => {
  assert.ok(MACHINE_BYPASS_PATHS.includes("/api/v1"));
  assert.ok(MACHINE_BYPASS_PATHS.includes("/api/v1/*"));
});

test("self-authenticating agent-host surface is bypassed", () => {
  assert.ok(MACHINE_BYPASS_PATHS.includes("/api/agent-host/*"));
});
