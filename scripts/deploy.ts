#!/usr/bin/env node
/**
 * The one deploy entry point. Wrangler uploads every stage.
 *
 * - Hosted `live` and `dogfood` deploy their committed Wrangler configs.
 * - `live` with SHIBA_SELF_HOST=1 creates the resources in the operator's own
 *   account, then deploys a config generated from `wrangler.jsonc`.
 * - `pr-<n>` does the same for an isolated preview, behind the preview guard.
 */
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { deploymentConfig, validateSandboxImage } from "../deploy-config.ts";
import { CloudflareApi } from "../apps/installer/src/cloudflare.ts";
import { effectiveDeploymentEnv, parseDeploymentEnvText } from "./env-file-lib.ts";
import { validateContext } from "./preview-guard.ts";
import { inspectAssets, verifyHttpBuildAt } from "./preview-assets.ts";
import {
  adoptMigrationHistory, assertPreviewWorkerSafe, describeStage, destroyPreview, ensureAccess, ensureStage,
  latestDeployment, managedAccessApps, readLiveWorker, readStage,
} from "./provision.ts";
import { assertNotHosted, assertPreviewIsolated, isPreviewStage, stageConfig, stageNames, stageSecrets } from "./stage-config.ts";
import {
  assertLockFirstEligible,
  lockFirstChildArgs,
  markLockFirstStep,
  pendingLockFirstWork,
  readLockFirstState,
  verifyInternalHealth,
  writeLockFirstState,
} from "./lock-first-lib.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const LIVE_HOST = "app.tryshiba.dev";
const BASE_CONFIG = "apps/backend/wrangler.jsonc";
const FLAGS = ["--destroy", "--plan", "--dry-run", "--lock-first", "--skip-build"];

export function options(args, env) {
  if (args.filter((a) => a.startsWith("--stage=")).length > 1 || (args.includes("--destroy") && args.some((a) => ["--plan", "--dry-run"].includes(a)))) throw new Error("Conflicting deploy arguments");
  const named = args.find((a) => a.startsWith("--stage="))?.slice(8) ?? env.SHIBA_DEPLOY_STAGE;
  if (named === undefined && env.ALCHEMY_STAGE) throw new Error("ALCHEMY_STAGE has no effect now; use --stage or SHIBA_DEPLOY_STAGE");
  const stage = named ?? "live";
  if (!/^(prod|live|dogfood|pr-[1-9]\d*)$/.test(stage)) throw new Error("Use --stage=prod|dogfood|pr-<number>");
  if (args.some((a) => !a.startsWith("--stage=") && !FLAGS.includes(a))) throw new Error("Unknown deploy argument");
  const operation = args.includes("--destroy") ? "destroy" : args.includes("--plan") || args.includes("--dry-run") ? "plan" : "deploy";
  if (operation === "destroy" && !isPreviewStage(stage)) throw new Error("Only a preview can be destroyed; use --stage=pr-<number>");
  return { stage: stage === "prod" ? "live" : stage, operation };
}

function command(cmd, args, env = process.env) {
  const result = spawnSync(cmd, args, { cwd: root, env, encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(`${cmd} failed: ${result.stderr ?? result.error}`);
  return result.stdout.trim();
}

const workerSecretNames = () => JSON.parse(readFileSync(resolve(root, "apps/backend/worker-secrets.json"), "utf8")).secrets;

/** Runs Wrangler with live output. It gets no application secret from the environment. */
function wrangler(args) {
  const secrets = new Set(workerSecretNames());
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !secrets.has(name)));
  const result = spawnSync("pnpm", ["exec", "wrangler", ...args], { cwd: root, env, stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error(`wrangler ${args.slice(0, 2).join(" ")} failed`);
}

export async function readConfig(path) {
  const { default: ts } = await import("typescript");
  const parsed = ts.parseConfigFileTextToJson(path, readFileSync(resolve(root, path), "utf8"));
  if (parsed.error) throw new Error(`Cannot parse ${path}: ${ts.flattenDiagnosticMessageText(parsed.error.messageText, "\n")}`);
  return parsed.config;
}

/** Wrangler resolves entrypoints, assets and migrations relative to the config, so it sits beside the committed one. */
export async function withConfigFile(config, use) {
  const path = `apps/backend/.wrangler-deploy-${randomUUID()}.jsonc`;
  writeFileSync(resolve(root, path), JSON.stringify(config), { flag: "wx", mode: 0o600 });
  try { return await use(path); } finally { rmSync(resolve(root, path), { force: true }); }
}

/** Removes the temporary plaintext secrets even when a signal handler exits. */
export async function withPrivateSecretsFile<T>(secrets: Record<string, string>, use: (path: string) => T | Promise<T>): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), "shiba-deploy-"));
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  process.once("exit", cleanup);
  try {
    const path = join(directory, "secrets.json");
    writeFileSync(path, JSON.stringify(secrets), { mode: 0o600 });
    return await use(path);
  } finally {
    process.removeListener("exit", cleanup);
    cleanup();
  }
}

function build() {
  // Build without deployment or application credentials, just as in CI.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|HOME|CI|TMPDIR|NODE_OPTIONS|PNPM_HOME)$/.test(k)));
  console.log(command("pnpm", ["build"], env));
}

/**
 * Cloudflare measures the start on a machine that can be slow at that moment. It can refuse an upload that it accepts
 * a little later, and the old version stays live. Its code 10021 also covers real faults, so only the text decides.
 */
export async function retrySlowStart<T>(upload: () => T, wait = () => pause(15_000)): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return upload(); } catch (error) {
      if (attempt === 3 || !/startup exceeded CPU/i.test(String(error))) throw error;
      console.warn(`Cloudflare measured a slow start and refused the upload. Trying again (${attempt + 1} of 3).`);
      await wait();
    }
  }
}

async function deployCommitted(stage, operation) {
  const path = stage === "dogfood" ? "apps/backend/wrangler.dogfood.jsonc" : BASE_CONFIG;
  const { SANDBOX_IMAGE: sandboxImage, SLACK_CANVAS_OWNERS: canvasOwners } = process.env;
  const upload = async (config) => console.log(await retrySlowStart(() =>
    command("pnpm", ["exec", "wrangler", "deploy", "--minify", "--config", config, ...(operation === "plan" ? ["--dry-run"] : [])])));
  if (!sandboxImage && !canvasOwners) return upload(path);
  const config = await readConfig(path);
  if (sandboxImage) {
    const sandbox = config.containers?.find((container) => container.class_name === "Sandbox");
    if (!sandbox?.images?.sandbox) throw new Error(`No Sandbox image entry in ${path}`);
    sandbox.images.sandbox = { image: sandboxImage };
  }
  if (canvasOwners) config.vars.SLACK_CANVAS_OWNERS = canvasOwners;
  return withConfigFile(config, upload);
}

export function cloudflareApi(token = process.env.CLOUDFLARE_API_TOKEN) {
  const signInToken = () => {
    try { return JSON.parse(command("pnpm", ["exec", "wrangler", "auth", "token", "--json"])).token; } catch { return undefined; }
  };
  let current = token || signInToken(), readAt = Date.now();
  if (!current) throw new Error("Not signed in to Cloudflare. Run `npx wrangler login`, or set CLOUDFLARE_API_TOKEN. A global API key does not work here.");
  return new CloudflareApi({ baseUrl: "https://api.cloudflare.com/client/v4", getAccessToken: async () => {
    // A sign-in token can expire during the build and the upload. Wrangler renews an expired one.
    if (!token && Date.now() - readAt > 60_000) { current = signInToken() || current; readAt = Date.now(); }
    return current;
  } });
}

/** Deploys a stage that owns its resources: a self-host install or a preview. */
async function deployOwnedStage(stage, operation, { skipBuild }) {
  const preview = isPreviewStage(stage);
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const head = process.env.EXPECTED_HEAD;
  const base = await readConfig(BASE_CONFIG);
  const names = stageNames(base, stage);
  const checkPullRequest = () => validateContext({
    stage, operation, account, expectedAccount: process.env.PREVIEW_ACCOUNT_ID, head,
    checkout: command("git", ["rev-parse", "HEAD"]), repository: process.env.GITHUB_REPOSITORY,
    pr: JSON.parse(command("gh", ["pr", "view", stage.slice(3), "--repo", process.env.GITHUB_REPOSITORY,
      "--json", "number,state,headRefOid,headRepository,labels"])),
  });
  if (preview) {
    if (!process.env.CLOUDFLARE_API_TOKEN) throw new Error("Missing preview API token");
    if (operation !== "destroy" && (!process.env.BETTER_AUTH_SECRET || !process.env.BETTER_AUTH_OWNER_EMAIL)) throw new Error("Preview requires dedicated auth secret and owner email");
    if (process.env.ACCESS_EMAILS) throw new Error("Previews use built-in sign-in; unset ACCESS_EMAILS");
    checkPullRequest();
  }
  if (operation === "destroy") {
    const deleted = await destroyPreview(cloudflareApi(), account, stage, names);
    console.log(deleted.length ? `Deleted:\n  ${deleted.join("\n  ")}` : "No preview resources to destroy");
    return;
  }

  if (!account || !/^[a-f0-9]{32}$/.test(account)) throw new Error("Set an explicit CLOUDFLARE_ACCOUNT_ID (32 lowercase hex characters)");
  if (process.env.ACCESS_EMAILS?.trim() && !process.env.CLOUDFLARE_API_TOKEN) {
    throw new Error("ACCESS_EMAILS needs CLOUDFLARE_API_TOKEN: Wrangler sign-in cannot manage Cloudflare Access. " +
      "Add a token with the deploy permissions and `Access: Apps and Policies Edit` (see docs/DEPLOY.md). To use built-in sign-in instead, clear ACCESS_EMAILS " +
      `and delete the Access applications ${names.worker} and ${names.worker}-machine-callers in Cloudflare One.`);
  }
  const api = cloudflareApi();
  const found = await readStage(api, account, names);
  const live = !preview && found.worker
    ? await readLiveWorker(api, account, names.worker, { kvBinding: base.kv_namespaces[0].binding, sandboxNamespace: found.sandboxNamespace })
    : undefined;
  if (live?.kv) found.kv = live.kv;
  const deployment = deploymentConfig(process.env, { isLiveStage: !preview, workerName: names.worker, liveHost: LIVE_HOST, keptSecrets: live?.secrets });
  if (!preview) assertNotHosted({ host: deployment.workerHost, liveHost: LIVE_HOST, ids: [found.kv, found.d1] });
  const configure = (ids, accessAud) => {
    const config = stageConfig(base, { stage, account, ids, deployment, env: process.env, accessAud, existingClasses: found.classes, previewCommit: head, containerName: live?.container });
    if (preview) {
      const forbiddenIds = [BASE_CONFIG, "apps/backend/wrangler.dogfood.jsonc"].flatMap((file) =>
        [...readFileSync(resolve(root, file), "utf8").matchAll(/"(?:id|database_id)"\s*:\s*"([a-f0-9-]{32,36})"/g)].map((match) => match[1]));
      assertPreviewIsolated(config, { stage, account, head, forbiddenIds });
    }
    return config;
  };
  // Check the config before the first change; the ids of new resources come later.
  configure({ kv: found.kv ?? "new", d1: found.d1 ?? "new" });
  if (preview && found.worker) await assertPreviewWorkerSafe(api, account, names.worker);
  const secrets = stageSecrets(process.env, stage, workerSecretNames());
  const origin = `https://${deployment.workerHost}`;
  if (operation === "plan") {
    console.log(JSON.stringify({ url: origin, access: deployment.accessEnabled, ...describeStage(names, found), secrets: Object.keys(secrets) }, null, 2));
    return;
  }

  if (live && !deployment.accessEnabled && process.env.CLOUDFLARE_API_TOKEN) {
    const left = await managedAccessApps(api, account, names.worker);
    if (left.length) console.warn(`Cloudflare Access still guards ${origin}, although ACCESS_EMAILS is empty. To open the built-in sign-in, delete in Cloudflare One: ${left.join(", ")}`);
  }
  if (!skipBuild) build();
  const assets = resolve(root, "app-public");
  if (preview) {
    await inspectAssets(assets);
    // The build takes minutes: the pull request can close or change in that time.
    checkPullRequest();
  }
  const ids = await ensureStage(api, account, names, found);
  const accessAud = deployment.accessEnabled && deployment.deployPhase !== "locked"
    ? await ensureAccess(api, account, { worker: names.worker, host: deployment.workerHost, emails: deployment.accessEmails })
    : undefined;
  const migrations = readdirSync(resolve(root, "apps/backend/migrations")).filter((file) => file.endsWith(".sql")).sort();
  const adopted = await adoptMigrationHistory(api, account, ids.d1, migrations);
  if (adopted.length) console.log(`Copied ${adopted.length} migration records from the earlier Alchemy install`);

  const before = await latestDeployment(api, account, names.worker);
  await withPrivateSecretsFile(secrets, (secretsFile) => withConfigFile(configure(ids, accessAud), (config) => {
    wrangler(["d1", "migrations", "apply", names.d1, "--remote", "--force", "--config", config]);
    wrangler(["deploy", "--minify", "--config", config, "--secrets-file", secretsFile]);
  }));
  for (let attempt = 1; await latestDeployment(api, account, names.worker) === before; attempt += 1) {
    if (attempt === 5) throw new Error("Wrangler uploaded no new version. Run the command again, and answer yes to its question.");
    await pause(2_000);
  }
  if (preview) {
    const settings = await api.request("GET", `/accounts/${account}/workers/scripts/${names.worker}/settings`);
    assert.equal(settings.bindings?.find((b) => b.name === "SHIBA_PREVIEW_COMMIT")?.text, head, "Deployed preview commit mismatch");
    await verifyHttpBuildAt(assets, origin);
  }
  console.log(JSON.stringify({
    url: origin, mcp: `${origin}/mcp`, slackEvents: `${origin}/api/slack/events`, githubWebhook: `${origin}/api/github/webhook`,
    agentTokensNamespace: ids.kv,
  }, null, 2));
}

async function deployLockFirst(stage, operation, args) {
  assertLockFirstEligible({ stage, operation, env: process.env });
  const context = { stage, host: process.env.WORKER_HOSTNAME.trim() };
  let state = readLockFirstState(root);
  const pending = pendingLockFirstWork(state, context);
  if (pending.deployPhases.length && !args.includes("--skip-build")) build();
  for (const phase of pending.deployPhases) {
    console.log(`lock-first: deploying ${phase} phase`);
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...lockFirstChildArgs(args)], {
      cwd: root,
      env: { ...process.env, SHIBA_DEPLOY_PHASE: phase },
      stdio: "inherit",
    });
    if (child.status !== 0) throw new Error(`lock-first ${phase} deploy failed`);
    state = markLockFirstStep(state, phase, context);
    writeLockFirstState(root, state);
  }
  if (pending.wake) {
    const proof = await verifyInternalHealth({ host: context.host });
    console.log(`lock-first: verified ${proof.url} after ${proof.attempts} attempt(s)`);
    state = markLockFirstStep(state, "wake", context);
    writeLockFirstState(root, state);
  }
  if (pending.deployPhases.length === 0 && !pending.wake) console.log("lock-first: install already verified; nothing to resume");
}

export async function main(args = process.argv.slice(2)) {
  // Exit handlers remove the temporary secrets file on these signals even when finally is skipped.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => process.exit(130));
  const { stage, operation } = options(args, process.env);
  const skipBuild = args.includes("--skip-build");
  if (isPreviewStage(stage)) return deployOwnedStage(stage, operation, { skipBuild });

  const envFile = resolve(root, ".env");
  const fileEnv = existsSync(envFile) ? parseDeploymentEnvText(readFileSync(envFile, "utf8")) : {};
  const env = effectiveDeploymentEnv(fileEnv, process.env);
  if (env.SHIBA_SELF_HOST === "1") {
    if (stage !== "live") throw new Error("A self-host install has only the prod stage");
    Object.assign(process.env, env);
    if (args.includes("--lock-first")) return deployLockFirst(stage, operation, args);
    return deployOwnedStage(stage, operation, { skipBuild });
  }
  if (args.includes("--lock-first")) assertLockFirstEligible({ stage, operation, env });
  // The committed config belongs to the hosted product. Another hostname means a self-host install.
  if (stage === "live" && env.WORKER_HOSTNAME && env.WORKER_HOSTNAME !== LIVE_HOST) {
    throw new Error(`WORKER_HOSTNAME is not ${LIVE_HOST}. Set SHIBA_SELF_HOST=1 in .env to deploy to your own account.`);
  }
  if (!args.some((arg) => arg.startsWith("--stage=")) && !process.env.SHIBA_DEPLOY_STAGE) {
    throw new Error("Name the hosted stage with --stage=prod or --stage=dogfood. To deploy to your own account, set SHIBA_SELF_HOST=1 in .env.");
  }
  validateSandboxImage(process.env.SANDBOX_IMAGE, process.env.CLOUDFLARE_ACCOUNT_ID);
  if (!skipBuild) build();
  return deployCommitted(stage, operation);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
