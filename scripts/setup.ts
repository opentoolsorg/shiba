/**
 * pnpm run bootstrap — one-command self-hosted deploy with Wrangler.
 * Collects config into .env (gitignored), signs in to Cloudflare, then builds
 * and runs `scripts/deploy.ts`. Re-run anytime; answers persist.
 * Node stdlib only.
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { existsSync, readFileSync } from "node:fs";
import { effectiveDeploymentEnv, isSensitiveEnvName, mintOperationalSecret, parseDeploymentEnvText, patchEnvText, selectWorkerHost, writeEnvFileAtomic } from "./env-file-lib.ts";
import { pendingLockFirstWork, readLockFirstState } from "./lock-first-lib.ts";
import { cloudflareApi } from "./deploy.ts";
import { liveSecretNames } from "./provision.ts";

const ENV_FILE = ".env";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ok = (s) => console.log(`  ✓ ${s}`);
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opts });
const capture = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });

const env = existsSync(ENV_FILE) ? parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")) : {};

const dryRun = process.argv.includes("--dry-run");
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
  if (missing.length) console.log(`  missing non-secret configuration: ${missing.join(", ")}`);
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
  if (env[name]?.trim()) continue;
  env[name] = mintOperationalSecret(name, bytes);
  minted.push(name);
}
const ask = async (name, hint, fallback = env[name] ?? "") => {
  const shown = fallback && isSensitiveEnvName(name) ? "<kept>" : fallback;
  const answer = (await rl.question(`${name} — ${hint}${shown ? ` [${shown}]` : ""}: `)).trim();
  env[name] = answer || fallback;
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
const apiToken = process.env.CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN;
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
const who = capture("npx", ["wrangler", "whoami"]);
const accountEmail = (/associated with the email (\S+?)\.?\s/.exec(`${who.stdout}${who.stderr}`) ?? [])[1] ?? "";
ok(hasApiToken ? "using CLOUDFLARE_API_TOKEN" : "signed in to Cloudflare");

// 3. Config. Access gates the dashboard; the workers.dev subdomain names its hostname.
console.log("\n== Cloudflare target ==");
await ask("CLOUDFLARE_ACCOUNT_ID", "32-character account id (not a secret)");
await ask("WORKERS_SUBDOMAIN", "your account's workers.dev subdomain (the <x> in *.<x>.workers.dev)");
if (!env.WORKER_HOSTNAME && env.WORKERS_SUBDOMAIN) {
  env.WORKER_HOSTNAME = `shiba-ai-coworker.${env.WORKERS_SUBDOMAIN}.workers.dev`;
}
await ask("WORKER_HOSTNAME", "public dashboard hostname", env.WORKER_HOSTNAME);
env.SHIBA_SELF_HOST = "1";
if (!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID)) {
  console.log("CLOUDFLARE_ACCOUNT_ID must be 32 lowercase hexadecimal characters. Nothing was saved.");
  process.exit(1);
}
// A new key would sign everybody out and make saved provider keys unreadable, so a key that the Worker has always wins.
// The setup token is different: it guards only the first sign-up, and nobody can read the old one, so the new one wins.
const kept = minted.length
  ? (await liveSecretNames(cloudflareApi(apiToken), env.CLOUDFLARE_ACCOUNT_ID, "shiba-ai-coworker")).filter((name) => minted.includes(name) && name !== "BETTER_AUTH_BOOTSTRAP_TOKEN")
  : [];
for (const name of kept) delete env[name];
if (kept.length) ok(`the Worker keeps its own ${kept.join(", ")}; .env has no copy`);

console.log("\n== Access (dashboard login for web + iPhone) ==");
if (!hasApiToken) {
  console.log("Cloudflare Access needs CLOUDFLARE_API_TOKEN with the deploy permissions and `Access: Apps and Policies Edit`.");
  console.log(env.ACCESS_EMAILS
    ? "Add the token to .env. To use the built-in sign-in instead, clear ACCESS_EMAILS in .env."
    : "Leave this blank to use the built-in sign-in instead. The first sign-up then needs BETTER_AUTH_BOOTSTRAP_TOKEN from .env.");
  console.log("Did this install use Cloudflare Access before? Then the built-in sign-in also needs you to delete the Access applications\nshiba-ai-coworker and shiba-ai-coworker-machine-callers in Cloudflare One. They guard the hostname until you do.");
}
await ask("ACCESS_EMAILS", "emails allowed to sign in, comma-separated", env.ACCESS_EMAILS ?? (hasApiToken ? accountEmail : ""));
if (env.ACCESS_EMAILS && !hasApiToken) {
  save();
  console.log("Answers saved. Add CLOUDFLARE_API_TOKEN to .env, or clear ACCESS_EMAILS there, then re-run `pnpm run bootstrap`.");
  process.exit(1);
}

console.log("\n== Optional monitoring (non-secret choices only) ==");
for (const [name, hint, fallback] of [
  ["SHIBA_ERROR_REPORTING", "none or sentry", "none"],
  ["SHIBA_ANALYTICS", "none or posthog", "none"],
  ["SHIBA_OPEN_TELEMETRY", "1 to export lifecycle metrics and run traces; 0 keeps them off", "0"],
]) {
  await ask(name, hint, env[name] ?? fallback);
}

console.log("\n== Feature flags (1 = on, blank = dark; stored as plain vars) ==");
for (const [name, hint] of [
  ["SHIBA_CLAUDE_SUBSCRIPTION", "Claude Pro/Max subscription runs"],
  ["SHIBA_CODEX_SUBSCRIPTION", "ChatGPT/Codex subscription runs"],
  ["SHIBA_ANTIGRAVITY_SUBSCRIPTION", "Antigravity (Gemini) subscription runs"],
  ["SHIBA_CURSOR_SUBSCRIPTION", "Cursor subscription connect lane"],
  ["SHIBA_LOCAL_RUNTIME", "allow runs on your local machine via the daemon"],
  ["AUTOMATIONS_ENABLED", "scheduled automations"],
  ["MEMORY_ENABLED", "memory subsystem (Vectorize)"],
  ["AGENT_HARNESS", "default harness: opencode | claude-code | codex | grok | *-subscription | acp", "opencode"],
  ["ACP_REGISTRY_ALLOWLIST", "ACP registry agent ids allowed to run, comma-separated or * (blank = lane dark)"],
  ["ACP_REGISTRY_JSON", "pinned ACP registry.json snapshot (optional; needed only when the lane is on)"],
  ["TELEGRAM_APPROVERS", "Telegram approver user ids, comma-separated (optional)"],
  ["TELEGRAM_CHAT_REPOS", "Telegram chat→repo map (optional)"],
  ["EMAIL_TASK_SENDERS", "exact sender addresses allowed to email tasks (optional)"],
  ["EMAIL_TASK_EMPLOYEES", "email mailbox→saved employee ID or slug map (optional)"],
  ["EMAIL_TASK_REPOS", "email mailbox→repo map (optional)"],
  ["DISCORD_APPROVERS", "Discord approver user ids, comma-separated (optional)"],
  ["DISCORD_CHANNEL_REPOS", "Discord channel→repo map (optional)"],
]) {
  await ask(name, hint);
}

console.log("\n== Account emails (invitations, email checks and password resets) ==");
await ask("BETTER_AUTH_VERIFICATION_FROM", "sender address that you verified in Cloudflare Email Sending (blank = these emails stay off)");

console.log("\n== Agent mailbox (inbound email identity for runs) ==");
await ask("AGENT_MAILBOX", "address the agent uses to sign up/receive OTPs", "dev@tryshiba.dev");
save();
ok(".env written (mode 600, gitignored) — the deploy uploads every Worker secret present there");
console.log("Secret values are never typed into this terminal. Edit .env directly for optional tokens/keys/DSNs, then re-run `pnpm run bootstrap`.");
const deploymentEnv = effectiveDeploymentEnv(parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")), process.env);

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
  let lockFirst = usesAccess && sameInstall && (pending.deployPhases.length > 0 || pending.wake);
  if (!sameInstall && usesAccess) {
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
