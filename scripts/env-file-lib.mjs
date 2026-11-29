import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

export function parseEnvText(text) {
  const env = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Z0-9_]+)=([\s\S]*)$/.exec(line.replace(/\r$/, ""));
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

export function effectiveDeploymentEnv(fileEnv, processEnv) {
  return { ...fileEnv, ...processEnv };
}

export function serializeEnvAssignment(key, value) {
  const candidates = [value];
  if (!value.includes("'")) candidates.push(`'${value}'`);
  if (!value.includes('"')) candidates.push(`"${value}"`);
  if (!value.includes('`')) candidates.push('`' + value + '`');
  for (const candidate of candidates) {
    try {
      if (parseEnv(`${key}=${candidate}\n`)[key] === value) return candidate;
    } catch {
      // Try the next representation.
    }
  }
  throw new Error(`${key} cannot be represented losslessly in .env; edit it manually in a supported quoted form`);
}

function splitEnvLogicalLines(text) {
  const physical = text.length > 0 ? text.replace(/\n$/, "").split("\n") : [];
  const logical = [];
  for (let index = 0; index < physical.length; index++) {
    let line = physical[index];
    const match = /^([A-Z0-9_]+)=([\s\S]*)$/.exec(line);
    if (match) {
      const valueStart = match[2].replace(/^[ \t]+/, "");
      const quote = valueStart[0];
      if ((quote === '"' || quote === "'" || quote === '`') && !valueStart.slice(1).includes(quote)) {
        const parts = [line];
        let closed = false;
        while (index + 1 < physical.length) {
          index++;
          parts.push(physical[index]);
          if (physical[index].includes(quote)) {
            closed = true;
            break;
          }
        }
        if (closed) line = parts.join("\n");
      }
    }
    logical.push(line);
  }
  return logical;
}

export function patchEnvText(original, values) {
  const lines = splitEnvLogicalLines(original);
  const seen = new Set();
  const patched = lines.map((line) => {
    const match = /^([A-Z0-9_]+)=([\s\S]*)$/.exec(line);
    if (!match || !(match[1] in values)) return line;
    seen.add(match[1]);
    try {
      if (parseEnv(`${line}\n`)[match[1]] === values[match[1]]) return line;
    } catch {
      // Replace an unparseable assignment with a verified representation below.
    }
    return `${match[1]}=${serializeEnvAssignment(match[1], values[match[1]])}`;
  });
  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key) && value !== "") patched.push(`${key}=${serializeEnvAssignment(key, value)}`);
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
