import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const LOCK_FIRST_PHASES = Object.freeze(["locked", "access", "open"]);
export const LOCK_FIRST_STEPS = Object.freeze([...LOCK_FIRST_PHASES, "wake"]);
export const LOCK_FIRST_STATE_REL = ".shiba/selfhost-install.json";

export function validateDeployPhase(value) {
  const phase = value ?? "open";
  if (!LOCK_FIRST_PHASES.includes(phase)) {
    throw new Error(`SHIBA_DEPLOY_PHASE must be one of ${LOCK_FIRST_PHASES.join(", ")}`);
  }
  return phase;
}

export function lockFirstChildArgs(args) {
  const forwarded = args.filter((arg) => arg !== "--lock-first");
  return forwarded.includes("--skip-build") ? forwarded : [...forwarded, "--skip-build"];
}

export function assertLockFirstEligible({ stage, operation, env }) {
  if (operation !== "deploy") throw new Error("--lock-first is a deploy operation, not a plan or destroy operation");
  if (stage !== "live") throw new Error("--lock-first is only for the self-hosted live install stage");
  if (env.SHIBA_DEPLOY_PHASE) throw new Error("SHIBA_DEPLOY_PHASE is internal to lock-first child deploys; do not set it manually");
  if (env.SHIBA_SELF_HOST !== "1") {
    throw new Error("--lock-first refuses non-self-host production deploys; set SHIBA_SELF_HOST=1 explicitly");
  }
  if (!env.WORKER_HOSTNAME?.trim()) throw new Error("--lock-first requires WORKER_HOSTNAME for the final health check");
  if (env.WORKER_HOSTNAME.trim() === "app.tryshiba.dev") {
    throw new Error("--lock-first refuses the canonical upstream production hostname app.tryshiba.dev");
  }
  const accessEmails = (env.ACCESS_EMAILS ?? "").split(",").map((email) => email.trim()).filter(Boolean);
  if (accessEmails.length === 0) throw new Error("--lock-first requires ACCESS_EMAILS so Access exists before the open Worker deploy");
}

export function lockFirstStatePath(root) {
  return resolve(root, LOCK_FIRST_STATE_REL);
}

function validStateShape(state) {
  return state && typeof state === "object" && state.version === 1 &&
    typeof state.stage === "string" && typeof state.host === "string" &&
    state.completed && typeof state.completed === "object" && !Array.isArray(state.completed);
}

export function readLockFirstState(root) {
  const path = lockFirstStatePath(root);
  if (!existsSync(path)) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`cannot parse ${LOCK_FIRST_STATE_REL}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!validStateShape(parsed)) throw new Error(`${LOCK_FIRST_STATE_REL} is not a version-1 lock-first state file`);
  return parsed;
}

export function writeLockFirstState(root, state) {
  if (!validStateShape(state)) throw new Error("refusing to write malformed lock-first state");
  const path = lockFirstStatePath(root);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

function stateForContext(state, { stage, host }) {
  if (state && state.stage === stage && state.host === host) return state;
  return { version: 1, stage, host, completed: {}, updatedAt: new Date().toISOString() };
}

export function pendingLockFirstWork(state, context) {
  const current = stateForContext(state, context);
  return {
    deployPhases: LOCK_FIRST_PHASES.filter((phase) => !current.completed[phase]),
    wake: !current.completed.wake,
  };
}

export function markLockFirstStep(state, step, context) {
  if (!LOCK_FIRST_STEPS.includes(step)) throw new Error(`unknown lock-first step ${step}`);
  const current = stateForContext(state, context);
  const updatedAt = new Date().toISOString();
  return {
    ...current,
    completed: { ...current.completed, [step]: updatedAt },
    updatedAt,
  };
}

export function internalHealthUrl(host) {
  const normalized = host.trim();
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(normalized) || normalized.includes("..")) {
    throw new Error("WORKER_HOSTNAME must be a lowercase DNS hostname for the health check");
  }
  return `https://${normalized}/internal/health`;
}

const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));

export async function verifyInternalHealth({
  host,
  fetchImpl = fetch,
  attempts = 10,
  delayMs = 3000,
  sleep = wait,
}) {
  const url = internalHealthUrl(host);
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error("health check attempts must be a positive integer");
  let detail = "no response";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetchImpl(url, { headers: { Accept: "application/json" } });
      if (response.status === 200) {
        const body = await response.json().catch(() => null);
        if (response.headers?.get("x-shiba-bootstrap-lock") === "1") {
          detail = "bootstrap lock is still active";
        } else if (body?.ok === true) return { url, attempts: attempt };
        else detail = "HTTP 200 with an unexpected JSON body";
      } else {
        detail = `HTTP ${response.status}`;
      }
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    if (attempt < attempts) await sleep(delayMs);
  }
  throw new Error(`internal health check failed at ${url}: ${detail}`);
}
