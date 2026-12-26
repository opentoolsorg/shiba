/**
 * pnpm run bootstrap — one-command self-hosted deploy with Wrangler.
 * Signs in to Cloudflare, finds the account, workers.dev subdomain and hostname,
 * writes .env (gitignored), then builds and runs `scripts/deploy.ts`. It asks only
 * for what it cannot find; `--advanced` asks every question not already set by the environment. Re-run anytime; answers persist.
 * Node stdlib only.
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { existsSync, readFileSync } from "node:fs";
import { effectiveDeploymentEnv, isSensitiveEnvName, mintOperationalSecret, parseDeploymentEnvText, patchEnvText, selectWorkerHost, writeEnvFileAtomic } from "./env-file-lib.ts";
import { pendingLockFirstWork, readLockFirstState } from "./lock-first-lib.ts";
import { cloudflareApi } from "./deploy.ts";
import { bootstrapAccessChoice, bootstrapOverride, collectBootstrapTarget, FEATURE_PROMPTS, inspectBootstrapWorker, lockFirstWithoutAsking, MONITORING_DEFAULTS } from "./setup-defaults.ts";

const ENV_FILE = ".env";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ok = (s) => console.log(`  ✓ ${s}`);
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opts });
const capture = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", ...opts });

const env = existsSync(ENV_FILE) ? parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")) : {};

const dryRun = process.argv.includes("--dry-run");
const advanced = process.argv.includes("--advanced");
if (dryRun) {
  const dockerAvailable = capture("docker", ["info"]).status === 0;
  const required = ["CLOUDFLARE_ACCOUNT_ID", "WORKERS_SUBDOMAIN", "WORKER_HOSTNAME"];
  const present = (name) => Boolean(process.env[name]?.trim() || env[name]?.trim());
  const missing = required.filter((name) => !present(name));
  console.log("\n== shiba-ai-coworker bootstrap dry run ==\n");
  console.log("No files, secrets, Cloudflare resources, or container images will be created or changed.");
  for (const resource of [
    "Worker shiba-ai-coworker",
    "Durable Object namespaces",
    "Sandbox container application/image binding",
    "D1 database and migrations",
    "KV namespaces",
    "R2 buckets",
    "Vectorize index",
    "Queues and Workflows",
    "Cloudflare Access application when ACCESS_EMAILS is configured",
  ]) console.log(`  would create or update: ${resource}`);
  console.log(`  docker daemon: ${dockerAvailable ? "available" : "not available"}`);
  console.log(`  sandbox image source: ${process.env.SANDBOX_IMAGE || env.SANDBOX_IMAGE ? "pre-pushed SANDBOX_IMAGE" : "local Dockerfile build"}`);
  if (missing.length) console.log(`  found from the Cloudflare sign-in when bootstrap runs: ${missing.join(", ")}`);
  else console.log("  required non-secret configuration: present");
  process.exit(0);
}

// Preserve comments, ordering, empty assignments, unknown lines and values the
// operator did not change. Writes are atomic so bootstrap cannot truncate secrets.
const save = () => {
  const original = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  writeEnvFileAtomic(ENV_FILE, patchEnvText(original, env));
};

// Self-host installs must not depend on hand-minted operational secrets. Empty
// means missing here; existing non-empty values are never regenerated or shown.
const minted: string[] = [];
for (const [name, bytes] of [
  ["INTERNAL_SIGNING_KEY", 32],
  ["ARTIFACT_SIGNING_KEY", 32],
  ["PAIRING_SECRET", 32],
  ["TRIGGER_TOKEN", 32],
  ["BETTER_AUTH_SECRET", 48],
  ["BETTER_AUTH_BOOTSTRAP_TOKEN", 32],
  ["MODEL_CREDENTIAL_KEY", 32],
] as const) {
  if (env[name]?.trim() || process.env[name]?.trim()) continue;
  env[name] = mintOperationalSecret(name, bytes);
  minted.push(name);
}
const askValue = async (name, hint, fallback) => {
  const shown = fallback && isSensitiveEnvName(name) ? "<kept>" : fallback;
  const answer = (await rl.question(`${name} — ${hint}${shown ? ` [${shown}]` : ""}: `)).trim();
  return answer || fallback;
};
const ask = async (name, hint, fallback = env[name] ?? "") => {
  if (bootstrapOverride(process.env, name) !== undefined) { ok(`${name} is set by the environment`); return; }
  env[name] = await askValue(name, hint, fallback);
};

console.log("\n== shiba-ai-coworker bootstrap ==\n");

// 1. Preflight: container images build locally.
const dockerAvailable = capture("docker", ["info"]).status === 0;
if (!dockerAvailable && !process.env.SANDBOX_IMAGE && !env.SANDBOX_IMAGE) {
  console.log("Docker daemon not running. Start Docker, or set SANDBOX_IMAGE to the pre-pushed registry.cloudflare.com image built by the repository workflow, then re-run.");
  process.exit(1);
}
ok(dockerAvailable ? "docker running" : "using pre-pushed SANDBOX_IMAGE without Docker");

// 2. Cloudflare credentials: an API token, or the browser sign-in of Wrangler.
const apiToken = (process.env.CLOUDFLARE_API_TOKEN ?? env.CLOUDFLARE_API_TOKEN)?.trim();
const hasApiToken = Boolean(apiToken);
const hasWranglerToken = () => {
  try { return Boolean(JSON.parse(capture("npx", ["wrangler", "auth", "token", "--json"]).stdout).token); } catch { return false; }
};
if (!hasApiToken && !hasWranglerToken()) {
  console.log("Signing in to Cloudflare (a browser window opens — approve it)…");
  if (run("npx", ["wrangler", "login"]).status !== 0) {
    console.log("Login failed — or set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in .env, then re-run. A global API key (CLOUDFLARE_API_KEY) does not work here.");
    process.exit(1);
  }
}
const who = capture("npx", ["wrangler", "whoami"], hasApiToken ? { env: { ...process.env, CLOUDFLARE_API_TOKEN: apiToken } } : {});
const accountEmail = (/associated with the email (\S+?)\.?\s/.exec(`${who.stdout}${who.stderr}`) ?? [])[1] ?? "";
ok(hasApiToken ? "using CLOUDFLARE_API_TOKEN" : "signed in to Cloudflare");

// 3. Config. Discover the target, with explicit environment overrides kept authoritative.
console.log("\n== Cloudflare target ==");
const api = cloudflareApi(apiToken);
let target;
let workerExists;
let kept;
try {
  if (process.env.SHIBA_SELF_HOST !== undefined && process.env.SHIBA_SELF_HOST !== "1")
    throw new Error("Bootstrap is only for self-hosting; unset SHIBA_SELF_HOST or set it to 1.");
  target = await collectBootstrapTarget({
    saved: env, processEnv: process.env, advanced, api, ask: askValue, notice: ok,
    choose: async (choices) => {
      for (const [i, choice] of choices.entries()) console.log(`  ${i + 1}. ${choice.name} (${choice.id})`);
      return rl.question("Which account gets Shiba? Enter its number: ");
    },
  });
  // Do not proceed to .env or deployment when inspection is inconclusive.
  try {
    ({ workerExists, kept } = await inspectBootstrapWorker(api, target.CLOUDFLARE_ACCOUNT_ID, minted));
  } catch {
    throw new Error("Could not verify the selected Worker and its existing secrets. Nothing was saved or deployed. Check Cloudflare permissions and retry.");
  }
} catch (error) {
  console.log(error.message);
  process.exit(1);
}
Object.assign(env, target, { SHIBA_SELF_HOST: "1" });
// Existing remote keys beat newly minted ones; the one-time bootstrap token remains an exception.
for (const name of kept) delete env[name];
if (kept.length) ok(`the Worker keeps its own ${kept.join(", ")}; .env has no copy`);

console.log("\n== Sign-in ==");
const access = bootstrapAccessChoice(env, process.env, hasApiToken, accountEmail);
let effectiveAccessEmails = access.emails;
if (access.ask) {
  await ask("ACCESS_EMAILS", "emails allowed to sign in with Cloudflare Access, comma-separated", access.emails);
  effectiveAccessEmails = env.ACCESS_EMAILS?.trim() ?? "";
} else if (access.requiresToken) {
  save();
  console.log("Cloudflare Access needs CLOUDFLARE_API_TOKEN with the deploy permissions and `Access: Apps and Policies Edit`.");
  console.log("Answers saved. Add CLOUDFLARE_API_TOKEN, or clear ACCESS_EMAILS in .env and any exported override, then re-run `pnpm run bootstrap`.");
  process.exit(1);
}
if (!effectiveAccessEmails) {
  ok("built-in sign-in: the first account needs BETTER_AUTH_BOOTSTRAP_TOKEN from .env or the deployment environment");
  console.log("  For Cloudflare Access instead, add CLOUDFLARE_API_TOKEN to .env and re-run.");
  console.log("  Did this install use Cloudflare Access before? Delete the Access applications shiba-ai-coworker and\n  shiba-ai-coworker-machine-callers in Cloudflare One. They guard the hostname until you do.");
}

for (const [name, hint, fallback] of MONITORING_DEFAULTS) {
  if (advanced) await ask(name, hint, env[name] ?? fallback);
  else if (bootstrapOverride(process.env, name) === undefined) env[name] ??= fallback;
}
if (advanced) {
  console.log("\n== Optional features (1 = on, 0 = off, blank = default; stored as plain vars) ==");
  for (const [name, hint] of FEATURE_PROMPTS) await ask(name, hint);
} else {
  ok("optional features keep their defaults. Edit .env, or run `pnpm run bootstrap --advanced`, to change them");
}
save();
ok(".env written (mode 600, gitignored) — the deploy uploads every Worker secret present there");
console.log("Secret values are never typed into this terminal. Edit .env directly for optional tokens/keys/DSNs, then re-run `pnpm run bootstrap`.");
const deploymentEnv = effectiveDeploymentEnv(parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")), process.env);
// Pin the exact checked target and auth lane; the deploy cannot fall back to a different exported target.
Object.assign(deploymentEnv, target, { SHIBA_SELF_HOST: "1", ACCESS_EMAILS: effectiveAccessEmails, CLOUDFLARE_API_TOKEN: apiToken ?? "" });
for (const name of minted) if (!process.env[name]?.trim() && process.env[name] !== undefined) {
  if (kept.includes(name)) delete deploymentEnv[name];
  else deploymentEnv[name] = env[name];
}

// 4. Build + deploy. Settings come only from .env. A secret removed from .env stays on the Worker until `wrangler secret delete`.
// A matching incomplete install always resumes lock-first. Without state, ask before
// locking the hostname: bootstrap is also the upgrade path for pre-lock-first installs.
const host = selectWorkerHost(deploymentEnv);
const deployArgs = ["scripts/deploy.ts", "--stage=prod"];
if (host !== "<worker-host>") {
  const state = readLockFirstState(process.cwd());
  const sameInstall = state?.stage === "live" && state.host === host;
  const pending = pendingLockFirstWork(state, { stage: "live", host });
  // Lock-first waits for Cloudflare Access, so it applies only to an install that uses it.
  const usesAccess = Boolean(deploymentEnv.ACCESS_EMAILS?.trim());
  if (usesAccess && sameInstall && !workerExists && !pending.deployPhases.includes("locked")) {
    console.log("The saved lock-first state says the Worker was already created, but Cloudflare reports it missing. No deploy started; use a fresh checkout for a new install or recover the existing deployment.");
    process.exit(1);
  }
  let lockFirst = usesAccess && sameInstall && (pending.deployPhases.length > 0 || pending.wake);
  if (!sameInstall && lockFirstWithoutAsking({ usesAccess, workerExists })) {
    lockFirst = true;
    ok(`new install behind Cloudflare Access: lock-first deploy keeps ${host} closed until Access protects it`);
  } else if (!sameInstall && usesAccess) {
    const answer = (await rl.question(`Type ${host} to use lock-first deployment, or press Enter for a normal deploy: `)).trim();
    lockFirst = answer === host;
  }
  if (lockFirst) deployArgs.push("--lock-first");
}
rl.close();
if (run("node", deployArgs, { env: deploymentEnv }).status !== 0) {
  console.log("Deploy failed — fix the error above and re-run `pnpm run bootstrap`; completed lock-first steps resume automatically.");
  process.exit(1);
}

console.log(`
== Deployed ==
Bootstrap is safe to re-run: the deploy finds existing resources by name and lock-first state resumes only incomplete steps.
Dashboard (web + iPhone: open in Safari → Share → Add to Home Screen):
  https://${host}/app/
Custom domain (optional): CF dashboard → Workers → shiba-ai-coworker →
  Settings → Domains → Add (e.g. app.tryshiba.dev) — same hostname goes in
  .env as WORKER_HOSTNAME for next deploy.
Claude Code (MCP):
  node scripts/mint-token.ts --agent claude-code --scopes sandbox:exec --host ${host} \\
    --namespace-id <agentTokensNamespace from the deploy output above> --write
  → prints the \`claude mcp add\` line to paste
Agent mailbox (${env.AGENT_MAILBOX ?? "dev@tryshiba.dev"}):
  1. CF dashboard → your domain → Email → Email Routing → Custom addresses
     → create the address → route to Worker "shiba-ai-coworker".
  2. Register it: curl -X POST https://${host}/api/mailboxes \\
       -H 'content-type: application/json' \\
       -d '{"address":"${env.AGENT_MAILBOX ?? "dev@tryshiba.dev"}","label":"agent"}'
     (send from an allowed Access session — the API is gated).
  Unregistered recipients are rejected by design — the mailbox must exist first.
Slack: https://api.slack.com/apps?new_app=1 → From a manifest → slack-app-manifest.yaml
  with YOUR-WORKER.workers.dev replaced by ${host}; then add the signing secret and
  bot token to .env and re-run \`pnpm run bootstrap\`.
Telegram: @BotFather → /newbot → token into TELEGRAM_BOT_TOKEN, then
  setWebhook url=https://${host}/api/telegram/webhook secret_token=<TELEGRAM_WEBHOOK_SECRET>.
Discord: developer portal → app → Public Key into DISCORD_PUBLIC_KEY →
  Interactions Endpoint https://${host}/api/discord/interactions.
AI Gateway: add a provider key (BYOK) to gateway "default" in the dashboard.
Check: https://${host}/internal/health then /api/setup/status (after signing in)
`);
