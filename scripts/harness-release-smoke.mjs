#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pins from "./harness-canary-pins.json" with { type: "json" };

/** Newest-release smoke for the three primary harness CLIs. */
const lanes = [
  ["opencode", "opencode-ai", "opencode"],
  ["claude-code", "@anthropic-ai/claude-code", "claude"],
  ["codex", "@openai/codex", "codex"],
];
const maxBuffer = 128 * 1024;
const defaultIsolatedUser = "shiba-canary";

function spawnOptions(options = {}) {
  return {
    encoding: "utf8",
    maxBuffer,
    timeout: options.timeout ?? 30_000,
    killSignal: "SIGKILL",
    cwd: options.cwd,
  };
}

function isolatedUserName(user) {
  const selected = user ?? defaultIsolatedUser;
  if (!/^[a-z_][a-z0-9_-]*$/.test(selected) || selected === "root" || selected === userInfo().username) {
    throw new Error("Release smoke requires a non-root isolated user distinct from the evidence writer.");
  }
  return selected;
}

export function isolatedInvocation(command, args, options = {}) {
  const user = isolatedUserName(options.user);
  const environment = [
    `PATH=${options.path ?? process.env.PATH ?? ""}`,
    `HOME=${options.home ?? tmpdir()}`,
    ...(options.cache ? [`npm_config_cache=${options.cache}`] : []),
  ];
  return {
    command: "sudo",
    args: ["-n", "-H", "-u", user, "env", "-i", ...environment, command, ...args],
  };
}

function runTrusted(command, args, options = {}, spawn = spawnSync) {
  return spawn(command, args, {
    ...spawnOptions(options),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: options.home ?? tmpdir(),
      ...(options.cache ? { npm_config_cache: options.cache } : {}),
    },
  });
}

function runIsolated(command, args, options = {}, spawn = spawnSync) {
  const invocation = isolatedInvocation(command, args, options);
  return spawn(invocation.command, invocation.args, {
    ...spawnOptions(options),
    env: { PATH: process.env.PATH ?? "" },
  });
}

function npmJson(args, trustedState, spawn) {
  const result = runTrusted("npm", args, {
    cwd: trustedState,
    home: trustedState,
    cache: join(trustedState, "cache"),
    timeout: 30_000,
  }, spawn);
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || "npm metadata failed").slice(0, 300));
  return JSON.parse(result.stdout);
}

function smokeLane([lane, packageName, binary], root, user, trustedState, spawn) {
  const startedAt = new Date().toISOString();
  const pinnedVersion = pins.cli[packageName]?.[1] ?? null;
  const base = join(root, lane);
  try {
    const metadata = npmJson(["view", `${packageName}@latest`, "version", "dist.tarball", "dist.integrity", "--json"], trustedState, spawn);
    const version = metadata.version;
    const install = runIsolated("npm", [
      "install", "--prefix", base, "--no-audit", "--no-fund", "--loglevel=error", `${packageName}@${version}`,
    ], { cwd: base, timeout: 120_000, home: base, cache: join(root, "npm-cache"), user }, spawn);
    if (install.status !== 0) {
      return { lane, packageName, binary, startedAt, latestVersion: version, pinnedVersion, status: "failed", reason: "newest-release-install-failed", detail: (install.stderr || install.stdout).slice(-500) };
    }
    const executable = join(base, "node_modules", ".bin", binary);
    const probe = runIsolated(executable, ["--version"], { cwd: base, timeout: 20_000, home: base, user }, spawn);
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

function cleanupIsolatedProcesses(user, spawn) {
  const cleanup = runTrusted("sudo", ["-n", "pkill", "-u", user], { timeout: 10_000 }, spawn);
  if (cleanup.error || ![0, 1].includes(cleanup.status)) {
    throw new Error(`Could not stop isolated release-smoke processes: ${(cleanup.stderr || cleanup.error?.message || "cleanup failed").slice(0, 300)}`);
  }
}

export function prepareEvidenceOutput(output) {
  if (!output) throw new Error("Missing evidence output path.");
  const directory = dirname(output);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stats = statSync(directory);
  const owner = process.geteuid?.();
  if (owner !== undefined && stats.uid !== owner) {
    throw new Error("Evidence output directory must be owned by the trusted release-smoke writer.");
  }
  if ((stats.mode & 0o077) !== 0) {
    throw new Error("Evidence output directory must be private (0700) before untrusted package execution.");
  }
}

export function writeReleaseEvidence(output, evidence) {
  writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  chmodSync(output, 0o600);
}

export function runReleaseSmoke(output, revision, runNumber, options = {}) {
  prepareEvidenceOutput(output);
  const spawn = options.spawn ?? spawnSync;
  const user = isolatedUserName(options.user);
  const trustedState = join(dirname(output), "trusted-npm");
  mkdirSync(trustedState, { recursive: true, mode: 0o700 });
  const root = join(tmpdir(), `shiba-harness-release-${randomUUID()}`);
  const workspace = runIsolated("mkdir", ["-p", ...lanes.map(([lane]) => join(root, lane))], {
    cwd: tmpdir(), home: tmpdir(), user,
  }, spawn);
  if (workspace.error || workspace.status !== 0) {
    throw new Error(`Could not create the isolated release-smoke workspace: ${(workspace.stderr || workspace.error?.message || "setup failed").slice(0, 300)}`);
  }
  const evidence = {
    version: 1,
    checkedAt: new Date().toISOString(),
    revision: revision ?? null,
    run: runNumber ? Number(runNumber) : null,
    evidenceKind: "live-npm-newest-release-smoke",
    credentialUse: "none",
    executionIsolation: {
      kind: "linux-user",
      packageExecutionUser: user,
      evidenceWriterUser: userInfo().username,
      evidenceProtection: "directory-0700-before-execution-file-0600",
      processCleanup: "isolated-user-processes-terminated-between-lanes",
    },
    lanes: lanes.map((lane) => {
      const result = smokeLane(lane, root, user, trustedState, spawn);
      cleanupIsolatedProcesses(user, spawn);
      return result;
    }),
  };
  evidence.verdict = evidence.lanes.every((lane) => lane.status === "passed") ? "passed" : "failed";
  writeReleaseEvidence(output, evidence);
  return evidence;
}

const invokedAsScript = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedAsScript) {
  const output = process.argv[2];
  const evidence = runReleaseSmoke(output, process.argv[3] ?? null, process.argv[4] ?? null);
  console.log(JSON.stringify({ verdict: evidence.verdict, checkedAt: evidence.checkedAt, lanes: evidence.lanes.map(({ lane, status, reason, latestVersion, pinnedVersion }) => ({ lane, status, reason, latestVersion, pinnedVersion })) }));
  if (evidence.verdict !== "passed") process.exitCode = 1;
}
