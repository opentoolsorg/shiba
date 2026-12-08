#!/usr/bin/env node
import { readFileSync } from "node:fs";

/**
 * Vendor-boundary ratchet. Model and harness vendor names belong in the
 * provider/model/harness adapter seam (`src/harness`, `acp-providers.ts`,
 * model-connection and credential modules). The operation, policy, catalog,
 * and delegation cores below must stay vendor-neutral so a capability or run
 * action does not silently depend on one provider.
 *
 * This is intentionally a ratchet, not a claim that the whole legacy backend
 * is already clean: broad existing modules are migrated slice by slice, but
 * these core seams are enforced on every import-boundary run.
 */
const vendor = /\b(?:anthropic|openai|google|xai|claude|codex|opencode|grok|gemini)\b/i;
const vendorFreeFiles = [
  "apps/backend/src/agents/orchestrator-operations.ts",
  "apps/backend/src/mcp-run-tools.ts",
  "apps/backend/src/mcp-gateway.ts",
  "apps/backend/src/capability-catalog.ts",
  "apps/backend/src/tool-catalog.ts",
  "apps/backend/src/employee-tool-policy.ts",
  "apps/backend/src/employee-runtime-store.ts",
  "apps/backend/src/employee-delegation.ts",
];
const violations: string[] = [];
for (const file of vendorFreeFiles) {
  const source = readFileSync(file, "utf8");
  source.split("\n").forEach((line, index) => {
    if (vendor.test(line)) violations.push(`${file}:${index + 1}: vendor name outside adapter seam: ${line.trim()}`);
  });
}
if (violations.length) {
  console.error(violations.join("\n"));
  process.exit(1);
}
console.log(`vendor boundaries ok (${vendorFreeFiles.length} core files vendor-neutral)`);
