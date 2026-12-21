#!/usr/bin/env node
/**
 * Apply remote D1 migrations to the database that exists in the operator's
 * account. wrangler.jsonc keeps upstream's historical database_id for the
 * hosted deployment, so self-host installs resolve the account-local id with
 * `wrangler d1 list` and use a temporary same-directory config override.
 * Node stdlib only; database ids are identifiers, not secrets.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

type D1ListEntry = { name?: unknown; uuid?: unknown; id?: unknown };
type RunnerOptions = { cwd: string; env: NodeJS.ProcessEnv };
type Runner<T> = (cmd: string, args: string[], options: RunnerOptions) => T;

export function replaceD1DatabaseId(configText: string, databaseName: string, databaseId: string) {
  if (!/^[a-f0-9-]{32,36}$/i.test(databaseId))
    throw new Error(`invalid D1 database id for ${databaseName}`);
  const escaped = databaseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `("database_name"\\s*:\\s*"${escaped}"[\\s\\S]*?"database_id"\\s*:\\s*")([^"]+)`,
    "m",
  );
  if (!pattern.test(configText)) throw new Error(`no d1_databases entry found for ${databaseName}`);
  return configText.replace(pattern, `$1${databaseId}`);
}

export function parseD1List(output: string, databaseName: string) {
  let rows: unknown;
  try {
    rows = JSON.parse(output);
  } catch {
    throw new Error(
      "wrangler d1 list did not return JSON; authenticate Wrangler or export CLOUDFLARE_API_TOKEN",
    );
  }
  if (!Array.isArray(rows)) throw new Error("wrangler d1 list returned an unexpected shape");
  const matches = (rows as (D1ListEntry | null)[]).filter((row): row is D1ListEntry => row?.name === databaseName);
  if (matches.length === 0)
    throw new Error(`D1 database ${databaseName} was not found in this Cloudflare account`);
  if (matches.length > 1) throw new Error(`multiple D1 databases named ${databaseName} were found`);
  const id = matches[0]!.uuid ?? matches[0]!.id;
  if (typeof id !== "string" || !id)
    throw new Error(`D1 database ${databaseName} has no id in wrangler output`);
  return id;
}

function capture(cmd: string, args: string[], options: RunnerOptions) {
  const result = spawnSync(cmd, args, { encoding: "utf8", ...options });
  if (result.status !== 0)
    throw new Error(
      `${cmd} ${args.join(" ")} failed: ${result.stderr?.trim() || result.stdout?.trim() || result.error}`,
    );
  return result.stdout;
}

export function applyRemoteD1Migrations({
  database = "shiba-audit",
  config = "apps/backend/wrangler.jsonc",
  cwd = root,
  runner = capture,
  applyRunner = null,
  env = process.env,
}: {
  database?: string;
  config?: string;
  cwd?: string;
  runner?: Runner<string>;
  applyRunner?: Runner<void> | null;
  env?: NodeJS.ProcessEnv;
} = {}) {
  const configPath = resolve(cwd, config);
  const listJson = runner("pnpm", ["exec", "wrangler", "d1", "list", "--json"], { cwd, env });
  const databaseId = parseD1List(listJson, database);
  const patched = replaceD1DatabaseId(readFileSync(configPath, "utf8"), database, databaseId);
  const tempConfig = join(
    dirname(configPath),
    `.${basename(configPath, ".jsonc")}.d1-migrations.jsonc`,
  );
  try {
    writeFileSync(tempConfig, patched, { mode: 0o600 });
    const runApply =
      applyRunner ??
      ((cmd, args, options) => {
        const result = spawnSync(cmd, args, { stdio: "inherit", ...options });
        if (result.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
      });
    runApply(
      "pnpm",
      [
        "exec",
        "wrangler",
        "d1",
        "migrations",
        "apply",
        database,
        "--remote",
        "--config",
        tempConfig,
      ],
      {
        cwd,
        env: { ...env, CI: env.CI ?? "1" },
      },
    );
    return { database, databaseId, config: tempConfig };
  } finally {
    rmSync(tempConfig, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const database =
      process.argv.find((arg) => arg.startsWith("--database="))?.slice(11) ?? "shiba-audit";
    const config =
      process.argv.find((arg) => arg.startsWith("--config="))?.slice(9) ?? "apps/backend/wrangler.jsonc";
    const result = applyRemoteD1Migrations({ database, config });
    console.log(`D1 migrations applied to ${result.database}`);
  } catch (error) {
    console.error(`  ✗ ${(error as Error).message}`);
    process.exit(1);
  }
}
