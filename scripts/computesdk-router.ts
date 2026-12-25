#!/usr/bin/env node
/**
 * Runs one command in a sandbox from the ComputeSDK Sandbox Router, prints the
 * output, then destroys the sandbox so billing stops.
 *
 * This is not a Shiba run. These sandboxes have open internet access and no
 * Worker egress pin, so do not send private code or real keys to them.
 *
 * Usage (COMPUTE_API_KEY must be set):
 *   node scripts/computesdk-router.ts --plan             price and placement; creates nothing
 *   node scripts/computesdk-router.ts                    runs a default command
 *   node scripts/computesdk-router.ts "node --version"   runs your command
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const SANDBOXES_URL = "https://platform.computesdk.com/api/v1/sandboxes";
const API_KEYS_URL = "https://platform.computesdk.com/s/api-keys";
/** ComputeSDK stops the sandbox after this time, even if our destroy call never arrives. */
const LIFETIME_MS = 5 * 60_000;
const COMMAND_TIMEOUT_MS = 2 * 60_000;
const DESTROY_ATTEMPTS = 4;

interface Sandbox {
  id: string;
  status: string;
  provider: string | null;
}

interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Plan {
  ok: boolean;
  reason?: string;
  creditBalanceUsd: number;
  placement?: {
    provider: string;
    region: string | null;
    box?: { resources?: { cpus: number | null; memoryMb: number | null; ephemeralDiskMb: number | null } };
  };
  rate?: { usd: number; per: string };
}

class RouterError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const apiKey = process.env.COMPUTE_API_KEY?.trim();
const interrupted = new AbortController();

async function call<T>(method: string, path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${SANDBOXES_URL}${path}`, {
    method,
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
    signal,
  });
  const reply = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RouterError(response.status, `ComputeSDK answered ${response.status}: ${reply?.error ?? "no details"}`);
  }
  return reply as T;
}

/** Stops on Ctrl-C or after `timeoutMs`. Never used for destroy, which must still run after Ctrl-C. */
function stopAfter(timeoutMs: number): AbortSignal {
  return AbortSignal.any([interrupted.signal, AbortSignal.timeout(timeoutMs)]);
}

async function printPlan(): Promise<void> {
  const { plan } = await call<{ plan: Plan }>("POST", "", { size: "small", dryRun: true }, stopAfter(30_000));
  const resources = plan.placement?.box?.resources;
  console.log(`Can start: ${plan.ok ? "yes" : `no (${plan.reason ?? "no reason given"})`}`);
  console.log(`Credit balance: $${plan.creditBalanceUsd}`);
  if (plan.placement) console.log(`Provider: ${plan.placement.provider} (${plan.placement.region ?? "region not given"})`);
  if (resources) {
    console.log(`Size: ${resources.cpus} CPU, ${resources.memoryMb} MB memory, ${resources.ephemeralDiskMb} MB disk`);
  }
  if (plan.rate) console.log(`Price: $${plan.rate.usd} per ${plan.rate.per}`);
}

async function waitUntilRunning(sandbox: Sandbox): Promise<void> {
  const signal = stopAfter(LIFETIME_MS);
  let { status } = sandbox;
  while (status === "creating") {
    await sleep(2_000, undefined, { signal });
    ({ status } = (await call<{ sandbox: Sandbox }>("GET", `/${sandbox.id}`, undefined, signal)).sandbox);
  }
  if (status !== "running") throw new Error(`Sandbox ${sandbox.id} did not start. Its status is "${status}".`);
}

async function destroy(id: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await call("DELETE", `/${id}`, undefined, AbortSignal.timeout(30_000));
      break;
    } catch (error) {
      if (error instanceof RouterError && error.status === 404) break;
      if (attempt === DESTROY_ATTEMPTS) {
        throw new Error(`Could not destroy sandbox ${id}. Destroy it in the ComputeSDK dashboard to stop billing.`, {
          cause: error,
        });
      }
      await sleep(attempt * 1_000);
    }
  }
  console.log(`Destroyed sandbox ${id}.`);
}

async function runInSandbox(command: string): Promise<number> {
  const { sandbox } = await call<{ sandbox: Sandbox }>(
    "POST",
    "",
    { size: "small", timeoutMs: LIFETIME_MS, label: "sandbox-router-script", idempotencyKey: randomUUID() },
    // Not stopped by Ctrl-C: without the id in the reply, the sandbox could not be destroyed.
    AbortSignal.timeout(LIFETIME_MS),
  );
  console.log(`Created sandbox ${sandbox.id} on ${sandbox.provider ?? "a provider that is not named yet"}.`);
  try {
    await waitUntilRunning(sandbox);
    const result = await call<CommandResult>(
      "POST",
      `/${sandbox.id}/commands`,
      { command, timeoutMs: COMMAND_TIMEOUT_MS },
      stopAfter(COMMAND_TIMEOUT_MS + 30_000),
    );
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    console.log(`Exit code: ${result.exitCode}`);
    return result.exitCode;
  } finally {
    await destroy(sandbox.id);
  }
}

async function main(argument: string | undefined): Promise<number> {
  if (!apiKey) throw new Error(`COMPUTE_API_KEY is not set. Create a key at ${API_KEYS_URL}`);
  if (argument === "--plan") {
    await printPlan();
    return 0;
  }
  return runInSandbox(argument ?? "echo 'Hello from the sandbox' && uname -a");
}

process.once("SIGINT", () => interrupted.abort(new Error("Stopped by Ctrl-C.")));

try {
  process.exitCode = await main(process.argv[2]);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
