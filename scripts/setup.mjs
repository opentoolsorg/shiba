/**
 * pnpm run bootstrap — one-command self-hosted deploy with Alchemy.
 * Collects config into .env (gitignored), connects Alchemy to Cloudflare
 * once (browser OAuth), then builds and runs `alchemy deploy`. Re-run anytime; answers persist.
 * Node stdlib only.
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { existsSync, readFileSync } from "node:fs";
import { effectiveDeploymentEnv, isSensitiveEnvName, mintOperationalSecret, parseDeploymentEnvText, patchEnvText, writeEnvFileAtomic } from "./env-file-lib.mjs";
import { pendingLockFirstWork, readLockFirstState } from "./lock-first-lib.mjs";

const ENV_FILE = ".env";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ok = (s) => console.log(`  ✓ ${s}`);
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opts });
const capture = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });

const env = existsSync(ENV_FILE) ? parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")) : {};

// Preserve comments, ordering, empty assignments, unknown lines and values the
// operator did not change. Writes are atomic so bootstrap cannot truncate secrets.
const save = () => {
  const original = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  writeEnvFileAtomic(ENV_FILE, patchEnvText(original, env));
};

// Self-host installs must not depend on hand-minted operational secrets. Empty
// means missing here; existing non-empty values are never regenerated or shown.
for (const [name, bytes] of [
  ["INTERNAL_SIGNING_KEY", 32],
  ["ARTIFACT_SIGNING_KEY", 32],
  ["PAIRING_SECRET", 32],
  ["TRIGGER_TOKEN", 32],
  ["BETTER_AUTH_SECRET", 48],
  ["BETTER_AUTH_BOOTSTRAP_TOKEN", 32],
]) {
  if (!env[name]?.trim()) env[name] = mintOperationalSecret(name, bytes);
}
if (!env.MODEL_CREDENTIAL_KEY?.trim()) env.MODEL_CREDENTIAL_KEY = mintOperationalSecret("MODEL_CREDENTIAL_KEY");
const ask = async (name, hint, fallback = env[name] ?? "") => {
  const shown = fallback && isSensitiveEnvName(name) ? "<kept>" : fallback;
  const answer = (await rl.question(`${name} — ${hint}${shown ? ` [${shown}]` : ""}: `)).trim();
  env[name] = answer || fallback;
};

console.log("\n== shiba-ai-coworker bootstrap (Alchemy) ==\n");

// 1. Preflight: container images build locally.
if (capture("docker", ["info"]).status !== 0) {
  console.log("Docker daemon not running — start Docker Desktop/OrbStack and re-run.");
  process.exit(1);
}
ok("docker running");

// 2. Cloudflare credentials for Alchemy: browser OAuth (includes Access scopes), stored in ~/.alchemy.
const who = capture("npx", ["wrangler", "whoami"]);
const accountEmail = (/associated with the email (\S+?)\.?\s/.exec(`${who.stdout}${who.stderr}`) ?? [])[1] ?? "";
const profile = capture("npx", ["alchemy", "profile", "show", "--no-input"]);
if (!process.env.CLOUDFLARE_API_TOKEN && !env.CLOUDFLARE_API_TOKEN && !/cloudflare/i.test(`${profile.stdout}`)) {
  console.log("Connecting Alchemy to Cloudflare (a browser window opens — approve it)…");
  if (run("npx", ["alchemy", "profile", "edit", "--add", "Cloudflare", "--method", "oauth"]).status !== 0) {
    console.log("Login failed — or set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in .env, then re-run.");
    process.exit(1);
  }
}
ok("alchemy connected to Cloudflare");

// 3. Config. Access gates the dashboard; the workers.dev subdomain names its hostname.
console.log("\n== Cloudflare target ==");
await ask("CLOUDFLARE_ACCOUNT_ID", "32-character account id (not a secret)");
await ask("WORKERS_SUBDOMAIN", "your account's workers.dev subdomain (the <x> in *.<x>.workers.dev)");
if (!env.WORKER_HOSTNAME && env.WORKERS_SUBDOMAIN) {
  env.WORKER_HOSTNAME = `shiba-ai-coworker.${env.WORKERS_SUBDOMAIN}.workers.dev`;
}
await ask("WORKER_HOSTNAME", "public dashboard hostname", env.WORKER_HOSTNAME);
env.SHIBA_SELF_HOST = "1";

console.log("\n== Access (dashboard login for web + iPhone) ==");
await ask("ACCESS_EMAILS", "emails allowed to sign in, comma-separated", env.ACCESS_EMAILS ?? accountEmail);

console.log("\n== Secrets (blank = skip; stored only in .env) ==");
for (const [name, hint] of [
  ["GITHUB_TOKEN", "fine-grained GitHub PAT (clone + open PRs)"],
  ["AI_GATEWAY_TOKEN", "AI Gateway token, if the 'default' gateway is authenticated"],
  ["SLACK_SIGNING_SECRET", "Slack app signing secret"],
  ["SLACK_BOT_TOKEN", "Slack bot token xoxb-…"],
  ["SLACK_APPROVERS", "Slack user ids allowed to approve, comma-separated"],
  ["SLACK_CHANNEL_REPOS", "JSON channel→repo map, e.g. {\"C0123\":\"https://github.com/o/r\"}"],
  ["SLACK_APPROVALS_CHANNEL", "channel id that hosts approval cards"],
  ["GITHUB_WEBHOOK_SECRET", "GitHub webhook secret (automations)"],
  ["TYPESAFE_API_KEY", "TypeSafe key (optional)"],
  ["LOCAL_ADAPTER_TOKEN", "bearer for the `shiba local` daemon (optional)"],
  ["BETTER_AUTH_SECRET", "dashboard login secret, >=32 chars (generated when missing)"],
  ["TELEGRAM_BOT_TOKEN", "Telegram bot token from @BotFather (optional)"],
  ["TELEGRAM_WEBHOOK_SECRET", "Telegram webhook secret_token (optional)"],
  ["DISCORD_PUBLIC_KEY", "Discord app's Ed25519 public key (optional)"],
]) {
  await ask(name, hint);
}

console.log("\n== Optional monitoring (blank keeps it off) ==");
for (const [name, hint, fallback] of [
  ["SHIBA_ERROR_REPORTING", "none or sentry", "none"],
  ["SENTRY_DSN", "outbound Sentry DSN (optional)", ""],
  ["SHIBA_ANALYTICS", "none or posthog", "none"],
  ["POSTHOG_HOST", "HTTPS PostHog collector origin (optional)", ""],
  ["POSTHOG_API_KEY", "PostHog project key (optional)", ""],
  ["SHIBA_OPEN_TELEMETRY", "1 to export lifecycle metrics; 0 keeps them off", "0"],
  ["OTEL_EXPORTER_OTLP_METRICS_ENDPOINT", "full HTTPS OTLP metrics endpoint (optional)", ""],
  ["OTEL_EXPORTER_OTLP_HEADERS", "URL-encoded key=value headers, comma-separated (optional)", ""],
]) {
  await ask(name, hint, env[name] ?? fallback);
}

console.log("\n== Subscription credentials (your paid CLIs — blank = lane stays dark) ==");
for (const [name, hint] of [
  ["CLAUDE_SUBSCRIPTION_TOKEN", "`claude setup-token` output"],
  ["CODEX_SUBSCRIPTION_AUTH_JSON", "`codex login` auth.json contents, verbatim"],
  ["CURSOR_SUBSCRIPTION_TOKEN", "Cursor Agent API key"],
]) {
  await ask(name, hint);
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

console.log("\n== Agent mailbox (inbound email identity for runs) ==");
await ask("AGENT_MAILBOX", "address the agent uses to sign up/receive OTPs", "dev@tryshiba.dev");
save();
ok(".env written (mode 600, gitignored) — alchemy.run.ts binds every secret present there");
const deploymentEnv = effectiveDeploymentEnv(parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")), process.env);

// 4. Build + deploy. Alchemy replaces all secrets on each deploy, so .env is the source of truth.
// A matching incomplete install always resumes lock-first. Without state, ask before
// locking the hostname: bootstrap is also the upgrade path for pre-lock-first installs.
const host = deploymentEnv.WORKER_HOSTNAME ?? (deploymentEnv.WORKERS_SUBDOMAIN ? `shiba-ai-coworker.${deploymentEnv.WORKERS_SUBDOMAIN}.workers.dev` : "<worker-host>");
const deployArgs = ["scripts/deploy.mjs", "--stage=prod"];
if (host !== "<worker-host>") {
  const state = readLockFirstState(process.cwd());
  const sameInstall = state?.stage === "live" && state.host === host;
  const pending = pendingLockFirstWork(state, { stage: "live", host });
  let lockFirst = sameInstall && (pending.deployPhases.length > 0 || pending.wake);
  if (!sameInstall) {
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
Dashboard (web + iPhone: open in Safari → Share → Add to Home Screen):
  https://${host}/app/
Custom domain (optional): CF dashboard → Workers → shiba-ai-coworker →
  Settings → Domains → Add (e.g. app.tryshiba.dev) — same hostname goes in
  .env as WORKER_HOSTNAME for next deploy.
Claude Code (MCP):
  node scripts/mint-token.mjs --agent claude-code --scopes sandbox:exec --host ${host} \\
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
