#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pins from "./harness-canary-pins.json" with { type: "json" };

/** Newest-release smoke for the three primary harness CLIs. */
const lanes = [
  ["opencode", "opencode-ai", "opencode"],
  ["claude-code", "@anthropic-ai/claude-code", "claude"],
  ["codex", "@openai/codex", "codex"],
];
const maxBuffer = 128 * 1024;

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer,
    timeout: options.timeout ?? 30_000,
    killSignal: "SIGKILL",
    env: { PATH: process.env.PATH, HOME: options.home ?? tmpdir(), npm_config_cache: options.cache },
    ...options,
  });
}

function npmJson(args, cwd) {
  const result = run("npm", args, { cwd, timeout: 30_000 });
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || "npm metadata failed").slice(0, 300));
  return JSON.parse(result.stdout);
}

function smokeLane([lane, packageName, binary], root) {
  const startedAt = new Date().toISOString();
  const pinnedVersion = pins.cli[packageName]?.[1] ?? null;
  const base = join(root, lane);
  mkdirSync(base, { recursive: true });
  try {
    const metadata = npmJson(["view", `${packageName}@latest`, "version", "dist.tarball", "dist.integrity", "--json"], base);
    const version = metadata.version;
    const install = run("npm", [
      "install", "--prefix", base, "--no-audit", "--no-fund", "--loglevel=error", `${packageName}@${version}`,
    ], { cwd: base, timeout: 120_000, home: base, cache: join(root, "npm-cache") });
    if (install.status !== 0) {
      return { lane, packageName, binary, startedAt, latestVersion: version, pinnedVersion, status: "failed", reason: "newest-release-install-failed", detail: (install.stderr || install.stdout).slice(-500) };
    }
    const executable = join(base, "node_modules", ".bin", binary);
    const probe = run(executable, ["--version"], { cwd: base, timeout: 20_000, home: base });
    const output = `${probe.stdout}\n${probe.stderr}`.replaceAll(process.env.HOME ?? "", "<home>").slice(-500);
    const ok = probe.status === 0 && !probe.error && !probe.signal;
    return {
      lane, packageName, binary, startedAt, latestVersion: version, pinnedVersion,
      packageDigest: metadata["dist.integrity"] ?? null, tarball: metadata["dist.tarball"] ?? null,
      status: ok ? "passed" : "failed", reason: ok ? "newest-release-cli-started" : "newest-release-cli-startup-mismatch",
      detail: output, pinCurrent: pinnedVersion === version,
    };
  } catch (error) {
    return { lane, packageName, binary, startedAt, latestVersion: null, pinnedVersion, status: "failed", reason: "newest-release-metadata-unavailable", detail: error instanceof Error ? error.message.slice(0, 300) : "unknown" };
  }
}

const output = process.argv[2];
if (!output) throw new Error("Missing evidence output path.");
const root = join(tmpdir(), `shiba-harness-release-${Date.now()}`);
mkdirSync(root, { recursive: true });
const evidence = {
  version: 1,
  checkedAt: new Date().toISOString(),
  revision: process.argv[3] ?? null,
  run: process.argv[4] ? Number(process.argv[4]) : null,
  evidenceKind: "live-npm-newest-release-smoke",
  credentialUse: "none",
  lanes: lanes.map((lane) => smokeLane(lane, root)),
};
evidence.verdict = evidence.lanes.every((lane) => lane.status === "passed") ? "passed" : "failed";
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify({ verdict: evidence.verdict, checkedAt: evidence.checkedAt, lanes: evidence.lanes.map(({ lane, status, reason, latestVersion, pinnedVersion }) => ({ lane, status, reason, latestVersion, pinnedVersion })) }));
if (evidence.verdict !== "passed") process.exitCode = 1;
