import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

export const DOCKER_EXECUTOR_ENV = "SHIBA_LOCAL_EXECUTOR";
export const DOCKER_RUNNER_IMAGE_ENV = "SHIBA_RUNNER_IMAGE";
export const DOCKER_BINARY_ENV = "SHIBA_DOCKER_BINARY";
export const DEFAULT_RUNNER_IMAGE = "shiba-sandbox:local";
export const DOCKER_MOUNT_ROOT = "/shiba-run";
export const DOCKER_DUMMY_KEY = "shiba-dummy-key";

const PROVIDERS = {
  codex: {
    harness: "codex",
    binary: "codex",
    keyEnv: "OPENAI_API_KEY",
    baseEnv: "OPENAI_BASE_URL",
    targetHost: "api.openai.com",
    basePath: "/v1",
    allowedPathPrefixes: ["/v1/responses", "/v1/models"],
    credential: "bearer",
  },
  "claude-code": {
    harness: "claude-code",
    binary: "claude",
    keyEnv: "ANTHROPIC_API_KEY",
    baseEnv: "ANTHROPIC_BASE_URL",
    targetHost: "api.anthropic.com",
    basePath: "",
    allowedPathPrefixes: ["/v1/messages", "/v1/models"],
    credential: "anthropic",
  },
};

const CONTAINER_PATH = "/opt/shiba-tools/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
const CREDENTIAL_QUERY_KEYS = new Set(["key", "api_key", "apikey", "api-key", "token", "access_token"]);
const REQUEST_HEADERS = [
  "content-type",
  "accept",
  "content-encoding",
  "grpc-encoding",
  "connect-protocol-version",
  "git-protocol",
  "user-agent",
  "anthropic-version",
  "anthropic-beta",
  "openai-beta",
];
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "content-encoding",
]);

export function dockerRunnerRequested(env = process.env) {
  const value = env[DOCKER_EXECUTOR_ENV] ?? "";
  if (value === "" || value === "host") return false;
  if (value !== "docker") throw new Error(`${DOCKER_EXECUTOR_ENV} must be "host" or "docker".`);
  return true;
}

export function dockerRunnerConfig(env = process.env) {
  return {
    image: env[DOCKER_RUNNER_IMAGE_ENV] || DEFAULT_RUNNER_IMAGE,
    dockerBin: env[DOCKER_BINARY_ENV] || "docker",
  };
}

export function advertisedDockerHarnesses(env = process.env) {
  return Object.values(PROVIDERS)
    .filter((provider) => typeof env[provider.keyEnv] === "string" && env[provider.keyEnv] !== "")
    .map((provider) => (provider.harness === "claude-code" ? "claude" : "codex"));
}

export function providerForDockerEnvelope(envelope) {
  if (envelope.personalExecution) {
    throw new Error("Docker runner mode does not support personal subscription execution.");
  }
  const provider = PROVIDERS[envelope.harness];
  if (!provider) {
    throw new Error(`Docker runner mode supports the API-key codex and claude-code harnesses, not ${envelope.harness}.`);
  }
  if (envelope.session?.provider && envelope.session.provider !== (provider.harness === "codex" ? "codex" : "claude")) {
    throw new Error("Docker runner session provider does not match its harness.");
  }
  return provider;
}

function normalizeRoot(root) {
  return path.resolve(root);
}

export function containerPath(hostPath, root) {
  const resolvedRoot = normalizeRoot(root);
  const resolved = path.resolve(hostPath);
  if (resolved === resolvedRoot) return DOCKER_MOUNT_ROOT;
  const relative = path.relative(resolvedRoot, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return hostPath;
  return `${DOCKER_MOUNT_ROOT}/${relative.split(path.sep).join("/")}`;
}

function containerizeValue(value, root) {
  if (typeof value !== "string") return value;
  const resolvedRoot = normalizeRoot(root);
  if (value === resolvedRoot) return DOCKER_MOUNT_ROOT;
  if (value.startsWith(`${resolvedRoot}${path.sep}`)) return containerPath(value, root);
  return value;
}

export function dockerContainerEnvironment(sourceEnv, root, provider, brokerUrl) {
  const env = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (key === provider.keyEnv || key === provider.baseEnv || key === "PATH") continue;
    if (key === "LOCAL_ADAPTER_TOKEN" || key === "GITHUB_TOKEN" || key === "GH_TOKEN") continue;
    env[key] = containerizeValue(value, root);
  }
  env.PATH = CONTAINER_PATH;
  env.HOME = containerizeValue(sourceEnv.HOME ?? `${root}/home`, root);
  env[provider.keyEnv] = DOCKER_DUMMY_KEY;
  env[provider.baseEnv] = brokerUrl;
  return env;
}

export function dockerNetworkName(sandboxId) {
  const safe = String(sandboxId).toLowerCase().replace(/[^a-z0-9_.-]/g, "-").slice(0, 32) || "run";
  return `shiba-runner-${safe}-${process.pid}`;
}

export function dockerContainerName(sandboxId, sequence) {
  const safe = String(sandboxId).toLowerCase().replace(/[^a-z0-9_.-]/g, "-").slice(0, 32) || "run";
  return `shiba-run-${safe}-${process.pid}-${sequence}`;
}

function credentialHeaders(provider, credential) {
  if (provider.credential === "anthropic") {
    return {
      "x-api-key": credential,
      "anthropic-version": "2023-06-01",
    };
  }
  return { authorization: `Bearer ${credential}` };
}

function proxiedPath(requestUrl) {
  const url = new URL(requestUrl, "http://shiba-runner.invalid");
  for (const key of [...url.searchParams.keys()]) {
    if (CREDENTIAL_QUERY_KEYS.has(key.toLowerCase())) url.searchParams.delete(key);
  }
  return `${url.pathname}${url.search}`;
}

function requestHeaders(input, provider, credential) {
  const headers = {};
  for (const name of REQUEST_HEADERS) {
    const value = input.headers[name];
    if (typeof value === "string" && value !== "") headers[name] = value;
  }
  for (const [key, value] of Object.entries(credentialHeaders(provider, credential))) headers[key] = value;
  return headers;
}

function writeUpstreamHeaders(response, upstream) {
  const headers = {};
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers[key] = value;
  });
  response.writeHead(upstream.status, headers);
}

export async function startProviderEgressProxy(options) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const server = http.createServer(async (request, response) => {
    try {
      if (request.method !== "GET" && request.method !== "POST") {
        response.writeHead(405, { "content-type": "text/plain" });
        response.end("Method not allowed.");
        return;
      }
      const pathAndQuery = proxiedPath(request.url ?? "/");
      const capabilityPrefix = `/${options.capability}/`;
      const candidatePath = pathAndQuery.slice(options.capability.length + 1).split("?", 1)[0];
      if (!pathAndQuery.startsWith(capabilityPrefix) || !options.provider.allowedPathPrefixes.some((prefix) => candidatePath === prefix || candidatePath.startsWith(`${prefix}/`))) {
        response.writeHead(403, { "content-type": "text/plain" });
        response.end("Provider path is not allowed.");
        return;
      }
      const upstreamPath = pathAndQuery.slice(options.capability.length + 1);
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), 10 * 60 * 1000);
      abortTimer.unref();
      response.on("close", () => {
        clearTimeout(abortTimer);
        if (!response.writableEnded) controller.abort();
      });
      const upstream = await fetchImpl(`https://${options.provider.targetHost}${upstreamPath}`, {
        method: request.method,
        headers: requestHeaders(request, options.provider, options.credential),
        ...(request.method === "POST" ? { body: Readable.toWeb(request), duplex: "half" } : {}),
        redirect: "manual",
        signal: controller.signal,
      });
      writeUpstreamHeaders(response, upstream);
      if (upstream.body === null) {
        response.end();
        return;
      }
      const body = Readable.fromWeb(upstream.body);
      body.on("error", () => response.destroy());
      body.pipe(response);
    } catch {
      if (!response.headersSent) response.writeHead(502, { "content-type": "text/plain" });
      response.end("Provider request failed.");
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, options.bindHost, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Docker egress proxy did not bind a TCP port.");
  return {
    origin: `http://${options.bindHost}:${address.port}`,
    capability: options.capability,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    }),
  };
}

export function dockerRunRootFingerprint(root) {
  return createHash("sha256").update(normalizeRoot(root)).digest("hex").slice(0, 32);
}

export async function reapDockerRunnerResources(options) {
  const fingerprint = dockerRunRootFingerprint(options.root);
  const list = async (args) => {
    const result = await options.hostRun([options.dockerBin, ...args], { timeoutMs: 15_000 });
    return result.exitCode === 0 ? result.stdout.split(/\s+/).filter(Boolean) : [];
  };
  const containers = await list(["ps", "-aq", "--filter", "label=shiba.docker-runner=1", "--filter", `label=shiba.run-root=${fingerprint}`]);
  for (const id of containers) await options.hostRun([options.dockerBin, "rm", "-f", id], { timeoutMs: 10_000 }).catch(() => {});
  const networks = await list(["network", "ls", "-q", "--filter", "label=shiba.docker-runner=1", "--filter", `label=shiba.run-root=${fingerprint}`]);
  for (const id of networks) await options.hostRun([options.dockerBin, "network", "rm", id], { timeoutMs: 10_000 }).catch(() => {});
}

export class DockerRunner {
  constructor(options) {
    this.dockerBin = options.dockerBin;
    this.image = options.image;
    this.root = normalizeRoot(options.root);
    this.sandboxId = options.sandboxId;
    this.provider = options.provider;
    this.credential = options.credential;
    this.hostRun = options.hostRun;
    this.networkName = dockerNetworkName(options.sandboxId);
    this.sequence = 0;
    this.containerNames = [];
    this.proxy = null;
    this.capability = randomBytes(24).toString("hex");
    this.envDir = fs.mkdtempSync(path.join(os.tmpdir(), "shiba-docker-env-"));
    this.imageRef = null;
    this.closePromise = null;
  }

  async start() {
    if (process.platform !== "linux") throw new Error("Docker runner mode is currently Linux-only; Docker Desktop host networking is not yet supported.");
    if (this.root.includes(":")) throw new Error("SHIBA_LOCAL_RUN_ROOT cannot contain a colon in Docker runner mode.");
    if (typeof this.credential !== "string" || this.credential === "") {
      throw new Error(`Docker runner mode requires ${this.provider.keyEnv} on the operator host; the key never enters the container.`);
    }
    await this.mustRun(["version"], "Docker is unavailable.");
    const imageInspect = await this.hostRun([this.dockerBin, "image", "inspect", "--format", "{{.Id}}", this.image], { timeoutMs: 15_000 });
    const imageId = imageInspect.exitCode === 0 ? imageInspect.stdout.trim() : "";
    if (!/^(sha256:)?[a-f0-9]{12,64}$/.test(imageId)) throw new Error(`Docker runner image ${this.image} is not available locally.`);
    this.imageRef = imageId;
    await this.mustRun(["network", "create", "--internal", "--label", "shiba.docker-runner=1", "--label", `shiba.run-root=${dockerRunRootFingerprint(this.root)}`, this.networkName], "Could not create the isolated Docker runner network.");
    const inspect = await this.hostRun([this.dockerBin, "network", "inspect", this.networkName], { timeoutMs: 15_000 });
    if (inspect.exitCode !== 0) throw new Error("Could not inspect the isolated Docker runner network.");
    let gateway = "";
    try {
      const parsed = JSON.parse(inspect.stdout);
      gateway = parsed?.[0]?.IPAM?.Config?.[0]?.Gateway ?? "";
    } catch {}
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(gateway)) throw new Error("Docker runner network has no IPv4 gateway.");
    this.proxy = await startProviderEgressProxy({
      bindHost: gateway,
      provider: this.provider,
      credential: this.credential,
      capability: this.capability,
    });
  }

  containerPath(hostPath) {
    return containerPath(hostPath, this.root);
  }

  brokerBaseUrl() {
    if (!this.proxy) throw new Error("Docker runner proxy is not started.");
    return `${this.proxy.origin}/${this.capability}${this.provider.basePath}`;
  }

  containerEnvironment(sourceEnv) {
    if (!this.proxy) throw new Error("Docker runner proxy is not started.");
    return dockerContainerEnvironment(sourceEnv, this.root, this.provider, this.brokerBaseUrl());
  }

  dockerArgs(argv, options = {}) {
    if (!this.proxy) throw new Error("Docker runner proxy is not started.");
    const name = dockerContainerName(this.sandboxId, ++this.sequence);
    this.containerNames.push(name);
    const env = options.env ?? {};
    const requestedCwd = path.resolve(options.cwd ?? this.root);
    if (containerPath(requestedCwd, this.root) === requestedCwd && requestedCwd !== this.root) throw new Error("Docker runner cwd escapes the per-run root.");
    const cwd = this.containerPath(requestedCwd);
    const args = [
      "run",
      "--rm",
      "--init",
      "-i",
      "--name",
      name,
      "--network",
      this.networkName,
      "--pull",
      "never",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--pids-limit",
      "512",
      ...(typeof process.getuid === "function" && typeof process.getgid === "function"
        ? ["--user", `${process.getuid()}:${process.getgid()}`]
        : []),
      "--label",
      "shiba.docker-runner=1",
      "--label",
      `shiba.run=${this.sandboxId}`,
      "--label",
      `shiba.run-root=${dockerRunRootFingerprint(this.root)}`,
      "-v",
      `${this.root}:${DOCKER_MOUNT_ROOT}`,
      "--workdir",
      cwd,
    ];
    const envFile = path.join(this.envDir, `${name}.env`);
    const envText = `${Object.keys(env).sort().map((key) => {
      const value = String(containerizeValue(env[key], this.root));
      if (value.includes("\n") || value.includes("\r")) throw new Error(`Docker runner environment ${key} cannot contain a newline.`);
      return `${key}=${value}`;
    }).join("\n")}\n`;
    fs.writeFileSync(envFile, envText, { mode: 0o600 });
    args.push("--env-file", envFile);
    // The Cloudflare image's supervisor entrypoint intentionally keeps running
    // after a user command. Runner commands are synchronous process invocations,
    // so reset the entrypoint and let the command itself own container exit.
    const command = argv.map((part, index) =>
      index > 0 && part === options.literalTask ? part : containerizeValue(part, this.root),
    );
    args.push("--entrypoint", "", this.imageRef ?? this.image, ...command);
    return args;
  }

  launchArgv(argv, options = {}) {
    return [this.dockerBin, ...this.dockerArgs(argv, options)];
  }

  sessionLaunch(cwd) {
    return {
      bin: this.dockerBin,
      binArgs: this.dockerArgs([this.provider.binary], { cwd, env: this.sessionEnv }),
    };
  }

  prepareSessionEnv(sourceEnv) {
    this.sessionEnv = this.containerEnvironment(sourceEnv);
    return this.sessionEnv;
  }

  async mustRun(args, message) {
    const result = await this.hostRun([this.dockerBin, ...args], { timeoutMs: 15_000 });
    if (result.exitCode !== 0) throw new Error(message);
  }

  close() {
    this.closePromise ??= this.closeResources();
    return this.closePromise;
  }

  async closeResources() {
    for (const name of this.containerNames.splice(0)) {
      await this.hostRun([this.dockerBin, "rm", "-f", name], { timeoutMs: 10_000 }).catch(() => {});
    }
    if (this.proxy) {
      await Promise.race([
        this.proxy.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]);
    }
    fs.rmSync(this.envDir, { recursive: true, force: true });
    if (this.networkName) {
      await this.hostRun([this.dockerBin, "network", "rm", this.networkName], { timeoutMs: 10_000 }).catch(() => {});
    }
  }
}
