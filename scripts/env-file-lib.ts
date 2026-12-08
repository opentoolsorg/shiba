import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

export function isSensitiveEnvName(name: string) {
  return /TOKEN|SECRET|KEY|DSN|HEADERS|PASSWORD|CREDENTIAL|AUTH_JSON/.test(name);
}

export function mintOperationalSecret(name: string, bytes = 32) {
  if (name === "MODEL_CREDENTIAL_KEY") return randomBytes(32).toString("hex");
  return randomBytes(bytes).toString("base64url");
}

export function parseDeploymentEnvText(text: string) {
  return parseEnv(text);
}

export function effectiveDeploymentEnv(fileEnv: NodeJS.ProcessEnv, processEnv: NodeJS.ProcessEnv) {
  const processOverrides = { ...processEnv };
  if (typeof processOverrides.WORKER_HOSTNAME === "string" && processOverrides.WORKER_HOSTNAME.trim() === "") {
    delete processOverrides.WORKER_HOSTNAME;
  }
  const effective = { ...fileEnv, ...processOverrides };
  if (typeof effective.WORKER_HOSTNAME === "string") {
    const host = effective.WORKER_HOSTNAME.trim();
    if (host) effective.WORKER_HOSTNAME = host;
    else delete effective.WORKER_HOSTNAME;
  }
  return effective;
}

export function selectWorkerHost(env: NodeJS.ProcessEnv) {
  return env.WORKER_HOSTNAME ?? (env.WORKERS_SUBDOMAIN ? `shiba-ai-coworker.${env.WORKERS_SUBDOMAIN}.workers.dev` : "<worker-host>");
}

export function serializeEnvAssignment(key: string, value: string) {
  const candidates = [value];
  if (!value.includes("'")) candidates.push(`'${value}'`);
  if (!value.includes('"')) candidates.push(`"${value}"`);
  if (!value.includes("`")) candidates.push(`\`${value}\``);
  for (const candidate of candidates) {
    try {
      if (parseEnv(`${key}=${candidate}\n`)[key] === value) return candidate;
    } catch {
      // Try the next representation.
    }
  }
  throw new Error(`${key} cannot be represented losslessly in .env; edit it manually in a supported quoted form`);
}

function envAssignment(line: string) {
  const match = /^\s*(?:export\s+)?([A-Z0-9_]+)=([\s\S]*)$/.exec(line);
  if (!match) return null;
  return { key: match[1]!, valueText: match[2]! };
}

function splitEnvLogicalLines(text: string) {
  const physical = text.length > 0 ? text.replace(/\n$/, "").split("\n") : [];
  const logical = [];
  for (let index = 0; index < physical.length; index++) {
    let line = physical[index]!;
    const assignment = envAssignment(line);
    if (assignment) {
      const valueStart = assignment.valueText.replace(/^[ \t]+/, "");
      const quote = valueStart[0];
      if ((quote === '"' || quote === "'" || quote === "`") && !valueStart.slice(1).includes(quote)) {
        const parts = [line];
        let end = index;
        let closed = false;
        for (let next = index + 1; next < physical.length; next++) {
          parts.push(physical[next]!);
          if (physical[next]!.includes(quote)) {
            end = next;
            closed = true;
            break;
          }
        }
        if (closed) {
          line = parts.join("\n");
          index = end;
        }
      }
    }
    logical.push(line);
  }
  return logical;
}

export function patchEnvText(original: string, values: Record<string, string>) {
  const lines = splitEnvLogicalLines(original);
  const seen = new Set();
  const patched = lines.map((line) => {
    const assignment = envAssignment(line);
    if (!assignment || !(assignment.key in values)) return line;
    seen.add(assignment.key);
    try {
      if (parseEnv(`${line}\n`)[assignment.key] === values[assignment.key]) return line;
    } catch {
      // Replace an unparseable assignment with a verified representation below.
    }
    return `${assignment.key}=${serializeEnvAssignment(assignment.key, values[assignment.key]!)}`;
  });
  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key) && value !== "") patched.push(`${key}=${serializeEnvAssignment(key, value)}`);
  }
  return patched.length > 0 ? `${patched.join("\n")}\n` : "";
}

export function writeEnvFileAtomic(path: string, next: string) {
  const original = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (next !== original) {
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, next, { mode: 0o600 });
    renameSync(tmp, path);
  }
  chmodSync(path, 0o600);
}
