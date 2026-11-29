/**
 * pnpm run bootstrap — one-command self-hosted deploy with Alchemy.
 * Collects config into .env (gitignored), connects Alchemy to Cloudflare
 * once (browser OAuth), then builds and runs `alchemy deploy`. Re-run anytime; answers persist.
 * Node stdlib only.
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { existsSync, readFileSync } from "node:fs";
import { effectiveDeploymentEnv, parseDeploymentEnvText, patchEnvText, writeEnvFileAtomic } from "./env-file-lib.mjs";

const ENV_FILE = ".env";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ok = (s) => console.log(`  ✓ ${s}`);
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opts });
const capture = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });

const env = existsSync(ENV_FILE) ? parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")) : {};
const save = () => {
  const original = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  writeEnvFileAtomic(ENV_FILE, patchEnvText(original, env));
};
const ask = async (name, hint, fallback = env[name] ?? "") => {
  const shown = fallback && /TOKEN|SECRET|KEY|DSN|HEADERS/.test(name) ? "<kept>" : fallback;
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
console.log("\n== Access (dashboard login for web + iPhone) ==");
await ask("ACCESS_EMAILS", "emails allowed to sign in, comma-separated", env.ACCESS_EMAILS ?? accountEmail);
await ask("WORKERS_SUBDOMAIN", "your account's workers.dev subdomain (the <x> in *.<x>.workers.dev)");

console.log("\n== Optional monitoring (non-secret choices only) ==");
for (const [name, hint, fallback] of [
  ["SHIBA_ERROR_REPORTING", "none or sentry", "none"],
  ["SHIBA_ANALYTICS", "none or posthog", "none"],
  ["SHIBA_OPEN_TELEMETRY", "1 to export lifecycle metrics; 0 keeps them off", "0"],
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

console.log("\n== Agent mailbox (inbound email identity for runs) ==");
await ask("AGENT_MAILBOX", "address the agent uses to sign up/receive OTPs", "dev@tryshiba.dev");
save();
ok(".env written (mode 600, gitignored) — alchemy.run.ts binds every secret present there");
console.log("Secret values are never typed into this terminal. Edit .env directly for optional tokens/keys/DSNs, then re-run `pnpm run bootstrap`.");
rl.close();
const deploymentEnv = effectiveDeploymentEnv(parseDeploymentEnvText(readFileSync(ENV_FILE, "utf8")), process.env);

// 4. Build + deploy. Alchemy replaces all secrets on each deploy, so .env is the source of truth.
if (run("node", ["scripts/deploy.mjs", "--stage=prod"], { env: deploymentEnv }).status !== 0) {
  console.log("Deploy failed — fix the error above and re-run `pnpm run bootstrap`.");
  process.exit(1);
}

const host = env.WORKER_HOSTNAME ?? (env.WORKERS_SUBDOMAIN ? `shiba-ai-coworker.${env.WORKERS_SUBDOMAIN}.workers.dev` : "<worker-host>");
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
Check: https://${host}/api/setup/status (after signing in)
`);
