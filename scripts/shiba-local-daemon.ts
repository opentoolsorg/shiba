#!/usr/bin/env node
/**
 * shiba-local-daemon — the T51 "local" runtime's operator-side half.
 *
 * This process runs on the operator's machine (macOS/Linux, Node >= 20) and
 * is the ONLY side holding agent credentials: `claude auth login`,
 * `codex login`, provider API keys — whatever the operator's shell already
 * carries. Nothing credential-shaped ever transits the Worker; the Worker
 * posts a fully-computed run envelope and this daemon executes it.
 *
 *   SHIBA_WORKER_URL=https://shiba.example.com \
 *   LOCAL_ADAPTER_TOKEN=<the deployment's daemon bearer> \
 *   node scripts/shiba-local-daemon.ts [--once] [--poll <ms>]
 *
 * Optional paired Reason Network lane (off by default):
 *   SHIBA_REASON_NETWORK_COMPANION=1 \
 *   SHIBA_REASON_NETWORK_EXECUTABLE=/absolute/path/reason-network
 *
 * Or pair once with a dashboard-minted token (saves ~/.shiba-local/config.json):
 *   SHIBA_PAIRING_TOKEN=<token> node scripts/shiba-local-daemon.ts \
 *     --connect <workerUrl> --pair
 *
 * Loop: POST /api/local/claim → execute → POST /api/local/result.
 * Claims hold the machine's slot: while a run is executing here the daemon
 * does not claim another — one daemon, one run, one process lease.
 *
 * Layout under SHIBA_LOCAL_RUN_ROOT (default ~/.shiba-local):
 *   runs/<sandboxId>/work   the cloned repo (the run's working tree)
 *   runs/<sandboxId>/home   the run's HOME (config/credentials land here)
 *   leases/run/<id>.lease   this daemon's pid, held for the run's lifetime
 * A starting daemon reaps leases whose pid is dead and deletes the dead
 * workspace — a crash never strands a half-run directory.
 *
 * The constants and wire shapes mirror packages/shared/src/local-runtime.ts
 * — this file is dependency-free on purpose so an operator can run it with
 * nothing but Node and git installed.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import { unlinkSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { copyOperatorAuth, isSafePersonalApprovalReview, stagePersonalAuth, readPersonalAuthMaterial } from "./link-operator-auth.ts";
import { claudeKeychainEnvironment, inspectClaudeKeychainAccount, inspectStagedPersonalAccount, personalChildEnvironment, probePersonalAccount, usesClaudeKeychain, validatePersonalSelection } from "./personal-cli-auth.ts";
import { assertPersonalConfigurationSafe, assertPersonalEnvelope, personalGitArgs, personalResultForTransfer, personalRunPaths, personalSessionOptions, personalTransferFailure, validatePersonalBinding } from "./personal-execution-guard.ts";
import { captureExpectedDeliverables, validateExpectedDeliverables } from "./local-deliverables.ts";
import { collectLocalRepositorySnapshot } from "./local-repository-snapshot.ts";
import { connectReasonNetworkStdio, createReasonNetworkCompanion } from "./reason-network-companion.ts";
import { DockerRunner, advertisedDockerHarnesses, dockerRunnerConfig, dockerRunnerRequested, providerForDockerEnvelope, reapDockerRunnerResources } from "./docker-runner.ts";

const LOCAL_RUN_ROOT_TOKEN = "${SHIBA_LOCAL_RUN_ROOT}";
const MAX_STDERR_TAIL_CHARS = 8_000;
const MAX_STDOUT_TAIL_CHARS = 30_000;
const RECEIPT_COMMAND_CAP = 256;
const DEFAULT_POLL_MS = 3_000;
const DAEMON_VERSION = "0.1.0";
const HEARTBEAT_MS = 30_000;
const PROBED_HARNESSES = ["claude", "codex", "opencode", "agy"];
// EX_CONFIG: misconfiguration the operator must fix before retrying.
const EXIT_USAGE = 64;
// EX_TEMPFAIL: a second daemon over the same run root exits fast.
const EXIT_LOCKED = 75;
// EX_SOFTWARE: execution may still be alive; require operator intervention.
const EXIT_TERMINATION_UNKNOWN = 70;
// Cloudflare Access (or similar) returned HTML instead of JSON.
const EXIT_ACCESS = 76;
// Pairing token rejected (expired, reused, or malformed server-side).
const EXIT_PAIR_TOKEN = 77;
// EX_CONFIG: adapter token revoked — re-pair required.
const EXIT_REVOKED = 78;
// Worker has no local runtime (SHIBA_LOCAL_RUNTIME / LocalDispatch).
const EXIT_RUNTIME_OFF = 79;

const HELP_TEXT = `shiba-local-daemon — poll a Shiba deployment for local runs.

Usage:
  shiba-local-daemon [--once] [--poll <ms>]
  SHIBA_PAIRING_TOKEN=<token> shiba-local-daemon --connect <workerUrl> --pair
  shiba-local-daemon --inspect-personal-auth <claude-code|codex>
  shiba-local-daemon --personal-harness <claude-code|codex> --personal-billing native-subscription --personal-account <fingerprint>

Environment:
  SHIBA_WORKER_URL          Worker origin (https://…), unless saved by --pair
  SHIBA_PAIRING_TOKEN       Single-use pairing token, required by --pair; never an
                            argument, so it cannot appear in the process list
  LOCAL_ADAPTER_TOKEN       Deployment daemon bearer (legacy) or use --pair
  SHIBA_LOCAL_RUN_ROOT      State directory (default ~/.shiba-local)
  SHIBA_REASON_NETWORK_COMPANION=1
  SHIBA_REASON_NETWORK_EXECUTABLE=/absolute/path/reason-network

Exit codes:
  0   success (--once with no work, or completed run)
  1   run failed or transient claim/network error
  64  invalid CLI arguments
  70  process termination unconfirmed — stop remaining tools before retrying
  75  another daemon holds the lock on this run root
  76  HTML login page instead of JSON — bypass Access for /api/local/*
  77  pairing token expired, reused, or invalid
  78  adapter token revoked — mint a new pairing token
  79  local runtime disabled on the deployment (SHIBA_LOCAL_RUNTIME=1)
 130  SIGINT graceful stop
 143  SIGTERM graceful stop

See docs/remote-access.md and VERIFICATION/desktop.md.`;

/** Status hook for a host process (worker_thread); a no-op under plain node. */
const report = (msg) => process.parentPort?.postMessage({ type: "status", ...msg });

function fail(message, code = 1) {
  console.error(`shiba-local: ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const args = { once: false, pollMs: DEFAULT_POLL_MS, connect: "", pair: "" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--once") args.once = true;
    else if (argv[i] === "--connect" && argv[i + 1]) args.connect = argv[++i];
    else if (argv[i] === "--pair") {
      // The token is never an argument: argv is readable by other local
      // processes, a process's environment is not.
      const inline = argv[i + 1];
      if (inline !== undefined && !inline.startsWith("--"))
        fail("The pairing token is never an argument; set SHIBA_PAIRING_TOKEN.", EXIT_USAGE);
      args.pair = process.env.SHIBA_PAIRING_TOKEN ?? "";
      // One-shot: the value is consumed here and must not outlive this read in
      // the daemon's own environment (children would inherit it).
      delete process.env.SHIBA_PAIRING_TOKEN;
    }
    else if (argv[i] === "--inspect-personal-auth" && argv[i + 1]) args.inspectPersonal = argv[++i];
    else if (argv[i] === "--personal-harness" && argv[i + 1]) args.personalHarness = argv[++i];
    else if (argv[i] === "--personal-billing" && argv[i + 1]) args.personalBilling = argv[++i];
    else if (argv[i] === "--personal-account" && argv[i + 1]) args.personalAccount = argv[++i];
    else if (argv[i] === "--poll" && argv[i + 1]) {
      args.pollMs = Math.max(500, Number(argv[++i]) || DEFAULT_POLL_MS);
    } else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log(HELP_TEXT);
      process.exit(0);
    } else {
      fail(`Unknown argument ${argv[i]}`, EXIT_USAGE);
    }
  }
  const agentPairing = process.env.SHIBA_AGENT_HOST === "1";
  if (!agentPairing && args.connect && !args.pair)
    fail("--pair needs a token in SHIBA_PAIRING_TOKEN; it is never an argument.", EXIT_USAGE);
  if (!agentPairing && Boolean(args.connect) !== Boolean(args.pair))
    fail("--connect and --pair must be given together.", EXIT_USAGE);
  if (args.inspectPersonal && (! ["claude-code", "codex"].includes(args.inspectPersonal) || args.connect || args.personalHarness || args.personalBilling || args.personalAccount)) fail("Inspect one supported personal harness separately.", EXIT_USAGE);
  if (args.personalHarness || args.personalBilling || args.personalAccount) {
    try { args.personalSelection = validatePersonalSelection({ harness: args.personalHarness, billingMode: args.personalBilling, accountFingerprint: args.personalAccount }); }
    catch { fail("Explicit personal harness, native-subscription billing, and inspected account fingerprint are required.", EXIT_USAGE); }
  }
  return args;
}

const runRoot = process.env.SHIBA_LOCAL_RUN_ROOT ?? path.join(os.homedir(), ".shiba-local");
const operator = process.env.SHIBA_LOCAL_OPERATOR ?? `${os.userInfo().username}@${os.hostname()}`;
const configPath = path.join(runRoot, "config.json");
const hostname = os.hostname();
const platform = `${process.platform}-${process.arch}`;
let workerUrl = "";
let AUTH = {};
let reasonNetworkEnabled = false;
let reasonNetworkExecutablePath = "";
let reasonNetworkExecutableReady = false;
let machineId = "";
let harnesses = [];
let personalBinding, personalSelection, personalReceipt;
let personalRefreshPending, personalProbeController;
let activeRunId;
let activeHarnessChild;
let heldClaim;
let stopActiveExecution;
let terminationFailure;
let onTerminationFailure;
let agentHostMode = false;
let agentHost = null;
let deviceSigningKey = null;
let activeAgentCommand = null;
let dockerRunnerEnabled = false;
let activeDockerRunner = null;

const AGENT_HOST_POLL_WAIT_MS = 25_000;
const AGENT_HOST_WORDS = [
  "amber", "anchor", "apple", "arch", "atlas", "basil", "beacon", "birch",
  "breeze", "brook", "cable", "canyon", "cedar", "cinder", "clover", "comet",
  "coral", "cricket", "crystal", "dawn", "delta", "drift", "ember", "falcon",
  "fern", "flint", "forest", "frost", "garden", "glacier", "harbor", "hazel",
  "heron", "island", "jasper", "juniper", "kestrel", "lagoon", "lantern", "linden",
  "lotus", "lumen", "maple", "meadow", "meridian", "mesa", "mist", "onyx",
  "orchid", "otter", "pebble", "pepper", "pilot", "pine", "plover", "quartz",
  "raven", "reed", "ridge", "river", "rocket", "saffron", "sage", "shadow",
  "sierra", "silver", "solace", "sparrow", "spruce", "stone", "summit", "thicket",
  "timber", "topaz", "trails", "tulip", "umber", "valley", "velvet", "violet",
  "walnut", "willow", "zephyr", "zinnia",
];

function base64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}
function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}
function agentHostPhrase(pairingCode, publicKey) {
  const digest = createHash("sha256").update(`shiba-agent-host-verification-v1\n${sha256Hex(pairingCode)}\n${publicKey}`).digest();
  return [0, 1, 2].map((index) => AGENT_HOST_WORDS[digest[index] % AGENT_HOST_WORDS.length]).join("-");
}
function credentialClaims(credential) {
  const [, payload] = credential.split(".");
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}
async function signAgentHost(message) {
  const signature = await webcrypto.subtle.sign({ name: "Ed25519" }, deviceSigningKey, new TextEncoder().encode(message));
  return base64Url(signature);
}
async function loadDeviceKey() {
  const keyPath = path.join(runRoot, "agent-host-ed25519.json");
  await fs.mkdir(runRoot, { recursive: true, mode: 0o700 });
  try {
    const saved = JSON.parse(await fs.readFile(keyPath, "utf8"));
    deviceSigningKey = await webcrypto.subtle.importKey("pkcs8", Buffer.from(saved.privateKey, "base64url"), { name: "Ed25519" }, false, ["sign"]);
    return saved.publicKey;
  } catch {}
  const pair = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const privateKey = base64Url(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey));
  const publicKey = base64Url(await webcrypto.subtle.exportKey("spki", pair.publicKey));
  const temporary = `${keyPath}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify({ version: 1, publicKey, privateKey })}\n`, { mode: 0o600 });
  await fs.chmod(temporary, 0o600);
  await fs.rename(temporary, keyPath);
  deviceSigningKey = await webcrypto.subtle.importKey("pkcs8", Buffer.from(privateKey, "base64url"), { name: "Ed25519" }, false, ["sign"]);
  return publicKey;
}
async function agentCredentialProof(hostId, proofChallenge) {
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const signature = await signAgentHost(["shiba-agent-host-enrollment-v2", hostId, proofChallenge, timestamp, nonce].join("\n"));
  return { timestamp, nonce, signature };
}
async function signedAgentPost(sub, body, timeoutMs = 10_000) {
  if (!agentHost?.credential) throw Object.assign(new Error("agent host credential unavailable"), { status: 401 });
  if (sub !== "credentials/refresh" && agentHost.expiresAt - Date.now() < 30_000) await refreshAgentCredential();
  const encoded = JSON.stringify(body ?? {});
  const pathName = `/api/agent-host/${sub}`;
  const claims = credentialClaims(agentHost.credential);
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const canonical = ["shiba-agent-host-request-v1", "POST", pathName, timestamp, nonce, sha256Hex(encoded), claims.credentialId].join("\n");
  const res = await fetch(`${workerUrl}${pathName}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/json",
      "X-Shiba-Agent-Host-Credential": agentHost.credential,
      "X-Shiba-Agent-Host-Id": agentHost.hostId,
      "X-Shiba-Agent-Host-Timestamp": timestamp,
      "X-Shiba-Agent-Host-Nonce": nonce,
      "X-Shiba-Agent-Host-Signature": await signAgentHost(canonical),
    },
    body: encoded,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (res.status >= 300 && res.status < 400) throw Object.assign(new Error(`${sub}: redirected instead of JSON`), { status: res.status, accessHtml: true });
  if (!res.ok) throw Object.assign(new Error(`${sub}: HTTP ${res.status}`), { status: res.status });
  return text ? JSON.parse(text) : {};
}
let agentCredentialRefreshPromise = null;
async function refreshAgentCredential() {
  if (agentCredentialRefreshPromise) return agentCredentialRefreshPromise;
  agentCredentialRefreshPromise = (async () => {
    try {
      const response = await signedAgentPost("credentials/refresh", {}, 10_000);
      agentHost = { ...agentHost, credential: response.credential, credentialId: response.credentialId, expiresAt: response.expiresAt, folderGrant: response.folderGrant };
    } catch (error) {
      if (![401, 403].includes(error.status)) throw error;
      // A host that was offline past rotation can re-prove possession of its
      // device key with the enrollment challenge; revocation still fails here.
      await requestAgentCredential();
      return;
    }
    await writeConfig(await readConfig().then((config) => ({ ...config, agentHost })));
  })();
  try {
    await agentCredentialRefreshPromise;
  } finally {
    agentCredentialRefreshPromise = null;
  }
}
async function requestAgentCredential() {
  const proof = await agentCredentialProof(agentHost.hostId, agentHost.proofChallenge);
  const res = await fetch(`${workerUrl}/api/agent-host/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, hostId: agentHost.hostId, proofChallenge: agentHost.proofChallenge, ...proof }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw Object.assign(new Error(`credentials: HTTP ${res.status}`), { status: res.status });
  const response = await res.json();
  agentHost = { ...agentHost, credential: response.credential, credentialId: response.credentialId, expiresAt: response.expiresAt, folderGrant: response.folderGrant };
  const config = await readConfig();
  await writeConfig({ ...config, agentHost });
}
async function pairAgentHost(url, pairingCode) {
  workerUrl = deploymentOrigin(url);
  const publicKey = await loadDeviceKey();
  const response = await fetch(`${workerUrl}/api/agent-host/enroll`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: 1,
      pairingCode,
      hostname,
      platform,
      hostVersion: DAEMON_VERSION,
      publicKey,
      capabilities: { harnesses, maxConcurrentRuns: 1 },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    if (response.status === 401) fail("agent host pairing code expired, reused, or invalid — mint a new one in Remote Access.", EXIT_PAIR_TOKEN);
    fail(`agent host pairing failed: HTTP ${response.status}`);
  }
  const enrolled = await response.json();
  const localPhrase = agentHostPhrase(pairingCode, publicKey);
  if (enrolled.verificationPhrase !== localPhrase) fail("agent host verification phrase mismatch; do not approve this host.", EXIT_PAIR_TOKEN);
  await writeConfig({ workerUrl, agentHost: { hostId: enrolled.hostId, publicKey, keyFingerprint: enrolled.keyFingerprint, proofChallenge: enrolled.proofChallenge } });
  console.log(`shiba-local: agent host enrollment pending as ${enrolled.hostId}`);
  console.log(`shiba-local: verification phrase: ${enrolled.verificationPhrase}`);
  console.log("shiba-local: approve this exact phrase and select folder grants in Remote Access; the host will wait for its first credential.");
}
function realpathInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}
async function assertAgentRunRootGranted() {
  const grant = agentHost?.folderGrant;
  if (!grant?.roots?.length) fail("agent host has no approved folder grant.", EXIT_USAGE);
  await fs.mkdir(runRoot, { recursive: true, mode: 0o700 });
  const actual = await fs.realpath(runRoot);
  for (const root of grant.roots) {
    try {
      if (realpathInside(await fs.realpath(root), actual)) return;
    } catch {}
  }
  fail(`agent host run root ${runRoot} is outside every approved folder grant.`, EXIT_USAGE);
}
const groupedChildren = new WeakSet();
const closedChildren = new WeakSet();
const ownedChildren = new Set();
const childTerminations = new WeakMap();

function unconfirmedTermination(detail) {
  terminationFailure ??= new Error(`Local process termination unconfirmed (${detail}); child processes may still be running. Stop them before restarting the daemon.`);
  console.error(`shiba-local: ${terminationFailure.message}`);
  onTerminationFailure?.(terminationFailure);
}

/** Signal only a group that this daemon explicitly created for this child. */
function signalOwnedChild(child, signal) {
  if (!child) return;
  try {
    if (groupedChildren.has(child) && Number.isInteger(child.pid) && child.pid > 1 && child.pid !== process.pid) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch (error) {
    if (error.code === "ESRCH") return;
    unconfirmedTermination(`${signal}: ${error.code ?? "signal failed"}`);
    return false;
  }
}

function terminateOwnedChild(child) {
  // One termination owns escalation when deadline and command timeout coincide.
  if (childTerminations.has(child)) return childTerminations.get(child);
  // Native providers may close during the final checkpoint. Do not wait for
  // another close event after actual closure and successful group cleanup.
  if (closedChildren.has(child) && !groupedChildren.has(child)) return Promise.resolve(true);
  const termination = new Promise((resolve) => {
    const escalation = setTimeout(() => signalOwnedChild(child, "SIGKILL"), 1500);
    const confirmation = setTimeout(() => {
      if (!terminationFailure) unconfirmedTermination("SIGKILL: exit not observed");
      resolve(false);
    }, 1700);
    child.once("close", () => {
      clearTimeout(escalation);
      clearTimeout(confirmation);
      resolve(true);
    });
    signalOwnedChild(child, "SIGTERM");
  });
  childTerminations.set(child, termination);
  return termination;
}

function ownChild(child, detached, execution) {
  ownedChildren.add(child);
  child.once("close", () => { closedChildren.add(child); ownedChildren.delete(child); });
  if (detached && Number.isInteger(child.pid) && child.pid > 1 && child.pid !== process.pid) {
    groupedChildren.add(child);
    // A CLI must not leave its tools running after its own process exits.
    child.once("exit", () => {
      if (signalOwnedChild(child, "SIGKILL") !== false) groupedChildren.delete(child);
    });
  }
  if (execution) {
    const abort = () => terminateOwnedChild(child);
    execution.signal.addEventListener("abort", abort, { once: true });
    child.once("close", () => execution.signal.removeEventListener("abort", abort));
    if (execution.signal.aborted || execution.finished()) abort();
  }
  return child;
}

async function post(sub, body) {
  if (agentHostMode) {
    if (sub === "claim") {
      const polled = await signedAgentPost("poll", { waitMs: AGENT_HOST_POLL_WAIT_MS }, AGENT_HOST_POLL_WAIT_MS + 10_000);
      const command = polled.command;
      if (!command) return { envelope: null };
      if (command.type !== "tool.call" || command.tool !== "shiba.local.run") throw new Error("agent host received an unsupported tool call.");
      activeAgentCommand = command;
      return { envelope: command.input.envelope, claimToken: command.leaseId };
    }
    if (sub === "result") {
      if (!activeAgentCommand) throw new Error("agent host result without an active tool call.");
      return signedAgentPost(`ack/${activeAgentCommand.commandId}`, {
        leaseId: body.claimToken,
        result: { status: body.result.status === "completed" ? "completed" : "failed", runResult: body.result },
      }, 20_000);
    }
    if (["events", "approval", "control"].includes(sub)) return signedAgentPost(sub, body, 10_000);
    if (sub === "heartbeat") return signedAgentPost("heartbeat", {}, 10_000);
    throw new Error(`agent host does not implement legacy verb ${sub}`);
  }
  const encoded = JSON.stringify(body);
  if (personalBinding && Buffer.byteLength(encoded, "utf8") > (sub === "result" ? 8 * 1024 * 1024 : sub === "events" ? 1024 * 1024 : 16 * 1024)) {
    stopActiveExecution?.("Personal request exceeds its transfer limit.");
    throw Object.assign(new Error("Personal request exceeds its transfer limit."), { status: 413 });
  }
  const res = await fetch(`${workerUrl}/api/local/${sub}`, {
    method: "POST",
    redirect: "manual",
    headers: { ...AUTH, "content-type": "application/json" },
    body: encoded,
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (personalBinding && sub === "events" && res.status === 413) stopActiveExecution?.("Personal event transfer was refused by the server.");
  return parseLocalApiResponse(sub, res, text);
}

async function get(sub) {
  const res = await fetch(`${workerUrl}/api/local/${sub}`, { headers: AUTH, redirect: "manual", signal: AbortSignal.timeout(10_000) });
  const text = await res.text();
  return parseLocalApiResponse(sub, res, text);
}

function looksLikeHtml(text) {
  const sample = text.trimStart().slice(0, 256).toLowerCase();
  return sample.startsWith("<!doctype") || sample.startsWith("<html") || (sample.startsWith("<") && sample.includes("cloudflare access"));
}

/** Turn Worker responses into JSON or operator-actionable errors (Access HTML, runtime off). */
function parseLocalApiResponse(sub, res, text) {
  if (res.status >= 300 && res.status < 400) {
    throw Object.assign(new Error(`${sub}: HTTP ${res.status} redirected instead of JSON — check the Cloudflare Access bypass for ${workerUrl}/api/local/*. Credentials were not forwarded.`), { status: res.status, accessHtml: true });
  }
  if (!res.ok) {
    if (res.status === 404) {
      throw Object.assign(
        new Error(
          `${sub}: local runtime is not enabled on this deployment — set SHIBA_LOCAL_RUNTIME=1, bind LocalDispatch, and configure PAIRING_SECRET or LOCAL_ADAPTER_TOKEN.`,
        ),
        { status: res.status, runtimeOff: true },
      );
    }
    if (looksLikeHtml(text)) {
      throw Object.assign(
        new Error(
          `${sub}: got an HTML login page instead of JSON — bypass Cloudflare Access (or similar) for ${workerUrl}/api/local/* before pairing or claiming runs.`,
        ),
        { status: res.status, accessHtml: true },
      );
    }
    // The body is not quoted: it is Worker-controlled text and belongs in
    // neither a log nor an operator's copy.
    throw Object.assign(new Error(`${sub}: HTTP ${res.status}`), { status: res.status });
  }
  if (text === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    if (looksLikeHtml(text)) {
      throw Object.assign(new Error(`${sub}: got an HTML login page instead of JSON — bypass Cloudflare Access for ${workerUrl}/api/local/*.`), { status: res.status, accessHtml: true });
    }
    throw Object.assign(new Error(`${sub}: response was not JSON`), {
      status: res.status,
      badJson: true,
    });
  }
}

function rethrowLocalApiError(error, context) {
  if (error?.runtimeOff) fail(error.message, EXIT_RUNTIME_OFF);
  if (error?.accessHtml) fail(error.message, EXIT_ACCESS);
  if (context === "pair" && error?.status === 401) {
    fail("pairing token expired, reused, or invalid — mint a new one in Remote Access.", EXIT_PAIR_TOKEN);
  }
  if (context === "pair") fail(`pairing failed: ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error) throw error;
  throw new Error(String(error));
}

/** Validate the local opt-in before pairing or heartbeat, and refresh it to withdraw stale capability. */
async function refreshReasonNetworkCapability({ strict = false } = {}) {
  reasonNetworkEnabled = process.env.SHIBA_REASON_NETWORK_COMPANION === "1";
  reasonNetworkExecutablePath = process.env.SHIBA_REASON_NETWORK_EXECUTABLE ?? "";
  reasonNetworkExecutableReady = false;
  if (!reasonNetworkEnabled) return false;
  if (process.env.LOCAL_ADAPTER_TOKEN)
    return strict ? fail("Reason Network companion requires a paired per-machine daemon credential; deployment-wide LOCAL_ADAPTER_TOKEN mode cannot claim scoped Reason operations.") : false;
  if (!reasonNetworkExecutablePath.startsWith("/"))
    return strict ? fail("Set SHIBA_REASON_NETWORK_EXECUTABLE to the absolute path of an already-installed reason-network binary; Shiba will not install it.") : false;
  try {
    const executable = await fs.stat(reasonNetworkExecutablePath);
    if (!executable.isFile() || (process.platform !== "win32" && (executable.mode & 0o111) === 0))
      return strict ? fail("SHIBA_REASON_NETWORK_EXECUTABLE must point to an executable regular file.") : false;
    reasonNetworkExecutableReady = true;
  } catch (error) {
    if (strict) {
      if (error?.code === "ENOENT" || error?.code === "EACCES") fail("SHIBA_REASON_NETWORK_EXECUTABLE must point to an existing executable; Shiba will not install it.");
      throw error;
    }
  }
  return reasonNetworkExecutableReady;
}

/** Only an explicitly enabled daemon may spawn the already-installed Reason MCP executable. */
async function sendReasonNetworkMessage(operation, onSendAttempt) {
  const executablePath = process.env.SHIBA_REASON_NETWORK_EXECUTABLE ?? "";
  if (!executablePath.startsWith("/")) throw new Error("SHIBA_REASON_NETWORK_EXECUTABLE must be an absolute path to the user-installed reason-network binary.");
  return createReasonNetworkCompanion({
    connect: () => connectReasonNetworkStdio({ executablePath, onSendAttempt }),
    // MCP initialization and tools/list can take time. Revalidate the claim only
    // after setup, immediately before the outbound send call.
    beforeSend: async (claimedOperation) => {
      const current = await get(`reason-network/v1/operations/${encodeURIComponent(claimedOperation.operationId)}`);
      if (current.state === "unknown") return "expired";
      return current.state === "claimed" && current.cancelRequested !== true && current.sendAllowed === true;
    },
  })(operation);
}

async function processReasonNetworkClaim(claim) {
  const operation = claim.operation;
  if (!operation) return false;
  const settle = async (state, messageId) => post("reason-network/v1/result", { operationId: operation.operationId, claimToken: operation.claimToken, state, ...(messageId ? { messageId } : {}) });
  let attempted = false;
  try {
    const current = await get(`reason-network/v1/operations/${encodeURIComponent(operation.operationId)}`);
    if (current.state === "unknown") return true;
    if (current.state !== "claimed" || current.cancelRequested || current.sendAllowed !== true) { await settle("cancelled"); return true; }
    // Close the grant-revocation/cancellation window as far as the protocol allows.
    const latest = await get(`reason-network/v1/operations/${encodeURIComponent(operation.operationId)}`);
    if (latest.state === "unknown") return true;
    if (latest.state !== "claimed" || latest.cancelRequested || latest.sendAllowed !== true) { await settle("cancelled"); return true; }
    const result = await sendReasonNetworkMessage(operation, () => { attempted = true; });
    if (result.state === "expired") return true;
    await settle(result.state, result.messageId);
  } catch (error) {
    // Only the send_message RPC write can make delivery uncertain, not connection or discovery.
    console.error(`shiba-local: Reason Network operation ${operation.operationId} ${attempted ? "outcome is unknown" : "was not sent"}: ${error.message}`);
    if (error.status === 401) await revoked();
    await settle(attempted ? "unknown" : "rejected").catch(() => {});
  }
  return true;
}

// ── Signal receipts — same shape the sandbox adapter emits ──────────────
const signals = [];
function milestone(kind, detail) {
  signals.push(detail !== undefined ? { kind, at: Date.now(), detail } : { kind, at: Date.now() });
}
function receipt(command, extra) {
  return JSON.stringify({ command: command.slice(0, RECEIPT_COMMAND_CAP), ...extra });
}

/** Identical quoting to src/security.ts shellJoin — verify greps this form. */
function shellQuote(arg) {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}
function shellJoin(argv) {
  return argv.map(shellQuote).join(" ");
}

function boundTail(text, max) {
  return text.length <= max ? text : `…[truncated ${text.length - max} chars]\n${text.slice(-max)}`;
}

// ── Leases ──────────────────────────────────────────────────────────────
const leasePath = (id) => path.join(runRoot, "leases", "run", `${id}.lease`);

// ── Single-instance lock ────────────────────────────────────────────────
const lockPath = path.join(runRoot, "daemon.lock");
// A pid alone can be recycled after a reboot; pairing it with boot time can't.
const BOOT_SKEW_MS = 60_000;
const bootAt = () => Math.round(Date.now() - os.uptime() * 1000);

/** A lock is live only when its JSON parses, its pid answers, and it was written this boot. */
async function lockIsLive(raw) {
  let lock;
  try {
    lock = JSON.parse(raw);
  } catch {
    return false;
  }
  if (typeof lock?.pid !== "number" || !(await holderAlive(lock.pid))) return false;
  return typeof lock.bootAt !== "number" || Math.abs(lock.bootAt - bootAt()) <= BOOT_SKEW_MS;
}

/** Exclusive-create the lock; a live holder wins, a stale one is taken over once. */
async function acquireLock() {
  await fs.mkdir(runRoot, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    let handle;
    try {
      handle = await fs.open(lockPath, "wx");
      await handle.writeFile(
        JSON.stringify({ pid: process.pid, at: Date.now(), bootAt: bootAt() }),
      );
      await handle.close();
      // process.exit skips async cleanup — release must be synchronous.
      process.on("exit", () => {
        // revoked()/fail() exit without gracefulStop; don't orphan a mid-run harness.
        signalOwnedChild(activeHarnessChild, "SIGKILL");
        try {
          unlinkSync(lockPath);
        } catch {}
      });
      return;
    } catch (error) {
      if (handle !== undefined) await handle.close().catch(() => {});
      if (error.code !== "EEXIST") throw error;
    }
    const raw = await fs.readFile(lockPath, "utf8").catch(() => null);
    if (raw === null) continue;
    if (await lockIsLive(raw)) {
      fail(`another shiba-local daemon is running (pid ${JSON.parse(raw).pid})`, EXIT_LOCKED);
    }
    // rename is atomic: of several racers over one stale lock, exactly one moves it.
    const claimed = `${lockPath}.${process.pid}.stale`;
    try {
      await fs.rename(lockPath, claimed);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      continue;
    }
    // A racer may have already replaced the stale lock with its live one; hand it back.
    if ((await fs.readFile(claimed, "utf8").catch(() => raw)) !== raw) {
      await fs.link(claimed, lockPath).catch(() => {});
    }
    await fs.rm(claimed, { force: true });
  }
  fail("another shiba-local daemon is running (stale lock)", EXIT_LOCKED);
}

async function holderAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

async function writeLease(id) {
  const file = leasePath(id);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ pid: process.pid, at: Date.now() }));
  return file;
}

async function releaseLease(id) {
  await fs.rm(leasePath(id), { force: true });
}

/** Reap dead holders' leases + workspaces at startup — crash recovery. */
async function reapDeadWorkspaces() {
  const dir = path.join(runRoot, "leases", "run");
  const entries = await fs.readdir(dir).catch(() => []);
  for (const entry of entries) {
    if (!entry.endsWith(".lease")) continue;
    const file = path.join(dir, entry);
    let pid = null;
    try {
      pid = JSON.parse(await fs.readFile(file, "utf8")).pid;
    } catch {
      pid = null;
    }
    const alive = typeof pid === "number" && (await holderAlive(pid)) && pid !== process.pid;
    if (alive) continue;
    const sandboxId = entry.slice(0, -".lease".length);
    await fs.rm(file, { force: true });
    // The workspace belonged to the dead holder — deleting it is the lease
    // semantic. Nothing re-queues a claimed run: the record stays claimed
    // until the adapter's deadline settles it as an error.
    await fs.rm(path.join(runRoot, "runs", sandboxId), { recursive: true, force: true });
  }
}

// ── Exec ────────────────────────────────────────────────────────────────
function matchesPrefix(argv, prefix) {
  if (prefix.length === 0 || prefix.length > argv.length) return false;
  return prefix.every((token, i) => argv[i] === token);
}

// Repository-controlled children must never inherit the daemon's adapter bearer,
// GitHub token, cloud credentials, or arbitrary shell secrets. Provider keys
// below are intentional local-harness credentials, not daemon control tokens.
function childEnvironment(harness) {
  const allowed = [
    "PATH",
    "HOME",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "TERM",
    "USER",
    "LOGNAME",
    "SHELL",
    "SystemRoot",
    "COMSPEC",
    "PATHEXT",
  ];
  const providerKeys = {
    claude: ["ANTHROPIC_API_KEY"],
    codex: ["OPENAI_API_KEY"],
    opencode: ["OPENCODE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_API_KEY"],
    agy: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  };
  const provider = harness?.startsWith("claude") ? "claude" : harness?.startsWith("codex") ? "codex" : harness;
  return Object.fromEntries(
    [...allowed, ...(providerKeys[provider] ?? [])]
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
}

function runProcess(argv, opts = {}) {
  const execution = opts.execution;
  if (execution && Date.now() >= execution.deadlineAt) execution.stop("Local run deadline exceeded.");
  if (!opts.cleanup && (stopping || terminationFailure || execution?.signal.aborted || execution?.finished())) {
    return Promise.resolve({ stdout: "", stderr: "Local execution was stopped before spawning a command.", exitCode: -2, timedOut: true });
  }
  return new Promise((resolve) => {
    const detached = process.platform !== "win32";
    const child = ownChild(spawn(argv[0], argv.slice(1), {
      cwd: opts.cwd,
      env: opts.env ?? childEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
      detached,
    }), detached, execution);
    activeHarnessChild = child;
    opts.onChild?.(child);
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          killed = true;
          terminateOwnedChild(child);
        }, opts.timeoutMs)
      : null;
    child.stdout.on("data", (d) => {
      stdout = boundTail(stdout + d.toString(), MAX_STDOUT_TAIL_CHARS);
      opts.onStdoutBytes?.(d);
      opts.onStdout?.(d.toString());
    });
    child.stderr.on("data", (d) => {
      stderr = boundTail(stderr + d.toString(), MAX_STDERR_TAIL_CHARS);
      opts.onStderr?.(d.toString());
    });
    child.on("error", (error) => {
      if (activeHarnessChild === child) activeHarnessChild = undefined;
      if (timer) clearTimeout(timer);
      resolve({ stdout, stderr: `${stderr}\n${error.message}`.trim(), exitCode: -1, error });
    });
    child.on("close", (code) => {
      if (activeHarnessChild === child) activeHarnessChild = undefined;
      if (timer) clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: killed ? -2 : (code ?? -1), timedOut: killed });
    });
  });
}

/**
 * scopedExec's local twin: the envelope's allowlist decides, the receipts
 * carry the same {"command","exit"|"refused"|"thrown"} detail the sandbox
 * emits — T43's verify reads them identically.
 */
async function scopedLocalExec(argv, allowlist, opts = {}) {
  const command = shellJoin(argv);
  milestone("exec.invoked", receipt(command, {}));
  const allowed = allowlist.some((prefix) => matchesPrefix(argv, prefix));
  if (!allowed) {
    milestone("exec.settled", receipt(command, { refused: true }));
    return { stdout: "", stderr: "", exitCode: -1, refused: true };
  }
  const started = Date.now();
  const dockerRunner = opts.dockerRunner;
  const launch = dockerRunner ? dockerRunner.launchArgv(argv, { cwd: opts.cwd, env: opts.env ?? {} }) : argv;
  const runOpts = { ...opts, cwd: dockerRunner ? undefined : opts.cwd, env: dockerRunner ? childEnvironment() : opts.env };
  delete runOpts.dockerRunner;
  const result = await runProcess(launch, runOpts);
  milestone(
    "exec.settled",
    result.exitCode < -1
      ? receipt(command, { thrown: true, ms: Date.now() - started })
      : receipt(command, { exit: result.exitCode, ms: Date.now() - started }),
  );
  return result;
}

// ── Envelope handling ───────────────────────────────────────────────────
function substitute(value, root) {
  return value.split(LOCAL_RUN_ROOT_TOKEN).join(root);
}

function errorResult(summary, exitCode = -1) {
  return {
    status: "error",
    exitCode,
    summary: boundTail(terminationFailure ? `${summary} ${terminationFailure.message}` : summary, 16_384),
    stderrTail: "",
    changedFiles: [],
    diff: "",
    files: [],
    signals: [...signals],
  };
}

async function collectResult(envelope, root, execution, baseRevision) {
  const cloneDir = substitute(envelope.cloneDir, root);
  try {
    if (envelope.executionTarget?.kind === "artifact-workspace") {
      const files = await captureExpectedDeliverables(cloneDir, envelope.expectedDeliverables);
      return { files, changedFiles: files.map((file) => file.path), diff: "" };
    }
    return await collectLocalRepositorySnapshot({ cloneDir, baseRevision, expectedDeliverables: envelope.expectedDeliverables,
      git: async (args, maxBytes) => {
        const chunks = [];
        let byteLength = 0;
        const result = await runProcess(personalBinding ? personalGitArgs(["-C", cloneDir, ...args]) : ["git", "-C", cloneDir, ...args], { execution, timeoutMs: 60_000,
          ...(personalBinding ? { env: personalChildEnvironment(substitute(envelope.homeDir, root), process.env, envelope.harness) } : {}),
          onStdoutBytes: (chunk) => {
            byteLength += chunk.length;
            if (byteLength <= maxBytes) chunks.push(chunk);
          },
        });
        if (result.exitCode !== 0 || byteLength > maxBytes) throw new Error(`git ${args[0]} failed or exceeded its complete output limit: ${result.stderr.slice(0, 500)}`);
        return Buffer.concat(chunks);
      },
    });
  } catch (error) {
    return { error: error.message };
  }
}

async function execute(envelope, claimToken) {
  if (personalBinding) {
    try { assertPersonalEnvelope(envelope, { binding: personalBinding, selection: personalSelection, machineId, receipt: personalReceipt }); }
    catch { return errorResult("Personal execution authorization or account changed."); }
  } else if (envelope.personalExecution) return errorResult("Personal execution requires its owner-bound paired machine.");
  // Receipts belong to one approved task, even in a long-lived daemon.
  signals.length = 0;
  const startedAt = Date.now();
  const root = personalBinding ? personalRunPaths(runRoot, envelope.sandboxId).root : path.join(runRoot, "runs", envelope.sandboxId);
  const cloneDir = substitute(envelope.cloneDir, root);
  const homeDir = substitute(envelope.homeDir, root);
  const env = personalBinding ? personalChildEnvironment(homeDir, process.env, envelope.harness) : childEnvironment(envelope.harness);
  for (const [key, value] of Object.entries(envelope.env)) {
    if (key === "LOCAL_ADAPTER_TOKEN" || key === "GITHUB_TOKEN" || key === "GH_TOKEN") continue;
    env[key] = substitute(value, root);
  }
  env.HOME = homeDir;
  let executionEnv = env;
  let dockerRunner = null;

  const deadline = envelope.deadlineAt - startedAt;
  const remaining = () => Math.max(1, deadline - (Date.now() - startedAt));
  if (deadline <= 0) return errorResult("Local run deadline expired before execution.");
  let stopReason = "";
  const abortController = new AbortController();
  let controlPending = false;
  let executionFinished = false;
  const stopExecution = (reason) => {
    if (executionFinished || stopReason) return;
    stopReason = reason;
    abortController.abort();
  };
  stopActiveExecution = stopExecution;
  const execution = { signal: abortController.signal, deadlineAt: envelope.deadlineAt,
    stop: stopExecution, finished: () => executionFinished };
  const stopped = () => {
    if (Date.now() >= envelope.deadlineAt) stopExecution("Local run deadline exceeded.");
    return stopReason !== "";
  };
  const deadlineTimer = setTimeout(() => stopExecution("Local run deadline exceeded."), deadline);
  deadlineTimer.unref();
  // A cancelled mailbox invalidates the claim (409). It must also stop
  // laptop execution; silently ignoring that response leaves the CLI alive.
  // This monitor covers both native sessions and older argv envelopes.
  const controlTimer = setInterval(async () => {
    if (Date.now() >= envelope.deadlineAt) stopExecution("Local run deadline exceeded.");
    if (controlPending || stopReason) return;
    controlPending = true;
    try {
      const control = await post("control", { sandboxId: envelope.sandboxId, claimToken });
      if (executionFinished) return;
      if (control.interrupt) stopExecution("Local run interrupted.");
    } catch (error) {
      if (executionFinished) return;
      if (error.status === 401) await revoked();
      if (error.status === 409 || error.status === 404 || error.status === 403) {
        stopExecution("Local run claim was revoked or cancelled.");
      }
    } finally {
      controlPending = false;
    }
  }, 400);
  controlTimer.unref();

  try {
    await writeLease(envelope.sandboxId);
    let personalMaterial;
    const claudeKeychain = Boolean(personalBinding) && usesClaudeKeychain(envelope.harness);
    const inspectPersonalAccount = () => claudeKeychain
      ? inspectClaudeKeychainAccount({ signal: execution.signal })
      : inspectStagedPersonalAccount({ harness: envelope.harness, homeDir, material: personalMaterial, signal: execution.signal });
    if (personalBinding) {
      // Stage only the approved provider, before any repository-controlled code.
      await fs.rm(root, { recursive: true, force: true });
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      if (!claudeKeychain) personalMaterial = await stagePersonalAuth(homeDir, process.env.HOME, envelope.harness);
      const receipt = await inspectPersonalAccount();
      assertPersonalEnvelope(envelope, { binding: personalBinding, selection: personalSelection, machineId, receipt });
      const current = await post("control", { sandboxId: envelope.sandboxId, claimToken });
      if (current.interrupt || stopped()) return errorResult("Personal execution was cancelled before clone.");
    }
    const artifact = envelope.executionTarget?.kind === "artifact-workspace";
    if (envelope.executionTarget && !artifact) return errorResult("Unsupported local execution target.");
    if (artifact) {
      validateExpectedDeliverables(envelope.executionTarget.expectedDeliverables);
      if (personalBinding || envelope.personalExecution || envelope.repoUrl !== "" || !envelope.executionTarget.expectedDeliverables.length ||
        JSON.stringify(envelope.executionTarget.expectedDeliverables) !== JSON.stringify(envelope.expectedDeliverables)) {
        return errorResult("Local artifact target does not match approved deliverables or repository authority.");
      }
    }
    let baseRevision;
    // 1. clone — git on the operator's PATH, operator's own git credentials.
    await fs.rm(cloneDir, { recursive: true, force: true });
    await fs.mkdir(cloneDir, { recursive: true });
    if (!artifact) {
      const clone = await runProcess(
        personalBinding ? personalGitArgs(["clone", "--no-recurse-submodules", "--branch", envelope.baseBranch, "--", envelope.repoUrl, cloneDir]) : ["git", "clone", "--branch", envelope.baseBranch, envelope.repoUrl, cloneDir],
        { timeoutMs: Math.min(remaining(), 5 * 60 * 1000), execution, ...(personalBinding ? { env } : {}) },
      );
      if (stopReason) return errorResult(stopReason);
      if (clone.exitCode !== 0) {
        if (personalBinding) return errorResult("Anonymous public repository clone failed; no credential or branch fallback was attempted.");
        // Branch may not exist remotely; clone default then checkout.
        const fallback = await runProcess(["git", "clone", envelope.repoUrl, cloneDir], {
          timeoutMs: Math.min(remaining(), 5 * 60 * 1000),
          execution,
        });
        if (fallback.exitCode !== 0) {
          return errorResult(`git clone failed: ${fallback.stderr.slice(0, 1000)}`);
        }
        const checkout = await runProcess(
          [
            "git",
            "-C",
            cloneDir,
            "checkout",
            "-B",
            envelope.baseBranch,
            `origin/${envelope.baseBranch}`,
          ],
          { timeoutMs: 60_000, execution },
        );
        if (checkout.exitCode !== 0) {
          return errorResult(
            `git checkout ${envelope.baseBranch} failed: ${checkout.stderr.slice(0, 500)}`,
          );
        }
      }

      // Freeze the actual cloned base before setup or repository-controlled code
      // can move HEAD or its branch. Publication must use this exact revision.
      const base = await runProcess(["git", "--no-replace-objects", "-C", cloneDir, "rev-parse", "--verify", "HEAD^{commit}"], { execution, timeoutMs: 60_000, ...(personalBinding ? { env } : {}) });
      baseRevision = base.stdout.trim();
      if (base.exitCode !== 0 || !/^[a-f0-9]{40}$/.test(baseRevision)) return errorResult("Could not freeze the repository base revision.");
    }

    if (dockerRunnerEnabled) {
      try {
        const provider = providerForDockerEnvelope(envelope);
        const config = dockerRunnerConfig(process.env);
        dockerRunner = new DockerRunner({
          ...config,
          root,
          sandboxId: envelope.sandboxId,
          provider,
          credential: process.env[provider.keyEnv],
          hostRun: (argv, opts) => runProcess(argv, { ...opts, cleanup: true }),
        });
        await dockerRunner.start();
        activeDockerRunner = dockerRunner;
        executionEnv = dockerRunner.prepareSessionEnv(env);
      } catch (error) {
        return errorResult(`Docker runner setup failed before execution: ${error.message}`);
      }
    }

    // 2. setup ops — the same prefix allowlist the sandbox adapter applies.
    await fs.mkdir(homeDir, { recursive: true });
    // Subscription CLIs read auth from the run HOME. Copy those files
    // read-only. Never symlink the operator's ~/.claude or ~/.codex.
    // Docker runner mode never copies operator credentials into a container.
    if (!personalBinding && !dockerRunnerEnabled) await copyOperatorAuth(homeDir, process.env.HOME);
    for (const argv of envelope.setupCommands) {
      if (stopReason) return errorResult(stopReason);
      const resolved = argv.map((part) => substitute(part, root));
      const result = await scopedLocalExec(resolved, envelope.setupAllowlist, {
        cwd: cloneDir,
        timeoutMs: 60_000,
        env: executionEnv,
        execution,
        dockerRunner,
      });
      if (result.refused || result.exitCode !== 0) {
        return errorResult(
          `Home layout setup ${result.refused ? "refused by allowlist" : `failed (exit ${result.exitCode})`}: ${argv.join(" ")} ${result.stderr.slice(0, 500)}`,
        );
      }
    }

    // 3. config files — tokenized paths resolve under the run's home/work.
    for (const file of envelope.configFiles) {
      const target = substitute(file.path, root);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.contents);
    }
    milestone("config.written", `${envelope.configFiles.length} files`);
    if (stopReason) return errorResult(stopReason);

    // 4. the harness process. A session envelope drives Codex or Claude
    // through the session layer; older envelopes still exec argv.
    milestone("harness.started", envelope.harness);
    let run;
    if (envelope.session) {
      const { eventText, runSessionJob } = await import("./agent-harness.ts");
      if (stopped()) return errorResult(stopReason);
      const texts = [];
      const session = envelope.session;
      if (personalBinding) {
        await assertPersonalConfigurationSafe(cloneDir, envelope.harness);
        // A refresh/account change requires a new approval, never silently reseal.
        if (!claudeKeychain) {
          const source = await readPersonalAuthMaterial(process.env.HOME, envelope.harness);
          if (source.credentialDigest !== personalMaterial.credentialDigest) return errorResult("The selected personal account changed before launch.");
        }
        const receipt = await inspectPersonalAccount();
        assertPersonalEnvelope(envelope, { binding: personalBinding, selection: personalSelection, machineId, receipt });
        const current = await post("control", { sandboxId: envelope.sandboxId, claimToken });
        if (current.interrupt || stopped()) return errorResult("Personal execution was cancelled before launch.");
        assertPersonalEnvelope(envelope, { binding: personalBinding, selection: personalSelection, machineId, receipt });
      }
      const outcome = await runSessionJob({
        signal: execution.signal,
        provider: session.provider,
        model: session.model,
        ...(session.reasoningEffort ? { reasoningEffort: session.reasoningEffort } : {}),
        permissionMode: session.permissionMode,
        cwd: dockerRunner ? dockerRunner.containerPath(cloneDir) : cloneDir,
        ...(dockerRunner ? { spawnCwd: cloneDir, spawnEnv: childEnvironment() } : {}),
        // Session JSONL stays under the run home. The worktree diff must not
        // pick up the log as a changed file.
        logDir: homeDir,
        prompt: envelope.task,
        env: claudeKeychain ? claudeKeychainEnvironment(process.env.HOME) : executionEnv,
        ...(personalBinding ? personalSessionOptions(envelope.harness) : {}),
        ...(personalBinding ? { exactApprovalReview: true,
          validateApprovalReview: detail => isSafePersonalApprovalReview(detail, process.env.HOME, envelope.harness, process.env, { loginFile: !claudeKeychain }) } : {}),
        // Artifact workspaces have no Git history; capture only approved outputs.
        checkpoints: !artifact,
        emitStdout: false,
        detached: process.platform !== "win32",
        // Session close, abort and deadlines share one bounded group cleanup.
        // Await the owned child before collection or another run can start.
        terminateChild: terminateOwnedChild,
        ...(dockerRunner?.provider.harness === "codex" ? { launchArgs: [`openai_base_url=${JSON.stringify(dockerRunner.brokerBaseUrl())}`] } : {}),
        ...(dockerRunner
          ? dockerRunner.sessionLaunch(cloneDir)
          : session.bin
            ? { bin: substitute(session.bin, root) }
            : {}),
        ...(!dockerRunner && session.binArgs
          ? { binArgs: session.binArgs.map((part) => substitute(part, root)) }
          : {}),
        ...(session.resumeThreadId ? { resumeThreadId: session.resumeThreadId } : {}),
        onChild: (child) => {
          const owned = ownChild(child, process.platform !== "win32", execution);
          if (!executionFinished) activeHarnessChild = owned;
        },
        onEvent: (event) => {
          if (execution.signal.aborted || executionFinished) return;
          const text = eventText(event);
          if (text) texts.push(text);
          const body = {
            sandboxId: envelope.sandboxId,
            claimToken,
            event: {
              type: event.type,
              text: text.slice(0, 500),
              ...(typeof event.patch === "string" && event.patch !== ""
                ? { patch: event.patch.slice(0, 100_000) }
                : {}),
            },
          };
          void post("events", body).catch((error) => {
            console.error(`shiba-local: event post failed: ${error.message}`);
          });
        },
        onApproval: async (request) => {
          try {
          if (execution.signal.aborted || stopped()) return "deny";
          const exact = personalBinding ? { actionHash: request.actionHash,
            expiresAt: Math.min(envelope.personalExecution.approvedUntil, envelope.personalExecution.snapshot.expiresAt, envelope.deadlineAt, Date.now() + 10 * 60_000) } : undefined;
          if (exact && (!/^[a-f0-9]{64}$/.test(exact.actionHash ?? "") || exact.expiresAt <= Date.now())) return "deny";
          const registered = await post("approval", {
            sandboxId: envelope.sandboxId,
            claimToken,
            request: {
              requestId: request.requestId,
              kind: request.kind,
              title: request.title,
              detail: request.detail,
              ...(exact ?? {}),
            },
          });
          if (exact && (registered.actionHash !== exact.actionHash || registered.expiresAt !== exact.expiresAt)) { stopExecution("Personal permission binding changed."); return "deny"; }
          const deadline = Date.now() + Math.min(remaining(), 10 * 60 * 1000);
          while (Date.now() < deadline) {
            if (execution.signal.aborted || stopped() || (exact && Date.now() >= exact.expiresAt)) return "deny";
            const polled = await post("approval", {
              sandboxId: envelope.sandboxId,
              claimToken,
              requestId: request.requestId,
              ...(exact ?? {}),
            });
            if (exact && (polled.actionHash !== exact.actionHash || polled.expiresAt !== exact.expiresAt)) { stopExecution("Personal permission binding changed."); return "deny"; }
            if (polled.decision === "allow" || polled.decision === "deny") {
              if (exact && polled.decision === "allow") {
                const current = await post("control", { sandboxId: envelope.sandboxId, claimToken });
                if (current.interrupt || execution.signal.aborted || stopped() || Date.now() >= exact.expiresAt) return "deny";
              }
              return polled.decision;
            }
            await new Promise((resolve) => setTimeout(resolve, 300));
          }
          return "deny";
          } catch (error) {
            if (personalBinding) { stopExecution("Personal permission authority is unavailable."); return "deny"; }
            throw error;
          }
        },
      });
      activeHarnessChild = undefined;
      run = {
        exitCode: outcome.exitCode,
        stderr: outcome.status === "completed" ? "" : outcome.summary,
        stdout: texts.join("\n"),
      };
    } else {
      const argv = envelope.argv.map((part, index) =>
        index > 0 && part === envelope.task ? part : substitute(part, root),
      );
      const launch = dockerRunner
        ? dockerRunner.launchArgv(argv, { cwd: cloneDir, env: executionEnv, literalTask: envelope.task })
        : argv;
      run = await runProcess(launch, {
        cwd: dockerRunner ? undefined : cloneDir,
        env: dockerRunner ? childEnvironment() : executionEnv,
        timeoutMs: remaining(),
        execution,
        onChild: (child) => {
          activeHarnessChild = child;
        },
        onStdout: (chunk) => process.stdout.write(chunk),
        onStderr: (chunk) => process.stderr.write(chunk),
      });
      activeHarnessChild = undefined;
    }
    milestone("harness.idle", `exitCode:${run.exitCode}`);
    if (stopReason) return errorResult(stopReason, run.exitCode || -1);
    if (run.timedOut) return errorResult("Local run deadline exceeded.", run.exitCode);
    const stderrTail = boundTail(run.stderr, MAX_STDERR_TAIL_CHARS);
    if (run.exitCode !== 0) {
      return {
        status: "error",
        exitCode: run.exitCode,
        summary: boundTail(
          `${envelope.harness} exited with code ${run.exitCode}. ${stderrTail.slice(-1000)}`.trim(),
          16_384,
        ),
        stderrTail,
        stdoutTail: boundTail(run.stdout, MAX_STDOUT_TAIL_CHARS),
        changedFiles: [],
        diff: "",
        files: [],
        signals: [...signals],
      };
    }

    // 5. collect — status + staged diff + file contents.
    const collection = await collectResult(envelope, root, execution, baseRevision);
    if (stopped()) return errorResult(stopReason);
    if (collection.error) return errorResult(collection.error);
    milestone("collect.complete", `${collection.changedFiles.length} files`);

    const result = {
      status: "completed",
      exitCode: 0,
      summary: boundTail(
        run.stdout
          .split("\n")
          .filter((line) => line.trim() !== "")
          .slice(-20)
          .join("\n") ||
          `${envelope.harness} completed with ${collection.changedFiles.length} changed files.`,
        16_384,
      ),
      stderrTail,
      changedFiles: collection.changedFiles,
      diff: collection.diff,
      files: collection.files,
      baseRevision,
      signals: [...signals],
    };

    // 6. test command — allowlisted exactly like scopedExec; a refusal is
    //    evidence for the Worker's verify gate, never a daemon-side verdict.
    if (envelope.testCommand !== undefined && envelope.testCommand.length > 0) {
      if (stopped()) return errorResult(stopReason);
      const testArgv = envelope.testCommand.map((part) => substitute(part, root));
      const testRun = await scopedLocalExec(testArgv, envelope.execAllowlist, {
        cwd: cloneDir,
        env: executionEnv,
        timeoutMs: Math.min(remaining(), 5 * 60 * 1000),
        execution,
        dockerRunner,
      });
      if (stopped()) return errorResult(stopReason, testRun.exitCode || -1);
      if (!testRun.refused) {
        result.testEvidence = {
          command: shellJoin(envelope.testCommand),
          exitCode: testRun.exitCode,
          outputTail: boundTail(`${testRun.stdout}\n${testRun.stderr}`.trim(), 16_384),
        };
      }
      result.signals = [...signals];
    }
    if (stopped()) return errorResult(stopReason);
    return result;
  } finally {
    executionFinished = true;
    abortController.abort();
    clearInterval(controlTimer);
    clearTimeout(deadlineTimer);
    await Promise.all([...ownedChildren].map(terminateOwnedChild));
    if (dockerRunner) await dockerRunner.close().catch((error) => console.error(`shiba-local: docker cleanup failed: ${error.message}`));
    if (activeDockerRunner === dockerRunner) activeDockerRunner = null;
    stopActiveExecution = undefined;
    await releaseLease(envelope.sandboxId);
    if (personalBinding && !terminationFailure) await fs.rm(root, { recursive: true, force: true });
  }
}

// ── Fleet: pairing, machine identity, heartbeat ─────────────────────────
/** Names only — the fleet view shows pills, not version strings. */
function probeHarnesses() {
  return PROBED_HARNESSES.filter(
    (name) =>
      spawnSync(name, ["--version"], { timeout: 5_000, stdio: "ignore", env: childEnvironment() })
        .status === 0,
  );
}

async function readConfig() {
  try {
    return JSON.parse(await fs.readFile(configPath, "utf8"));
  } catch {
    return {};
  }
}

async function writeConfig(config) {
  await fs.mkdir(runRoot, { recursive: true, mode: 0o700 });
  const temporary = `${configPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    // mode only applies on create; re-pairing over an old file must tighten it too.
    await fs.chmod(temporary, 0o600);
    await fs.rename(temporary, configPath);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

async function localMachineId() {
  const file = path.join(runRoot, "machine-id");
  const existing = (await fs.readFile(file, "utf8").catch(() => "")).trim();
  if (existing !== "") return existing;
  const id = randomUUID();
  await fs.mkdir(runRoot, { recursive: true, mode: 0o700 });
  await fs.writeFile(file, `${id}\n`, { mode: 0o600 });
  return id;
}

function deploymentOrigin(value) {
  let url;
  try { url = new URL(value); } catch { fail("Worker URL must be an HTTPS origin (HTTP loopback is allowed for local development)."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username || url.password || url.search || url.hash || /[^/]/.test(url.pathname)) {
    fail("Worker URL must be an HTTPS origin (HTTP loopback is allowed for local development).");
  }
  return url.origin;
}

async function pair(url, pairingToken) {
  workerUrl = deploymentOrigin(url);
  let paired;
  try {
    paired = await post("pair", {
      pairingToken,
      hostname,
      platform,
      daemonVersion: DAEMON_VERSION,
      harnesses,
    });
  } catch (error) {
    rethrowLocalApiError(error, "pair");
  }
  if (paired.personalExecution) validatePersonalBinding(paired.personalExecution, workerUrl);
  await writeConfig({ workerUrl, adapterToken: paired.adapterToken, machineId: paired.machineId,
    ...(paired.personalExecution ? { personalExecution: paired.personalExecution } : {}) });
  console.log(`shiba-local: paired as ${paired.machineId}; saved ${configPath}`);
}

async function revoked() {
  if (personalBinding) return gracefulStop(EXIT_REVOKED);
  // A revoked daemon cannot leave a permission-holding CLI behind.
  signalOwnedChild(activeHarnessChild, "SIGKILL");
  fail("adapter token revoked; re-pair", EXIT_REVOKED);
}

async function heartbeat() {
  if (agentHostMode) {
    try {
      const response = await signedAgentPost("heartbeat", {}, 10_000);
      if (activeRunId && response.cancelExecutionIds?.includes(activeRunId)) stopActiveExecution?.("Agent host run was cancelled.");
      report({ state: "heartbeat", ok: true, agentHost: agentHost?.hostId });
    } catch (error) {
      report({ state: "heartbeat", ok: false, agentHost: agentHost?.hostId });
      if (error.status === 401 || error.status === 403) await revoked();
      console.error(`shiba-local: agent host heartbeat failed: ${error.message}`);
    }
    return;
  }
  if (!personalBinding) await refreshReasonNetworkCapability();
  try {
    if (personalBinding && activeRunId) await refreshPersonalReceipt();
    await post("heartbeat", {
      machineId,
      hostname,
      platform,
      daemonVersion: DAEMON_VERSION,
      harnesses,
      reasonNetworkCompanion: reasonNetworkExecutableReady,
      ...(activeRunId ? { activeRunId } : {}),
    });
    report({ state: "heartbeat", ok: true });
  } catch (error) {
    report({ state: "heartbeat", ok: false });
    if (error.status === 401) await revoked();
    if (error.accessHtml) fail(error.message, EXIT_ACCESS);
    if (error.runtimeOff) fail(error.message, EXIT_RUNTIME_OFF);
    // Network blips are expected; the next tick retries.
    console.error(`shiba-local: heartbeat failed: ${error.message}`);
  }
}

async function refreshPersonalReceipt() {
  if (personalRefreshPending) return personalRefreshPending;
  personalRefreshPending = (async () => {
    personalProbeController = new AbortController();
    try {
      const receipt = await probePersonalAccount({ harness: personalSelection.harness, signal: personalProbeController.signal });
      if (receipt.accountFingerprint !== personalSelection.accountFingerprint) throw new Error("The explicitly selected personal account changed.");
      if (activeRunId && personalReceipt && receipt.authVersion !== personalReceipt.authVersion) stopActiveExecution?.("Personal authentication changed during execution.");
      await post("personal-account", { account: receipt });
      personalReceipt = receipt;
    } catch (error) {
      stopActiveExecution?.("Personal account readiness is unavailable.");
      if (error?.terminationUnconfirmed) unconfirmedTermination("personal authentication probe");
      throw error;
    }
    finally { personalProbeController = undefined; }
  })();
  try { return await personalRefreshPending; }
  finally { personalRefreshPending = undefined; }
}

const RESULT_ATTEMPTS = 4;

/** A finished run is expensive to lose: retry transient failures ~1s, 2s, 4s with jitter. */
async function postResult(body) {
  if (personalBinding) body.result = personalResultForTransfer(body.sandboxId, body.claimToken, body.result);
  let transferFailureSent = false;
  for (let attempt = 1; ; attempt++) {
    try {
      await post("result", body);
      return body.result;
    } catch (error) {
      if (error.status === 401) await revoked();
      if (personalBinding && error.status === 413 && !transferFailureSent) {
        transferFailureSent = true;
        body.result = personalTransferFailure();
        continue;
      }
      const transient = error.status === undefined || error.status >= 500 || error.status === 429;
      if (!transient || attempt >= RESULT_ATTEMPTS || stopping) throw error;
      console.error(
        `shiba-local: result post attempt ${attempt} failed, retrying: ${error.message}`,
      );
      await new Promise((r) =>
        setTimeout(r, 1_000 * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5)),
      );
      if (stopping) throw error;
    }
  }
}

// ── Loop ────────────────────────────────────────────────────────────────
async function main() {
  const args = parseArgs(process.argv.slice(2));
  try { dockerRunnerEnabled = dockerRunnerRequested(process.env); }
  catch (error) { fail(error.message, EXIT_USAGE); }
  if (args.inspectPersonal) {
    console.log(JSON.stringify(await probePersonalAccount({ harness: args.inspectPersonal })));
    return;
  }
  if (args.personalSelection && process.env.LOCAL_ADAPTER_TOKEN) fail("Personal pairing cannot use an ambient operator credential.", EXIT_USAGE);
  await acquireLock();
  const initialConfig = await readConfig();
  const personalBoot = Boolean(args.personalSelection || initialConfig.personalExecution);
  if (personalBoot && process.env.SHIBA_REASON_NETWORK_COMPANION === "1") fail("Personal execution cannot use the companion lane.", EXIT_USAGE);
  harnesses = personalBoot ? [args.personalSelection?.harness ?? initialConfig.personalSelection?.harness].filter(Boolean) : dockerRunnerEnabled ? advertisedDockerHarnesses(process.env) : probeHarnesses();
  if (dockerRunnerEnabled && process.platform !== "linux") fail("Docker runner mode is currently Linux-only; unset SHIBA_LOCAL_EXECUTOR or use host execution on this platform.", EXIT_USAGE);
  if (dockerRunnerEnabled && harnesses.length === 0) fail("Docker runner mode requires OPENAI_API_KEY or ANTHROPIC_API_KEY on the operator host; keys never enter containers.", EXIT_USAGE);
  if (dockerRunnerEnabled) {
    const config = dockerRunnerConfig(process.env);
    await reapDockerRunnerResources({ ...config, root: runRoot, hostRun: (argv, opts) => runProcess(argv, { ...opts, cleanup: true }) });
  }
  if (!personalBoot) await refreshReasonNetworkCapability({ strict: process.env.SHIBA_REASON_NETWORK_COMPANION === "1" });
  agentHostMode = process.env.SHIBA_AGENT_HOST === "1" || Boolean(initialConfig.agentHost);
  if (agentHostMode && (personalBoot || reasonNetworkEnabled)) fail("Agent host mode cannot use personal or companion execution lanes.", EXIT_USAGE);
  if (agentHostMode && args.connect) {
    const pairingCode = process.env.SHIBA_AGENT_HOST_CODE ?? "";
    delete process.env.SHIBA_AGENT_HOST_CODE;
    if (!pairingCode) fail("Agent host pairing needs SHIBA_AGENT_HOST_CODE in the environment.", EXIT_USAGE);
    await pairAgentHost(args.connect, pairingCode);
  } else if (!agentHostMode && args.connect) await pair(args.connect, args.pair);
  // Env vars win so the pre-pairing deployment-bearer setup keeps working unchanged.
  const config = await readConfig();
  if (agentHostMode) {
    if (!config.agentHost || !config.workerUrl) fail("Agent host is not paired; run with SHIBA_AGENT_HOST=1, SHIBA_AGENT_HOST_CODE, and --connect.", EXIT_USAGE);
    workerUrl = deploymentOrigin(config.workerUrl);
    if (process.env.SHIBA_WORKER_URL && deploymentOrigin(process.env.SHIBA_WORKER_URL) !== workerUrl) fail("Saved agent host pairing belongs to another Worker URL.", EXIT_USAGE);
    agentHost = config.agentHost;
    const publicKey = await loadDeviceKey();
    if (publicKey !== agentHost.publicKey) fail("Agent host device key changed; re-pair this host.", EXIT_USAGE);
    machineId = agentHost.hostId;
    for (;;) {
      try {
        await requestAgentCredential();
        break;
      } catch (error) {
        if (![403, 404].includes(error.status)) throw error;
        console.log("shiba-local: agent host approval is pending; waiting…");
        if (args.once) process.exit(1);
        await new Promise((resolve) => setTimeout(resolve, 5_000));
      }
    }
    await assertAgentRunRootGranted();
    await heartbeat();
    setInterval(heartbeat, HEARTBEAT_MS).unref();
    console.log(`shiba-local: agent host ${agentHost.hostId} polling ${workerUrl}/api/agent-host (root ${runRoot})`);
    report({ state: "polling", machineId, harnesses, agentHost: true });
  }
  if (config.personalExecution) {
    personalBinding = validatePersonalBinding(config.personalExecution, deploymentOrigin(config.workerUrl));
    if (process.env.LOCAL_ADAPTER_TOKEN || (process.env.SHIBA_WORKER_URL && deploymentOrigin(process.env.SHIBA_WORKER_URL) !== personalBinding.scope.origin) || reasonNetworkEnabled) fail("Personal pairing cannot use operator credentials, another deployment, or companion execution.", EXIT_USAGE);
    personalSelection = args.personalSelection ?? config.personalSelection;
    try { personalSelection = validatePersonalSelection(personalSelection); }
    catch { fail("Inspect and explicitly select this personal machine's native CLI account before polling.", EXIT_USAGE); }
    if (args.personalSelection) await writeConfig({ ...config, personalSelection });
    harnesses = [personalSelection.harness];
  } else if (args.personalSelection) fail("Personal selection requires an owner-bound personal pairing.", EXIT_USAGE);
  const configuredUrl = agentHostMode ? "" : (process.env.SHIBA_WORKER_URL ?? config.workerUrl ?? "");
  if (!agentHostMode) workerUrl = configuredUrl ? deploymentOrigin(configuredUrl) : "";
  const adapterToken = agentHostMode ? "agent-host" : (process.env.LOCAL_ADAPTER_TOKEN ?? config.adapterToken ?? "");
  // A saved machine credential belongs only to the deployment that issued it.
  if (!process.env.LOCAL_ADAPTER_TOKEN && config.adapterToken &&
      (!config.workerUrl || deploymentOrigin(config.workerUrl) !== workerUrl)) {
    fail("Saved pairing belongs to another Worker URL; re-pair or provide LOCAL_ADAPTER_TOKEN explicitly.");
  }
  if (!agentHostMode && reasonNetworkEnabled && !config.machineId)
    fail("Reason Network companion requires the paired per-machine daemon credential saved by Remote Access.");
  if (workerUrl === "")
    fail(
      "SHIBA_WORKER_URL is required (e.g. https://shiba.example.com), or pair with --connect/--pair.",
      EXIT_USAGE,
    );
  if (adapterToken === "")
    fail(
      "LOCAL_ADAPTER_TOKEN is required — the deployment's daemon bearer — or pair with --connect/--pair.",
      EXIT_USAGE,
    );
  AUTH = agentHostMode ? {} : { Authorization: `Bearer ${adapterToken}` };
  if (!agentHostMode) {
    machineId =
      (process.env.LOCAL_ADAPTER_TOKEN ? undefined : config.machineId) ?? (await localMachineId());
    await reapDeadWorkspaces();
    await heartbeat();
    setInterval(heartbeat, HEARTBEAT_MS).unref();
    console.log(`shiba-local: polling ${workerUrl}/api/local as ${operator} (root ${runRoot})`);
    report({ state: "polling", machineId, harnesses });
  } else {
    await reapDeadWorkspaces();
  }
  let idlePolls = 0;
  for (;;) {
    // gracefulStop owns settlement once stopping; never claim a run it will abandon.
    if (stopping) return new Promise(() => {});
    if (reasonNetworkEnabled) await refreshReasonNetworkCapability();
    if (reasonNetworkEnabled && reasonNetworkExecutableReady) {
      try {
        const reasonClaim = await post("reason-network/v1/claim", {});
        if (reasonClaim.operation) {
          await processReasonNetworkClaim(reasonClaim);
          if (args.once) process.exit(0);
          continue;
        }
      } catch (error) {
        if (error.status === 401) await revoked();
        console.error(`shiba-local: Reason Network companion poll failed: ${error.message}`);
        if (args.once) process.exit(1);
      }
    }
    let claim;
    try {
      if (personalBinding) {
        await refreshPersonalReceipt();
      }
      claim = await post("claim", { operator });
    } catch (error) {
      if (error.status === 401) await revoked();
      if (personalBinding && (error.status === 403 || error.status === 409)) fail("Personal execution grant or account is unavailable; reconnect and approve a new task.");
      if (terminationFailure) fail("Personal authentication process termination is unconfirmed.", EXIT_TERMINATION_UNKNOWN);
      if (error.accessHtml) fail(error.message, EXIT_ACCESS);
      if (error.runtimeOff) fail(error.message, EXIT_RUNTIME_OFF);
      console.error(`shiba-local: claim failed: ${error.message}`);
      if (args.once) process.exit(1);
      await new Promise((r) => setTimeout(r, Math.min(args.pollMs * 4, 30_000)));
      continue;
    }
    if (claim.envelope === null || claim.envelope === undefined) {
      if (args.once) {
        console.log("shiba-local: no pending runs.");
        process.exit(0);
      }
      idlePolls += 1;
      if (idlePolls % 200 === 0) console.log("shiba-local: still polling…");
      await new Promise((r) => setTimeout(r, args.pollMs));
      continue;
    }
    idlePolls = 0;
    const { envelope } = claim;
    console.log(
      `shiba-local: claimed ${envelope.sandboxId} (${envelope.harness}) — ${envelope.repoUrl}@${envelope.baseBranch}`,
    );
    report({
      state: "claimed",
      runId: envelope.sandboxId,
      harness: envelope.harness,
      repoUrl: envelope.repoUrl,
    });
    let result;
    activeRunId = envelope.sandboxId;
    heldClaim = { sandboxId: envelope.sandboxId, claimToken: claim.claimToken };
    const failedTermination = new Promise((_, reject) => { onTerminationFailure = reject; });
    try {
      result = await Promise.race([execute(envelope, claim.claimToken), failedTermination]);
    } catch (error) {
      result = errorResult(terminationFailure ? "Local execution failed." :
        `daemon error: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      onTerminationFailure = undefined;
      activeRunId = undefined;
    }
    if (stopping) return new Promise(() => {});
    try {
      result = await postResult({ sandboxId: envelope.sandboxId, claimToken: claim.claimToken, result });
      console.log(
        `shiba-local: settled ${envelope.sandboxId} — ${result.status} (exit ${result.exitCode})`,
      );
      report({
        state: "settled",
        runId: envelope.sandboxId,
        status: result.status,
        exitCode: result.exitCode,
        repoUrl: envelope.repoUrl,
        posted: true,
      });
    } catch (error) {
      if (personalBinding && error.status === 413) result = personalTransferFailure();
      console.error(`shiba-local: result post failed for ${envelope.sandboxId}: ${error.message}`);
      report({
        state: "settled",
        runId: envelope.sandboxId,
        status: result.status,
        exitCode: result.exitCode,
        repoUrl: envelope.repoUrl,
        posted: false,
      });
      // The DO holds the claim stale-window; the record reaps at 45min.
    }
    heldClaim = undefined;
    // Termination is unknown: report the error, then refuse all further claims.
    if (terminationFailure) process.exit(EXIT_TERMINATION_UNKNOWN);
    if (args.once) process.exit(result.status === "completed" ? 0 : 1);
  }
}

/**
 * Stop mid-run like a crash that still reports: kill the harness child,
 * settle the held claim best-effort inside a 3s budget, drop its lease,
 * then exit with the signal's code. Unix/macOS children run in dedicated
 * daemon-owned groups, so their tool subprocesses are stopped together.
 */
let stopping = false;
async function gracefulStop(code) {
  if (stopping) return;
  stopping = true;
  stopActiveExecution?.("daemon stopped");
  personalProbeController?.abort();
  if (personalRefreshPending) await personalRefreshPending.catch(() => {});
  const held = heldClaim;
  if (held === undefined) process.exit(code);
  await Promise.all([...ownedChildren].map(terminateOwnedChild));
  if (activeDockerRunner) await activeDockerRunner.close().catch(() => {});
  try {
    await Promise.race([
      post("result", {
        sandboxId: held.sandboxId,
        claimToken: held.claimToken,
        result: errorResult("daemon stopped"),
      }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("stop budget exceeded")), 3_000),
      ),
    ]);
  } catch {}
  await releaseLease(held.sandboxId).catch(() => {});
  if (personalBinding && !terminationFailure) {
    try { await fs.rm(personalRunPaths(runRoot, held.sandboxId).root, { recursive: true, force: true }); } catch {}
  }
  process.exit(terminationFailure ? EXIT_TERMINATION_UNKNOWN : code);
}
process.on("SIGINT", () => void gracefulStop(130));
process.on("SIGTERM", () => void gracefulStop(143));
await main();
