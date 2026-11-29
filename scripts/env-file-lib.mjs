import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

export function parseEnvText(text) {
  const env = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.replace(/\r$/, ""));
    if (match) env[match[1]] = match[2];
  }
  return env;
}

export function mintOperationalSecret(name, bytes = 32) {
  if (name === "MODEL_CREDENTIAL_KEY") return randomBytes(32).toString("hex");
  return randomBytes(bytes).toString("base64url");
}

export function parseDeploymentEnvText(text) {
  return parseEnv(text);
}

export function patchEnvText(original, values) {
  const lines = original.length > 0 ? original.replace(/\n$/, "").split("\n") : [];
  const seen = new Set();
  const patched = lines.map((line) => {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match || !(match[1] in values)) return line;
    seen.add(match[1]);
    return values[match[1]] === match[2] ? line : `${match[1]}=${values[match[1]]}`;
  });
  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key) && value !== "") patched.push(`${key}=${value}`);
  }
  return patched.length > 0 ? `${patched.join("\n")}\n` : "";
}

export function writeEnvFileAtomic(path, next) {
  const original = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (next !== original) {
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, next, { mode: 0o600 });
    renameSync(tmp, path);
  }
  chmodSync(path, 0o600);
}
