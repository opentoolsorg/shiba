#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { buildExtensions } from "./build-extensions.ts";

interface ExtensionManifest {
  manifest_version: number;
  name: string;
  version: string;
  key?: string;
  permissions: string[];
  host_permissions?: string[];
  side_panel?: { default_path?: string };
  externally_connectable?: { matches?: string[] };
}

const root = resolve(new URL("..", import.meta.url).pathname);
const source = join(root, "extensions/chrome-sidepanel-browser");
const output = join(root, "dist/chrome-sidepanel-browser");
const files = [
  "manifest.json",
  "approval.html",
  "approval.js",
  "background.js",
  "options.html",
  "panel.html",
  "panel.js",
  "policy.js",
  "style.css",
];
buildExtensions();
const expectedPermissions = ["tabs", "tabGroups", "scripting", "storage", "sidePanel"];

function sha256(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function runZip(cwd: string, archive: string) {
  const zipped = spawnSync("zip", ["-q", "-X", archive, ...files], { cwd, encoding: "utf8" });
  if (zipped.status !== 0) throw new Error(`zip failed: ${zipped.stderr || zipped.stdout}`);
}

export function loadAndValidateManifest(dir = source) {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as ExtensionManifest;
  if (manifest.manifest_version !== 3) throw new Error("Chrome extension manifest must be MV3.");
  if (manifest.side_panel?.default_path !== "panel.html") throw new Error("Chrome extension side panel entry point drifted.");
  if (JSON.stringify([...manifest.permissions].sort()) !== JSON.stringify([...expectedPermissions].sort())) {
    throw new Error("Chrome extension permissions drifted from the reviewed minimum.");
  }
  if (!manifest.externally_connectable?.matches?.includes("http://127.0.0.1/*")) throw new Error("Loopback dashboard verification match is missing.");
  if (JSON.stringify([...(manifest.host_permissions ?? [])].sort()) !== JSON.stringify(["http://*/*", "https://*/*"].sort())) throw new Error("Chrome extension host access drifted from the reviewed boundary.");
  return manifest;
}

export function buildChromeExtensionPackages({ outDir = output, store = true } = {}) {
  const manifest = loadAndValidateManifest();
  for (const file of files) {
    if (!existsSync(join(source, file))) throw new Error(`Missing Chrome extension file: ${file}`);
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const staging = mkdtempSync(join(tmpdir(), "shiba-chrome-ext-"));
  try {
    for (const file of files) copyFileSync(join(source, file), join(staging, file));
    const artifacts = [];
    const versioned = `${manifest.version.replaceAll(".", "-")}`;
    const devZip = join(outDir, `shiba-chrome-sidepanel-browser-${versioned}-unpacked.zip`);
    runZip(staging, devZip);
    artifacts.push({ kind: "unpacked-development", file: basename(devZip), sha256: sha256(devZip), includesManifestKey: true });
    if (store) {
      const storeManifest = { ...manifest };
      delete storeManifest.key;
      writeFileSync(join(staging, "manifest.json"), `${JSON.stringify(storeManifest, null, 2)}\n`);
      const storeZip = join(outDir, `shiba-chrome-sidepanel-browser-${versioned}-store-candidate.zip`);
      runZip(staging, storeZip);
      artifacts.push({ kind: "chrome-web-store-candidate", file: basename(storeZip), sha256: sha256(storeZip), includesManifestKey: false });
    }
    const evidence = { extension: manifest.name, version: manifest.version, builtAt: new Date().toISOString(), files, artifacts };
    writeFileSync(join(outDir, "packaging-manifest.json"), `${JSON.stringify(evidence, null, 2)}\n`);
    return evidence;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const result = buildChromeExtensionPackages();
  console.log(JSON.stringify(result, null, 2));
}
