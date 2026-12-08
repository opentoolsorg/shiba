import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { helpText, parseArgs } from "../src/lib/cli.ts";
import {
  childEnv,
  type InstallOptions,
  type InstallState,
  inferWorkerHostname,
  install,
  parseSha256Sidecar,
  readInstallState,
  resolveRelease,
  sourceArtifactUrl,
} from "../src/lib/installer.ts";
import { buildTar, extractTarGz } from "../src/lib/tar.ts";

function tempdir() {
  return mkdtempSync(join(tmpdir(), "shiba-selfhost-"));
}

type FetchRelease = NonNullable<InstallOptions["fetchImpl"]>;
type CapturedRun = { args: string[]; env: NodeJS.ProcessEnv };

function gz(entries: Parameters<typeof buildTar>[0]) {
  return gzipSync(buildTar(entries));
}

test("parseArgs defaults to install and handles plan/yes/dir", () => {
  assert.deepEqual(parseArgs([]), {
    command: "install",
    options: { dir: "shiba", yes: false, planOnly: false },
  });
  assert.deepEqual(parseArgs(["install", "--dir", "target", "--yes", "--plan"]).options, {
    dir: "target",
    yes: true,
    planOnly: true,
  });
  assert.equal(parseArgs([`--sha256=${"a".repeat(64)}`]).options.sha256, "a".repeat(64));
  assert.throws(() => parseArgs(["--sha256=bad"]), /64-character hex/);
  assert.throws(() => parseArgs(["--unknown"]), /unknown argument/);
});

test("release derivation uses the exact package version and stable/edge channels", () => {
  assert.equal(
    sourceArtifactUrl("0.2.0"),
    "https://github.com/opentoolsorg/shiba/releases/download/v0.2.0/shiba-source-v0.2.0.tar.gz",
  );
  assert.equal(resolveRelease("0.2.0").channel, "stable");
  assert.equal(resolveRelease("0.2.0-rc.1").channel, "edge");
  assert.throws(() => resolveRelease("bad"), /invalid release version/);
});

test("sha256 sidecar parser accepts the conventional format only", () => {
  const digest = "a".repeat(64);
  assert.equal(parseSha256Sidecar(`${digest}  shiba-source-v0.2.0.tar.gz\n`), digest);
  assert.throws(() => parseSha256Sidecar("not-a-digest"), /malformed/);
});

test("tar extraction strips the release root and writes normal files", () => {
  const dir = tempdir();
  try {
    const archive = gz([
      { name: "shiba-0.2.0/", type: "dir" },
      { name: "shiba-0.2.0/package.json", body: '{"name":"shiba"}' },
      { name: "shiba-0.2.0/scripts/setup.ts", body: "console.log('setup')", mode: 0o755 },
    ]);
    const entries = extractTarGz(archive, join(dir, "out"));
    assert.deepEqual(
      entries.map((entry) => entry.path),
      ["package.json", "scripts/setup.ts"],
    );
    assert.equal(readFileSync(join(dir, "out/package.json"), "utf8"), '{"name":"shiba"}');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tar extraction rejects traversal, absolute paths, links, and device entries", () => {
  const dir = tempdir();
  try {
    for (const entries of [
      [{ name: "root/../evil", body: "x" }],
      [{ name: "/root/absolute", body: "x" }],
    ]) {
      assert.throws(() => extractTarGz(gz(entries), join(dir, "out")), /unsafe|escapes/);
    }

    for (const type of ["1", "2"]) {
      const linked = buildTar([{ name: "root/file", body: "x", tarType: type }]);
      assert.throws(
        () => extractTarGz(gzipSync(linked), join(dir, `out-${type}`)),
        /unsupported archive entry type/,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tar extraction rejects traversal through PAX paths and GNU long names", () => {
  const dir = tempdir();
  const paxRecord = (value: string) => {
    const body = `path=${value}
`;
    let len = body.length + 4;
    for (let digits = 1; digits < 8; digits += 1) {
      len = body.length + String(len).length + 1;
    }
    return `${len} ${body}`;
  };
  try {
    const pax = gz([
      { name: "root/x", tarType: "x", body: paxRecord("../evil") },
      { name: "root/file", body: "x" },
    ]);
    assert.throws(() => extractTarGz(pax, join(dir, "pax")), /unsafe archive path/);
    const long = gz([
      { name: "root/l", tarType: "L", body: "../evil-long" },
      { name: "root/file", body: "x" },
    ]);
    assert.throws(() => extractTarGz(long, join(dir, "long")), /unsafe archive path/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("archive extraction enforces gzip expansion and truncation limits", () => {
  const dir = tempdir();
  try {
    const bomb = gzipSync(Buffer.alloc(2 * 1024 * 1024));
    assert.throws(
      () => extractTarGz(bomb, join(dir, "bomb"), { maxBytes: 1024 * 1024 }),
      /size limit/,
    );
    const truncated = gzipSync(buildTar([{ name: "root/file", body: "x" }]).subarray(0, 700));
    assert.throws(
      () => extractTarGz(truncated, join(dir, "truncated")),
      /truncated|unsupported|invalid tar/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("childEnv is allowlisted and does not forward ambient provider credentials", () => {
  const env = childEnv({
    PATH: "/bin",
    HOME: "/home/test",
    OPENAI_API_KEY: "canary-openai",
    ANTHROPIC_API_KEY: "canary-anthropic",
    GITHUB_TOKEN: "canary-github",
    CLOUDFLARE_API_TOKEN: "canary-cloudflare",
  });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.CLOUDFLARE_API_TOKEN, "canary-cloudflare");
  for (const canary of ["canary-openai", "canary-anthropic", "canary-github"]) {
    assert.equal(Object.values(env).includes(canary), false);
  }
});

test("inferWorkerHostname reads only the non-secret deployment host values", () => {
  const dir = tempdir();
  try {
    writeFileSync(
      join(dir, ".env"),
      'GITHUB_TOKEN=canary\nWORKER_HOSTNAME="shiba.example.workers.dev"\n',
      { mode: 0o600 },
    );
    assert.equal(inferWorkerHostname(dir), "shiba.example.workers.dev");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("plan mode prints the release actions without creating installer state", async () => {
  const dir = tempdir();
  const lines: string[] = [];
  try {
    const target = join(dir, "install");
    const result = await install({
      dir: target,
      packageVersion: "0.2.0",
      planOnly: true,
      io: {
        log: (line) => lines.push(line),
        warn: () => {},
        input: process.stdin,
        output: process.stdout,
      },
    });
    assert.equal(result.planned, true);
    assert.equal(existsSync(join(target, ".installer/state.json")), false);
    assert.match(lines.join("\n"), /download\/verify source/);
    assert.match(lines.join("\n"), /secrets are never requested/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("full install state machine resumes meaningful step state with mocked cloud-local steps", async () => {
  const base = tempdir();
  const target = join(base, "install");
  const lines: string[] = [];
  const artifact = gz([
    { name: "shiba-0.2.0/", type: "dir" },
    { name: "shiba-0.2.0/package.json", body: "{}" },
  ]);
  const sha = createHash("sha256").update(artifact).digest("hex");
  const calls: string[] = [];
  const fetchImpl: FetchRelease = async (url) => {
    calls.push(url);
    if (url.endsWith(".sha256")) return new Response(`${sha}  shiba-source-v0.2.0.tar.gz\n`);
    return new Response(artifact, {
      status: 200,
      headers: { "content-length": String(artifact.length) },
    });
  };
  try {
    const result = await install({
      dir: target,
      packageVersion: "0.2.0",
      yes: true,
      fetchImpl,
      preflightImpl: () => [],
      preparePnpmImpl: async () => ({ command: "pnpm", env: {} }),
      runImpl: async (_cmd, args, { cwd }) => {
        if (args[0] === "run")
          writeFileSync(
            join(cwd, ".env"),
            "SHIBA_SELF_HOST=1\nWORKER_HOSTNAME=shiba.example.workers.dev\n",
            { mode: 0o600 },
          );
      },
      healthImpl: async (host) => ({ url: `https://${host}/internal/health`, attempts: 1 }),
      io: {
        log: (line) => lines.push(line),
        warn: () => {},
        input: process.stdin,
        output: process.stdout,
      },
    });
    assert.equal(result.installed, true);
    assert.equal(result.host, "shiba.example.workers.dev");
    const state = readInstallState(target) as InstallState;
    assert.deepEqual(Object.values(state.steps), [
      "complete",
      "complete",
      "complete",
      "complete",
      "complete",
      "complete",
    ]);
    assert.equal(state.release.artifactSha256, sha);
    assert.equal(JSON.stringify(state).includes("canary"), false);
    assert.equal(existsSync(join(target, "app/package.json")), true);
    assert.ok(calls.some((url) => url.endsWith(".sha256")));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("resume skips completed steps after a bootstrap failure and preserves .env", async () => {
  const base = tempdir();
  const target = join(base, "install");
  const artifact = gz([
    { name: "shiba-0.2.0/", type: "dir" },
    { name: "shiba-0.2.0/package.json", body: "{}" },
  ]);
  const sha = createHash("sha256").update(artifact).digest("hex");
  const fetches: string[] = [];
  const runs: CapturedRun[] = [];
  let failBootstrap = true;
  const fetchImpl: FetchRelease = async (url) => {
    fetches.push(url);
    if (url.endsWith(".sha256")) return new Response(`${sha}  artifact\n`);
    return new Response(artifact, { status: 200 });
  };
  const runImpl: NonNullable<InstallOptions["runImpl"]> = async (_cmd, args, { cwd, env }) => {
    runs.push({ args, env });
    if (args[0] === "run") {
      writeFileSync(
        join(cwd, ".env"),
        "SHIBA_SELF_HOST=1\nWORKER_HOSTNAME=resume.example.workers.dev\nGITHUB_TOKEN=canary\n",
        { mode: 0o600 },
      );
      if (failBootstrap) throw new Error("bootstrap simulated failure");
    }
  };
  const common = {
    dir: target,
    packageVersion: "0.2.0",
    yes: true,
    fetchImpl,
    preflightImpl: () => [],
    preparePnpmImpl: async () => ({
      command: "pnpm",
      env: { PATH: "/bin", CLOUDFLARE_API_TOKEN: "cf-canary" },
    }),
    healthImpl: async (host) => ({ url: `https://${host}/internal/health`, attempts: 1 }),
    io: { log: () => {}, warn: () => {}, input: process.stdin, output: process.stdout },
  } satisfies InstallOptions;
  try {
    await assert.rejects(install({ ...common, runImpl }), /bootstrap simulated failure/);
    assert.equal(readFileSync(join(target, "app/.env"), "utf8").includes("canary"), true);
    assert.equal((readInstallState(target) as InstallState).steps.bootstrap, "failed");
    const fetchCount = fetches.length;
    failBootstrap = false;
    runs.length = 0;
    const result = await install({ ...common, runImpl });
    assert.equal(result.installed, true);
    assert.equal(fetches.length, fetchCount, "completed download must not be fetched again");
    assert.equal(
      runs.some((run) => run.args[0] === "install"),
      false,
      "completed dependency install must be skipped",
    );
    assert.equal(runs.filter((run) => run.args[0] === "run").length, 1, "bootstrap reruns once");
    assert.equal(readFileSync(join(target, "app/.env"), "utf8").includes("canary"), true);
    assert.deepEqual(Object.values((readInstallState(target) as InstallState).steps), [
      "complete",
      "complete",
      "complete",
      "complete",
      "complete",
      "complete",
    ]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("Cloudflare credentials are withheld from dependency lifecycle scripts but kept for deploy steps", async () => {
  const base = tempdir();
  const target = join(base, "install");
  const artifact = gz([
    { name: "shiba-0.2.0/", type: "dir" },
    { name: "shiba-0.2.0/package.json", body: "{}" },
  ]);
  const sha = createHash("sha256").update(artifact).digest("hex");
  const envs: CapturedRun[] = [];
  const fetchImpl: FetchRelease = async (url) =>
    url.endsWith(".sha256")
      ? new Response(`${sha}  artifact\n`)
      : new Response(artifact, { status: 200 });
  try {
    await install({
      dir: target,
      packageVersion: "0.2.0",
      yes: true,
      fetchImpl,
      preflightImpl: () => [],
      preparePnpmImpl: async () => ({
        command: "pnpm",
        env: { PATH: "/bin", CLOUDFLARE_API_TOKEN: "cf-canary" },
      }),
      runImpl: async (_cmd, args, { cwd, env }) => {
        envs.push({ args, env });
        if (args[0] === "run")
          writeFileSync(
            join(cwd, ".env"),
            "SHIBA_SELF_HOST=1\nWORKER_HOSTNAME=env.example.workers.dev\n",
            { mode: 0o600 },
          );
      },
      healthImpl: async () => ({
        url: "https://env.example.workers.dev/internal/health",
        attempts: 1,
      }),
      io: { log: () => {}, warn: () => {}, input: process.stdin, output: process.stdout },
    });
    const dependency = envs.find((run) => run.args[0] === "install") as CapturedRun;
    const bootstrap = envs.find((run) => run.args[0] === "run") as CapturedRun;
    assert.equal(dependency.env.CLOUDFLARE_API_TOKEN, undefined);
    assert.equal(bootstrap.env.CLOUDFLARE_API_TOKEN, "cf-canary");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("digest mismatch fails before extraction and records a sanitized failed step", async () => {
  const base = tempdir();
  const target = join(base, "install");
  const artifact = gz([{ name: "shiba-0.2.0/package.json", body: "{}" }]);
  const fetchImpl: FetchRelease = async (url) => {
    if (url.endsWith(".sha256")) return new Response(`${"0".repeat(64)}  artifact\n`);
    return new Response(artifact, { status: 200 });
  };
  try {
    await assert.rejects(
      install({
        dir: target,
        packageVersion: "0.2.0",
        yes: true,
        fetchImpl,
        preflightImpl: () => [],
        io: { log: () => {}, warn: () => {}, input: process.stdin, output: process.stdout },
      }),
      /SHA-256 mismatch/,
    );
    const state = readInstallState(target) as InstallState;
    assert.equal(state.steps.download, "failed");
    assert.equal(state.steps.extract, "pending");
    assert.equal(existsSync(join(target, "app")), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("help is explicit that unscoped npx shiba is a different package", () => {
  assert.match(helpText(), /@shiba\/selfhost/);
  assert.match(helpText(), /unrelated markdown previewer/);
});
