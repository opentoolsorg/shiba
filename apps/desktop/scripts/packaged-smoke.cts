/**
 * Packaged-app smoke launch: start the packaged binary, wait for its first
 * window, and fail if the main process never gets that far.
 *
 * This is the regression gate for a shell whose compiled entry requires a
 * workspace package that publishes TypeScript source: the app dies on load
 * with no window and no crash dialog, which the unit tests and the unpackaged
 * e2e suite (which imports dist/ from source) cannot see.
 *
 * Usage: xvfb-run -a node scripts/packaged-smoke.cts <executable> [--no-sandbox]
 */
const { spawn }: typeof import("node:child_process") = require("node:child_process");
const { mkdtempSync, rmSync, statSync }: typeof import("node:fs") = require("node:fs");
const http: typeof import("node:http") = require("node:http");
const net: typeof import("node:net") = require("node:net");
const os: typeof import("node:os") = require("node:os");
const path: typeof import("node:path") = require("node:path");

const DEFAULT_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 500;

/** A page target is a live renderer: the main process got as far as opening a window. */
type DevToolsTarget = { type?: string; title?: string; url?: string };

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("Could not reserve a debug port")));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

function listTargets(port: number): Promise<DevToolsTarget[] | null> {
  return new Promise((resolve) => {
    const request = http.get(
      { host: "127.0.0.1", port, path: "/json/list", timeout: 2_000 },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          body += chunk;
        });
        response.on("end", () => {
          try {
            const parsed: unknown = JSON.parse(body);
            resolve(Array.isArray(parsed) ? (parsed as DevToolsTarget[]) : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(null));
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const timeoutFlag = args.find((arg) => arg.startsWith("--timeout-ms="));
  const timeoutMs = Number(timeoutFlag?.slice("--timeout-ms=".length) ?? DEFAULT_TIMEOUT_MS);
  const [executable, ...flags] = args.filter((arg) => arg !== timeoutFlag);
  if (!executable) {
    throw new Error("Usage: node scripts/packaged-smoke.cts <executable> [--no-sandbox] [--timeout-ms=<ms>]");
  }
  statSync(executable);

  const userData = mkdtempSync(path.join(os.tmpdir(), "shiba-packaged-smoke-"));
  const port = await freePort();
  const child = spawn(
    executable,
    [...flags, `--user-data-dir=${userData}`, `--remote-debugging-port=${port}`],
    {
      // The packaged app must not inherit a dev URL or a setup request: a
      // first launch with no saved deployment is exactly the shipped state.
      env: { ...process.env, SHIBA_DESKTOP_URL: "", SHIBA_DESKTOP_SETUP: "" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const output: string[] = [];
  const record = (chunk: Buffer) => {
    output.push(chunk.toString().slice(-4_096));
    if (output.length > 40) output.shift();
  };
  child.stdout?.on("data", record);
  child.stderr?.on("data", record);
  const state: { exited: { code: number | null; signal: string | null } | null } = { exited: null };
  const exited = new Promise<void>((resolve) => {
    child.on("exit", (code: number | null, signal: string | null) => {
      state.exited = { code, signal };
      resolve();
    });
  });

  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (state.exited) {
        throw new Error(
          `The packaged app exited before opening a window (code ${state.exited.code}, signal ${state.exited.signal}).\n` +
            output.join(""),
        );
      }
      const targets = await listTargets(port);
      const page = targets?.find((target) => target.type === "page" && target.url);
      if (page) {
        console.log(`Packaged app opened a window: ${page.title ?? "(untitled)"} ${page.url}`);
        return;
      }
      await sleep(POLL_INTERVAL_MS);
    }
    throw new Error(
      `The packaged app opened no window within ${timeoutMs}ms.\n${output.join("")}`,
    );
  } finally {
    // Electron keeps writing to the profile until the process is really gone, and
    // a directory removed mid-exit fails with ENOTEMPTY. Own the shutdown: wait for
    // the exit, then retry the removal so a lingering helper cannot fail the gate.
    if (!state.exited) child.kill("SIGKILL");
    await exited;
    try {
      rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      // A throwaway profile left behind must not decide whether the app launched.
      console.error(`Could not remove ${userData}: ${(error as Error).message}`);
    }
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
