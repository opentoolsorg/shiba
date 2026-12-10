import { type SpawnSyncOptionsWithStringEncoding, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { extractTarGz } from "./tar.ts";

export const PACKAGE_NAME = "@shiba/selfhost";
export const DEFAULT_DIR = "shiba";
export const ARTIFACT_MAX_BYTES = 512 * 1024 * 1024;
export const EXTRACT_MAX_BYTES = 1024 * 1024 * 1024;

const STEP_IDS = [
  "download",
  "extract",
  "dependencies",
  "bootstrap",
  "migrations",
  "health",
] as const;

type StepId = (typeof STEP_IDS)[number];
type StepStatus = "pending" | "running" | "complete" | "failed";
type Release = ReturnType<typeof resolveRelease>;
type ReleaseOverrides = { version?: string; channel?: string; url?: string; sha256?: string };
type InstallPlan = { dir: string; release: Release };

export type InstallState = {
  version: number;
  package: string;
  release: Pick<Release, "version" | "tag" | "channel"> & { artifactSha256: string | null };
  installedAt: string | null;
  updatedAt: string;
  steps: Record<StepId, StepStatus>;
  lastError?: string;
};

export type InstallIO = {
  log: (line: string) => void;
  warn: (line: string) => void;
  input: NodeJS.ReadStream;
  output: NodeJS.WritableStream;
};

type FetchRelease = (url: string, init?: RequestInit) => Promise<Response>;
type RunOptions = { cwd: string; env: NodeJS.ProcessEnv };

export type InstallOptions = {
  dir?: string;
  packageVersion: string;
  release?: ReleaseOverrides;
  planOnly?: boolean;
  yes?: boolean;
  io: InstallIO;
  preflightImpl?: typeof preflight;
  fetchImpl?: FetchRelease;
  preparePnpmImpl?: typeof preparePnpm;
  runImpl?: (cmd: string, args: string[], options: RunOptions) => Promise<void>;
  healthImpl?: typeof verifyHealth;
};

const PASSTHROUGH_ENV = new Set([
  "PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "CI",
  "NODE_OPTIONS",
  "PNPM_HOME",
  "COREPACK_HOME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "NODE_EXTRA_CA_CERTS",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_EMAIL",
  "CLOUDFLARE_API_KEY",
  "SANDBOX_IMAGE",
  "ALCHEMY_PROFILE",
  "ALCHEMY_STATE_BACKEND",
]);

export class InstallerError extends Error {
  code: string;
  constructor(message: string, code = "installer") {
    super(message);
    this.code = code;
  }
}

export function sourceArtifactUrl(version: string) {
  return `https://github.com/opentoolsorg/shiba/releases/download/v${version}/shiba-source-v${version}.tar.gz`;
}

export function parseSha256Sidecar(text: unknown) {
  const match = /^([a-f0-9]{64})\s+\*?\S+\s*$/im.exec(String(text).trim());
  if (!match) throw new InstallerError("release checksum file is malformed", "release-digest");
  return (match[1] as string).toLowerCase();
}

export function resolveRelease(pkgVersion: unknown, overrides: ReleaseOverrides = {}) {
  const version = String(overrides.version ?? pkgVersion ?? "").trim();
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new InstallerError(
      `installer package has invalid release version ${JSON.stringify(version)}`,
      "release-version",
    );
  }
  return {
    version,
    tag: `v${version}`,
    channel: overrides.channel ?? (version.includes("-") ? "edge" : "stable"),
    url: overrides.url ?? sourceArtifactUrl(version),
    sha256: overrides.sha256?.toLowerCase() ?? null,
  };
}

export function childEnv(ambient = process.env) {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(ambient)) {
    if (value !== undefined && PASSTHROUGH_ENV.has(key)) out[key] = value;
  }
  return out;
}

export function envWithoutCloudflareCredentials(env: NodeJS.ProcessEnv) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith("CLOUDFLARE_")));
}

function installerRoot(dir: string) {
  return resolve(dir, ".installer");
}

function statePath(dir: string) {
  return resolve(installerRoot(dir), "state.json");
}

function writeJsonAtomic(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // chmod is best-effort on platforms with different permission models.
  }
}

export function readInstallState(dir: string): InstallState | null {
  try {
    return JSON.parse(readFileSync(statePath(dir), "utf8")) as InstallState | null;
  } catch {
    return null;
  }
}

export function emptyState(release: Release): InstallState {
  return {
    version: 1,
    package: PACKAGE_NAME,
    release: {
      version: release.version,
      tag: release.tag,
      channel: release.channel,
      artifactSha256: release.sha256,
    },
    installedAt: null,
    updatedAt: new Date().toISOString(),
    steps: Object.fromEntries(STEP_IDS.map((id) => [id, "pending"])) as InstallState["steps"],
  };
}

export function writeInstallState(dir: string, state: InstallState) {
  state.updatedAt = new Date().toISOString();
  writeJsonAtomic(statePath(dir), state);
}

function sanitizeError(error: unknown) {
  return String(error instanceof Error ? error.message : error)
    .replace(/[A-Za-z0-9_-]{32,}/g, "<redacted>")
    .slice(0, 240);
}

async function confirmInstall(plan: InstallPlan, io: InstallIO & { yes?: boolean }) {
  if (io.yes) return;
  if (!io.input.isTTY) {
    throw new InstallerError(
      "install is interactive; re-run with --yes after reviewing the plan, or use --plan",
      "confirmation",
    );
  }
  const rl = createInterface({ input: io.input, output: io.output });
  try {
    const answer = (
      await rl.question(
        "Type INSTALL to download this release and mutate Cloudflare through bootstrap: ",
      )
    ).trim();
    if (answer !== "INSTALL") throw new InstallerError("installation cancelled", "cancelled");
  } finally {
    rl.close();
  }
}

function nodeVersionOk(version = process.version) {
  const [major, minor, patch] = version.replace(/^v/, "").split(".").map(Number);
  return major! > 22 || (major === 22 && (minor! > 23 || (minor === 23 && patch! >= 4)));
}

function commandOk(
  cmd: string,
  args: string[],
  options: Partial<SpawnSyncOptionsWithStringEncoding> = {},
) {
  const result = spawnSync(cmd, args, {
    encoding: "utf8",
    stdio: "pipe",
    env: childEnv(),
    ...options,
  });
  return result.status === 0;
}

export function preflight({ docker = true } = {}) {
  const findings = [];
  if (!nodeVersionOk()) findings.push(`Node.js >=22.23.4 is required (found ${process.version})`);
  if (docker && !commandOk("docker", ["info"])) {
    findings.push(
      "Docker daemon is required because first deploys build the sandbox container image",
    );
  }
  return findings;
}

function fileSha256(file: string) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

async function downloadToFile(
  url: string,
  file: string,
  expectedSha256: string | null,
  maxBytes: number,
  fetchImpl: FetchRelease,
) {
  mkdirSync(dirname(file), { recursive: true });
  const response = await fetchImpl(url, { redirect: "follow" });
  if (!response.ok || !response.body)
    throw new InstallerError(`download failed with HTTP ${response.status}`, "download");
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > maxBytes)
    throw new InstallerError("source artifact exceeds the download size limit", "download-size");
  const hash = createHash("sha256");
  let seen = 0;
  const counting = async function* () {
    for await (const chunk of Readable.fromWeb(
      response.body as NonNullable<Response["body"]>,
    ) as AsyncIterable<Buffer>) {
      seen += chunk.length;
      if (seen > maxBytes)
        throw new InstallerError(
          "source artifact exceeds the download size limit",
          "download-size",
        );
      hash.update(chunk);
      yield chunk;
    }
  };
  await pipeline(counting(), createWriteStream(file, { mode: 0o600 }));
  const digest = hash.digest("hex");
  if (expectedSha256 && digest !== expectedSha256) {
    throw new InstallerError(
      `source artifact SHA-256 mismatch (expected ${expectedSha256}, got ${digest})`,
      "release-digest",
    );
  }
  return digest;
}

async function fetchSha256(url: string, fetchImpl: FetchRelease) {
  const response = await fetchImpl(`${url}.sha256`, { redirect: "follow" });
  if (!response.ok)
    throw new InstallerError(
      `release checksum download failed with HTTP ${response.status}`,
      "release-digest",
    );
  return parseSha256Sidecar(await response.text());
}

function runInherited(cmd: string, args: string[], { cwd, env }: RunOptions) {
  return new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, { cwd, env, stdio: "inherit", shell: false });
    child.on("error", rejectPromise);
    child.on("exit", (code, signal) => {
      if (code === 0) resolvePromise();
      else
        rejectPromise(
          new InstallerError(`${cmd} ${args.join(" ")} exited ${code ?? signal}`, "child"),
        );
    });
  });
}

async function preparePnpm(
  dir: string,
  io: InstallIO,
): Promise<{ command: string; env: NodeJS.ProcessEnv }> {
  const shimDir = resolve(installerRoot(dir), "bin");
  mkdirSync(shimDir, { recursive: true });
  const corepack = spawnSync("corepack", ["enable", "--install-directory", shimDir], {
    encoding: "utf8",
    env: childEnv(),
  });
  if (corepack.status === 0) {
    return {
      command: resolve(shimDir, process.platform === "win32" ? "pnpm.cmd" : "pnpm"),
      env: { ...childEnv(), PATH: `${shimDir}:${process.env.PATH ?? ""}` },
    };
  }
  if (commandOk("pnpm", ["--version"])) {
    io.warn("corepack shim setup failed; using the pnpm already on PATH");
    return { command: "pnpm", env: childEnv() };
  }
  throw new InstallerError(
    "corepack/pnpm is required; install Node.js with Corepack or pnpm 12+",
    "pnpm",
  );
}

function parseEnvValue(path: string, key: string) {
  try {
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const match = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`).exec(line);
      if (!match) continue;
      let value = match[1]!.trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      )
        value = value.slice(1, -1);
      return value;
    }
  } catch {
    // Missing .env simply means hostname cannot be inferred.
  }
  return "";
}

export function inferWorkerHostname(appDir: string) {
  const envPath = resolve(appDir, ".env");
  const configured = parseEnvValue(envPath, "WORKER_HOSTNAME");
  if (configured) return configured.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const worker = parseEnvValue(envPath, "WORKER_NAME") || "shiba-ai-coworker";
  const subdomain = parseEnvValue(envPath, "WORKERS_SUBDOMAIN");
  return subdomain ? `${worker}.${subdomain}.workers.dev` : "";
}

async function verifyHealth(host: string, fetchImpl: FetchRelease, attempts = 20) {
  if (!host)
    throw new InstallerError(
      "WORKER_HOSTNAME is not recorded in .env; health verification cannot be inferred",
      "health-host",
    );
  const url = `https://${host}/internal/health`;
  let last = "unreachable";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
      if (response.ok) return { url, attempts: attempt + 1 };
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1500));
  }
  throw new InstallerError(`/internal/health did not become healthy (${last})`, "health");
}

function printPlan(plan: InstallPlan, out: InstallIO) {
  out.log("\nShiba self-host install plan");
  out.log(`  release:   ${plan.release.tag} (${plan.release.channel})`);
  out.log(`  artifact:  ${plan.release.url}`);
  out.log(
    `  sha256:    ${plan.release.sha256 ?? "downloaded from the release .sha256 sidecar before extraction"}`,
  );
  out.log(`  directory: ${plan.dir}`);
  out.log(
    "  actions:   download/verify source, install pinned dependencies, run interactive bootstrap, apply remote D1 migrations, verify /internal/health",
  );
  out.log(
    "  writes:    install directory only, plus Cloudflare/Wrangler/Alchemy auth profiles if you choose browser sign-in",
  );
  out.log(
    "  secrets:   application secrets are never requested here; bootstrap writes .env without printing values\n",
  );
}

export async function install(options: InstallOptions) {
  const io = options.io;
  const dir = resolve(options.dir ?? DEFAULT_DIR);
  const appDir = resolve(dir, "app");
  const release = resolveRelease(options.packageVersion, options.release ?? {});
  const plan = { dir, release };
  printPlan(plan, io);
  if (options.planOnly) return { planned: true, dir, release };

  const findings = (options.preflightImpl ?? preflight)();
  if (findings.length)
    throw new InstallerError(`preflight failed: ${findings.join("; ")}`, "preflight");
  const priorState = readInstallState(dir);
  if (existsSync(appDir) && !priorState) {
    throw new InstallerError(
      `${appDir} already exists without installer state; use a new --dir or remove it after backing up state`,
      "existing-install",
    );
  }
  if (priorState?.release?.tag && priorState.release.tag !== release.tag) {
    throw new InstallerError(
      `installer state is for ${priorState.release.tag}, not ${release.tag}; use a new directory for a different release`,
      "release-mismatch",
    );
  }
  if (
    priorState?.release?.artifactSha256 &&
    release.sha256 &&
    priorState.release.artifactSha256 !== release.sha256
  ) {
    throw new InstallerError(
      "recorded artifact digest does not match this installer package release pin",
      "release-digest",
    );
  }

  mkdirSync(installerRoot(dir), { recursive: true });
  const state = priorState ?? emptyState(release);
  state.release = {
    ...state.release,
    ...Object.fromEntries(Object.entries(release).filter(([, value]) => value != null)),
  };
  writeInstallState(dir, state);
  const incomplete = STEP_IDS.filter((step) => state.steps?.[step] !== "complete");
  if (incomplete.length === 0 && existsSync(appDir)) {
    io.log(`Shiba ${release.tag} is already installed in ${appDir}; nothing to resume.`);
    return {
      installed: true,
      alreadyComplete: true,
      dir,
      appDir,
      release,
      host: inferWorkerHostname(appDir),
    };
  }
  await confirmInstall(plan, { ...io, yes: options.yes });

  const mark = async (step: StepId, status: StepStatus, error?: unknown) => {
    state.steps[step] = status;
    if (error) state.lastError = sanitizeError(error);
    else if (status !== "failed") delete state.lastError;
    writeInstallState(dir, state);
  };
  const runStep = async (step: StepId, fn: () => unknown) => {
    if (state.steps[step] === "complete") return { skipped: true };
    await mark(step, "running");
    try {
      const value = await fn();
      await mark(step, "complete");
      return value;
    } catch (error) {
      await mark(step, "failed", error);
      throw error;
    }
  };

  const fetchImpl = options.fetchImpl ?? fetch;
  const artifact = resolve(installerRoot(dir), "tmp", `shiba-source-${release.tag}.tar.gz`);
  try {
    if (state.steps.download === "complete" && !existsSync(artifact))
      state.steps.download = "pending";
    if (state.steps.extract === "complete" && !existsSync(appDir)) state.steps.extract = "pending";
    if (
      existsSync(artifact) &&
      release.sha256 &&
      fileSha256(artifact) === release.sha256 &&
      state.steps.download !== "complete"
    ) {
      state.steps.download = "complete";
    }
    if (existsSync(appDir) && state.steps.extract !== "complete") {
      // Extraction is atomic in this installer: app/ appears only after renameSync.
      state.steps.extract = "complete";
    }
    writeInstallState(dir, state);

    await runStep("download", async () => {
      if (!release.sha256) {
        release.sha256 = await fetchSha256(release.url, fetchImpl);
        if (state.release.artifactSha256 && state.release.artifactSha256 !== release.sha256) {
          throw new InstallerError(
            "release checksum sidecar does not match the recorded artifact digest",
            "release-digest",
          );
        }
        state.release.artifactSha256 = release.sha256;
        writeInstallState(dir, state);
      }
      return downloadToFile(release.url, artifact, release.sha256, ARTIFACT_MAX_BYTES, fetchImpl);
    });
    const nextDir = resolve(installerRoot(dir), "tmp", "app-next");
    rmSync(nextDir, { recursive: true, force: true });
    const archive = readFileSync(artifact);
    await runStep("extract", () => {
      extractTarGz(archive, nextDir, { stripComponents: 1, maxBytes: EXTRACT_MAX_BYTES });
      renameSync(nextDir, appDir);
    });
    const pnpm = await (options.preparePnpmImpl ?? preparePnpm)(dir, io);
    const run = options.runImpl ?? runInherited;
    const dependencyEnv = envWithoutCloudflareCredentials(pnpm.env);
    await runStep("dependencies", () =>
      run(pnpm.command, ["install", "--frozen-lockfile"], { cwd: appDir, env: dependencyEnv }),
    );
    await runStep("bootstrap", () =>
      run(pnpm.command, ["run", "bootstrap"], { cwd: appDir, env: pnpm.env }),
    );
    await runStep("migrations", () => {
      // Standard bootstrap sets SHIBA_SELF_HOST=1, which makes alchemy.run.ts
      // adopt/apply the append-only D1 history with the same credential that
      // provisioned the database. The wrangler helper remains the fallback for
      // nonstandard/rollback installs and avoids the committed upstream id.
      if (parseEnvValue(resolve(appDir, ".env"), "SHIBA_SELF_HOST") === "1")
        return { appliedBy: "alchemy-bootstrap" };
      return run(process.execPath, ["scripts/apply-remote-d1-migrations.ts"], {
        cwd: appDir,
        env: pnpm.env,
      });
    });
    const host = inferWorkerHostname(appDir);
    await runStep("health", () => (options.healthImpl ?? verifyHealth)(host, fetchImpl));
    state.installedAt = new Date().toISOString();
    writeInstallState(dir, state);
    io.log(`\nShiba ${release.tag} installed in ${appDir}`);
    if (host) io.log(`Dashboard: https://${host}/app/`);
    return { installed: true, dir, appDir, release, host };
  } finally {
    rmSync(resolve(installerRoot(dir), "tmp", "app-next"), { recursive: true, force: true });
  }
}

export async function doctor(options: Pick<InstallOptions, "dir" | "io">) {
  const io = options.io;
  const dir = resolve(options.dir ?? DEFAULT_DIR);
  const appDir = resolve(dir, "app");
  const state = readInstallState(dir);
  io.log(`shiba selfhost doctor — ${dir}`);
  io.log(`  app: ${existsSync(appDir) ? "present" : "missing"}`);
  io.log(`  node: ${process.version}${nodeVersionOk() ? "" : " (too old)"}`);
  io.log(`  docker: ${commandOk("docker", ["info"]) ? "running" : "unavailable"}`);
  if (!state) {
    io.log("  installer state: missing");
    return { ok: false, state: null };
  }
  io.log(`  release: ${state.release?.tag ?? "unknown"} (${state.release?.channel ?? "unknown"})`);
  for (const step of STEP_IDS) io.log(`  ${step}: ${state.steps?.[step] ?? "unknown"}`);
  const incomplete = STEP_IDS.filter((step) => state.steps?.[step] !== "complete");
  if (incomplete.length)
    io.log(
      `  next: re-run the installer with the same --dir; completed steps resume without rewriting .env (incomplete: ${incomplete.join(", ")})`,
    );
  return { ok: incomplete.length === 0, state };
}
