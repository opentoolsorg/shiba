import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { doctor, type InstallIO, type InstallOptions, install } from "./installer.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function packageVersion() {
  return (JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { version: string })
    .version;
}

function embeddedRelease() {
  try {
    const manifest = JSON.parse(
      readFileSync(resolve(root, "lib/release-manifest.json"), "utf8"),
    ) as NonNullable<InstallOptions["release"]>;
    return {
      version: manifest.version,
      channel: manifest.channel,
      url: manifest.url,
      sha256: manifest.sha256,
    };
  } catch {
    return {};
  }
}

export function parseArgs(argv: readonly string[]) {
  const args = [...argv];
  let command = "install";
  if (["install", "doctor", "help", "--help", "-h"].includes(args[0] as string))
    command = args.shift() as string;
  if (command === "--help" || command === "-h") command = "help";
  const options: { dir: string; yes: boolean; planOnly: boolean; sha256?: string } = {
    dir: "shiba",
    yes: false,
    planOnly: false,
  };
  const rest = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] as string;
    if (arg === "--yes" || arg === "-y") options.yes = true;
    else if (arg === "--plan") options.planOnly = true;
    else if (arg === "--dir") {
      index += 1;
      if (!args[index]) throw new Error("--dir requires a path");
      options.dir = args[index] as string;
    } else if (arg.startsWith("--dir=")) options.dir = arg.slice(6);
    else if (arg.startsWith("--sha256=")) {
      const digest = arg.slice(9).toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(digest))
        throw new Error("--sha256 must be a lowercase or uppercase 64-character hex digest");
      options.sha256 = digest;
    } else rest.push(arg);
  }
  if (rest.length)
    throw new Error(`unknown argument${rest.length === 1 ? "" : "s"}: ${rest.join(", ")}`);
  return { command, options };
}

export function helpText() {
  return `Shiba self-host installer

Usage:
  npx --yes @shiba/selfhost@latest [--dir ./shiba] [--yes]
  shiba install [--dir ./shiba] [--yes] [--plan]
  shiba doctor [--dir ./shiba]

Commands:
  install   Download a pinned source release, verify its SHA-256, install dependencies,
            run the interactive Cloudflare bootstrap (including D1 migrations), and verify health.
  doctor    Show local installer state and prerequisites.
  help      Show this help.

Options:
  --dir PATH  Installation directory (default: ./shiba). The app lives in PATH/app.
  --yes       Accept the printed plan. Cloudflare mutation still happens inside bootstrap.
  --plan      Print the exact release/actions and exit before downloading or mutating anything.
  --sha256    Pin the expected source-artifact SHA-256 instead of trusting the release sidecar.

Note: the npm package named "shiba" is an unrelated markdown previewer. Use
@shiba/selfhost unless the Shiba project explicitly announces ownership of the
unscoped name. This installer never asks for application secret values.
`;
}

export async function main(argv: readonly string[], io: Partial<InstallIO> = {}) {
  const out = io.log ?? ((line: string) => console.log(line));
  const warn = io.warn ?? ((line: string) => console.error(line));
  const common = { input: io.input ?? stdin, output: io.output ?? stdout, log: out, warn };
  const { command, options } = parseArgs(argv);
  if (command === "help") {
    out(helpText());
    return { help: true };
  }
  if (command === "doctor") return doctor({ ...options, io: common });
  if (command !== "install") throw new Error(`unknown command ${JSON.stringify(command)}`);
  const embedded = embeddedRelease();
  const release = { ...embedded, ...(options.sha256 ? { sha256: options.sha256 } : {}) };
  return install({ ...options, packageVersion: packageVersion(), release, io: common });
}
