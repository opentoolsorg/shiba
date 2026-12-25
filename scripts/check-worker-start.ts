/**
 * Cloudflare refuses a Worker that uses more than 1,000 ms of CPU to start. The time differs on each machine, so this
 * check counts bytes, which are always the same: the whole upload, and the part that runs before the first request.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readConfig, withConfigFile } from "./deploy.ts";

const LIMIT_KIB = { upload: 13_500, start: 10_000 };

interface Metafile {
  inputs: Record<string, { imports: { path: string; kind: string }[] }>;
  outputs: Record<string, { bytes: number; entryPoint?: string; inputs: Record<string, { bytesInOutput: number }> }>;
}

async function bundle(): Promise<Metafile> {
  const { assets: _assets, ...config } = await readConfig("apps/backend/wrangler.jsonc");
  // The bundle needs neither the dashboard files nor the sandbox image, so a false address keeps Docker out.
  const image = `registry.cloudflare.com/${"0".repeat(32)}/sandbox@sha256:${"0".repeat(64)}`;
  for (const container of config.containers) for (const name of Object.keys(container.images)) container.images[name] = { image };
  const directory = mkdtempSync(join(tmpdir(), "shiba-worker-start-"));
  try {
    return await withConfigFile(config, (path: string) => {
      const result = spawnSync("pnpm", ["exec", "wrangler", "deploy", "--dry-run", "--minify", "--metafile", "--config", path, "--outdir", directory],
        { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" });
      if (result.status !== 0) throw new Error(`The bundle failed: ${result.stderr}`);
      return JSON.parse(readFileSync(join(directory, "bundle-meta.json"), "utf8"));
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const { inputs, outputs } = await bundle();
const worker = Object.values(outputs).find((output) => output.entryPoint)!;
// Everything that the entry reaches without a dynamic import runs at start.
const atStart = new Set([worker.entryPoint!]);
for (const file of atStart) for (const { path, kind } of inputs[file]!.imports) if (kind !== "dynamic-import" && inputs[path]) atStart.add(path);

const kib = (bytes: number) => Math.round(bytes / 1024);
const bytesOf = (file: string) => worker.inputs[file]?.bytesInOutput ?? 0;
const size = { upload: kib(worker.bytes), start: kib([...atStart].reduce((sum, file) => sum + bytesOf(file), 0)) };
console.log(`Worker upload: ${size.upload} of ${LIMIT_KIB.upload} KiB. Runs at start: ${size.start} of ${LIMIT_KIB.start} KiB.`);
if (size.upload > LIMIT_KIB.upload || size.start > LIMIT_KIB.start) {
  const largest = [...atStart].sort((a, b) => bytesOf(b) - bytesOf(a)).slice(0, 10).map((file) => `  ${kib(bytesOf(file))} KiB  ${file}`);
  console.error("The Worker is too large. Load code that few requests use with `await import()`. " +
    `Raise the limit in scripts/check-worker-start.ts only if the code must run at start.\nLargest files at start:\n${largest.join("\n")}`);
  process.exitCode = 1;
}
