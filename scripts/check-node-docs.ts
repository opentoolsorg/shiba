#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const versionPattern = /Node(?:\.js)?\s+(?:version\s+)?(?:v)?(\d+\.\d+(?:\.\d+)?)(?:\+|\s|\.|,|;|\)|$)/g;

function normalize(version: string) {
  const parts = version.split(".").map((part) => Number(part));
  while (parts.length < 3) parts.push(0);
  return parts.join(".");
}

function compare(a: string, b: string) {
  const aa = a.split(".").map(Number);
  const bb = b.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (aa[index] !== bb[index]) return aa[index]! - bb[index]!;
  }
  return 0;
}

function requiredFloor(packageText: string) {
  const pkg = JSON.parse(packageText) as { engines?: { node?: string } };
  const match = /^>=\s*v?(\d+\.\d+\.\d+)$/.exec(pkg.engines?.node ?? "");
  if (!match) throw new Error(`Unsupported engines.node range: ${pkg.engines?.node ?? "missing"}`);
  return match[1]!;
}

export function checkRoot(root: string) {
  const floor = requiredFloor(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const docsDir = path.join(root, "apps/web/src/content/docs/docs");
  const failures: string[] = [];
  for (const name of fs.readdirSync(docsDir).filter((entry) => entry.endsWith(".md"))) {
    const file = path.join(docsDir, name);
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const match of line.matchAll(versionPattern)) {
        const found = normalize(match[1]!);
        if (compare(found, floor) !== 0) {
          failures.push(`${path.relative(root, file)}:${index + 1} names Node ${match[1]}, but package.json requires >=${floor}`);
        }
      }
    });
  }
  return { floor, failures };
}

function selfTest() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "shiba-node-docs-check-"));
  const docs = path.join(root, "apps/web/src/content/docs/docs");
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ engines: { node: ">=22.23.4" } }));
  fs.writeFileSync(path.join(docs, "fixture.md"), "Use Node.js 22.13.0+ for local development.\n");
  const result = checkRoot(root);
  fs.rmSync(root, { recursive: true, force: true });
  if (!result.failures.some((failure) => failure.includes("fixture.md:1"))) {
    throw new Error("check-node-docs self-test did not reject stale documentation");
  }
}

if (process.argv.includes("--self-test")) {
  selfTest();
  console.log("check-node-docs self-test passed");
  process.exit(0);
}

const result = checkRoot(process.cwd());
if (result.failures.length > 0) {
  console.error(result.failures.join("\n"));
  process.exit(1);
}
console.log(`Node documentation matches engines.node >=${result.floor}`);
