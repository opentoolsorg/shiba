import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const defaultRoot = fileURLToPath(new URL("../../../../", import.meta.url));

// Keep the most recent readiness observation: Wrangler can stay alive while its
// listener is unavailable, or respond with an application error before ready.
export interface LocalWorkerFixture {
  origin: string;
  persistDir: string;
  tempRoot: string;
  logs: string[];
  adapterToken: string;
  stop(): Promise<void>;
}

export async function waitForWorkerReady({ worker, origin, logs, timeoutMs = 45_000, fetchImpl = fetch }: {
  worker: { exitCode: number | null; signalCode: string | null; fixtureSpawnError?: string };
  origin: string;
  logs: string[];
  timeoutMs?: number;
  fetchImpl?: (input: string, init: RequestInit) => Promise<Pick<Response, "ok" | "status"> | { ok: true }>;
}): Promise<void> {
  const started = Date.now();
  const until = started + timeoutMs;
  let attempts = 0;
  let observation = "no request completed";
  const failure = (reason: any) => new Error(`Fixture Worker ${reason} after ${Date.now() - started}ms (${attempts} readiness attempts; last: ${observation}).\n${logs.slice(-15).join("")}`);
  while (Date.now() < until) {
    if (worker.fixtureSpawnError) throw failure(`failed to spawn (${worker.fixtureSpawnError})`);
    if (worker.exitCode !== null || worker.signalCode !== null) throw failure(`exited (code ${worker.exitCode}, signal ${worker.signalCode})`);
    attempts++;
    try {
      const response = await fetchImpl(`${origin}/api/auth/bootstrap`, { signal: AbortSignal.timeout(Math.min(1000, Math.max(1, until - Date.now()))) });
      if (response.ok) return;
      observation = `HTTP ${response.status}`;
    } catch (error: any) {
      // Only report error categories/codes, never URLs, response bodies, or env.
      const code = error?.cause?.code ?? error?.code;
      observation = /^[A-Z][A-Z0-9_]*$/.test(code ?? "") ? `request error ${code}` : error?.name === "TimeoutError" ? "request timed out" : "request failed";
    }
    const remaining = until - Date.now();
    if (remaining > 0) await delay(Math.min(150, remaining));
  }
  if (worker.fixtureSpawnError) throw failure(`failed to spawn (${worker.fixtureSpawnError})`);
  if (worker.exitCode !== null || worker.signalCode !== null) throw failure(`exited (code ${worker.exitCode}, signal ${worker.signalCode})`);
  throw failure("startup timed out");
}

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = (server.address() as import("node:net").AddressInfo).port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Actual Worker/React fixture: private local state, synthetic credentials, no remote bindings. */
export async function startWorkerFixture({ repoRoot = defaultRoot, buildAssets = true, localRuntime = false }: {
  repoRoot?: string;
  buildAssets?: boolean;
  localRuntime?: boolean;
} = {}): Promise<LocalWorkerFixture> {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "shiba-worker-fixture-"));
  const persistDir = path.join(tempRoot, "state");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const authSecret = `fixture-only-auth-${"a".repeat(48)}`;
  const adapterToken = `fixture-only-adapter-${"b".repeat(48)}`;
  const signingKey = Array.from(randomBytes(32), (byte: number) => byte.toString(16).padStart(2, "0")).join("");
  const env = {
    PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: path.join(tempRoot, "home"), TMPDIR: tmpdir(), CI: "1",
    XDG_CONFIG_HOME: path.join(tempRoot, "config"), XDG_CACHE_HOME: path.join(tempRoot, "cache"),
    WRANGLER_LOG_PATH: path.join(tempRoot, "logs"), WRANGLER_SEND_METRICS: "false",
    CLOUDFLARE_CF_FETCH_ENABLED: "false",
    ASTRO_TELEMETRY_DISABLED: "1", TURBO_TELEMETRY_DISABLED: "1",
  };
  const logs: any[] = [];
  const children = new Set();
  const collect = (chunk: any) => {
    logs.push(String(chunk).replaceAll(authSecret, "[fixture-auth]").replaceAll(adapterToken, "[fixture-adapter]")
      .replaceAll(signingKey, "[fixture-signing]").slice(-4096));
    if (logs.length > 100) logs.splice(0, logs.length - 100);
  };
  function launch(command: any, args: any, cwd = repoRoot) {
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    child.stdout.on("data", collect); child.stderr.on("data", collect);
    child.once("error", (error: any) => { (child as any).fixtureSpawnError = error.code ?? "unknown"; collect(error); });
    child.once("close", () => children.delete(child));
    return child;
  }
  function signal(child: any, value: any) {
    if (!child.pid || child.pid <= 1 || child.pid === process.pid) return;
    try { process.kill(-child.pid, value); }
    catch (error: any) { if (error.code !== "ESRCH") throw new Error(`Fixture process termination unconfirmed (${error.code}).`); }
  }
  async function stopChild(child: any) {
    if (!children.has(child)) return;
    const closed = new Promise((resolve) => child.once("close", resolve));
    signal(child, "SIGTERM");
    let timer;
    const done = await Promise.race([closed.then(() => true), new Promise((resolve) => { timer = setTimeout(() => resolve(false), 4000); })]);
    clearTimeout(timer);
    if (!done) {
      signal(child, "SIGKILL");
      let finalTimer;
      const killed = await Promise.race([closed.then(() => true), new Promise((resolve) => { finalTimer = setTimeout(() => resolve(false), 1000); })]);
      clearTimeout(finalTimer);
      if (!killed) throw new Error("Fixture process termination unconfirmed after SIGKILL.");
    }
  }
  async function stop() {
    await Promise.all([...children].map(stopChild));
    await rm(tempRoot, { recursive: true, force: true });
  }
  async function command(commandPath: any, args: any, cwd = repoRoot) {
    const child = launch(commandPath, args, cwd);
    let timer;
    try {
      const code = await Promise.race([
        new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Fixture build/migration timed out.")), 120_000); }),
      ]);
      if (code !== 0) throw new Error(`Fixture build/migration exited ${code}.\n${logs.slice(-10).join("")}`);
    } finally { clearTimeout(timer); await stopChild(child); }
  }
  try {
    if (buildAssets) {
      const localEnvFiles = [".env", ".env.local", ".env.production", ".env.production.local"];
      if ((await readdir(path.join(repoRoot, "apps/frontend"))).some((name) => localEnvFiles.includes(name))) throw new Error("Fixture build requires an isolated frontend without local .env files.");
      await command("pnpm", ["-C", "apps/frontend", "build"]);
    }
    const assets = path.join(tempRoot, "assets");
    await cp(path.join(repoRoot, "apps/frontend/dist/client"), assets, { recursive: true, filter: (source) => path.basename(source) !== "_redirects" });
    const wranglerRequire = createRequire(await realpath(path.join(repoRoot, "node_modules/wrangler/package.json")));
    const { parse } = wranglerRequire("jsonc-parser");
    const errors: any[] = [];
    const backend = path.join(repoRoot, "apps/backend");
    const base = parse(await readFile(path.join(backend, "wrangler.jsonc"), "utf8"), errors, { allowTrailingComma: true });
    if (errors.length) throw new Error("Fixture Wrangler configuration could not be parsed.");
    const durableObjectClasses = Object.entries(base.exports ?? {})
      .filter(([, entry]) => (entry as { type?: string; state?: string }).type === "durable-object" && ((entry as { state?: string }).state ?? "created") === "created")
      .map(([name]) => name);
    if (!durableObjectClasses.length) throw new Error("Fixture Wrangler configuration declares no live Durable Object exports.");
    // Whitelist local storage; exclude production vars, secrets, remote bindings, cron, and Containers.
    // The isolated fixture is a fresh Worker, so local development still uses a
    // one-step migration instead of the production declarative exports flow.
    const config = {
      name: "shiba-native-fixture", main: path.join(backend, base.main),
      compatibility_date: base.compatibility_date, compatibility_flags: base.compatibility_flags,
      assets: { ...base.assets, directory: assets }, durable_objects: base.durable_objects,
      migrations: [{ tag: "fixture-v1", new_sqlite_classes: durableObjectClasses }],
      d1_databases: base.d1_databases.map((database: any, index: any) => ({ binding: database.binding, database_name: `fixture-${index}`, database_id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`, migrations_dir: path.resolve(backend, database.migrations_dir) })),
      r2_buckets: base.r2_buckets.map((bucket: any, index: any) => ({ binding: bucket.binding, bucket_name: `fixture-bucket-${index}` })),
      kv_namespaces: base.kv_namespaces.map((namespace: any, index: any) => ({ binding: namespace.binding, id: (index + 1).toString(16).padStart(32, "0") })),
      vars: {
        BETTER_AUTH_SECRET: authSecret, BETTER_AUTH_URL: origin, BETTER_AUTH_OWNER_EMAIL: "native-owner@example.test",
        INTERNAL_SIGNING_KEY: signingKey,
        SHIBA_LOCAL_RUNTIME: localRuntime ? "1" : "0", LOCAL_ADAPTER_TOKEN: localRuntime ? adapterToken : "",
        RUNTIME: localRuntime ? "local" : "sandbox", WORKER_HOSTNAME: "", MCP_TRUSTED_HOSTS: "",
      },
    };
    const configPath = path.join(tempRoot, "wrangler.json");
    await writeFile(configPath, JSON.stringify(config), { mode: 0o600 });
    const wrangler = path.join(repoRoot, "node_modules/wrangler/bin/wrangler.js");
    await command(process.execPath, [wrangler, "d1", "migrations", "apply", "fixture-0", "--local", `--config=${configPath}`, `--persist-to=${persistDir}`], tempRoot);
    const worker = launch(process.execPath, [wrangler, "dev", "--local", `--config=${configPath}`, `--persist-to=${persistDir}`, `--port=${port}`, "--ip=127.0.0.1", "--inspector-port=0", "--enable-containers=false"], tempRoot);
    await waitForWorkerReady({ worker, origin, logs });
    return { origin, persistDir, tempRoot, logs, adapterToken, stop };
  } catch (error) {
    try { await stop(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], "Fixture startup and cleanup failed."); }
    throw error;
  }
}
