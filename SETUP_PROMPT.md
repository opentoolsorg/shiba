# Setup prompts for agentic coding tools

Paste one of these prompts into Claude Code, Codex, or a similar agent running
on your own machine to have it install Shiba for you. Each prompt is
self-contained; copy the whole fenced block.

The agent works locally on your checkout. It will ask you for values it cannot
know (Cloudflare account, Access emails, Slack credentials). Do not paste
secrets into the chat or terminal prompts — edit `.env`/`.dev.vars` directly instead.

## Prompt 1 — Run Shiba locally

```text
Install and run Shiba locally in this repository checkout.

Rules while you work:
- Read AGENTS.md and README.md "Local quickstart" first; follow them exactly.
- Never commit .env, .dev.vars, or any file containing a secret. Never print
  secret values into the chat or logs.
- Stop and ask before any destructive command or before changing files outside
  this repository.

Steps:
1. Check prerequisites: Node.js 22.13.0+, pnpm 12+, and a running Docker
   engine (`docker info`). Report what's missing; do not install system tools
   without asking.
2. Run `pnpm install`.
3. Create `apps/backend/.dev.vars` from `apps/backend/.dev.vars.example` if it
   is missing. Ask me for a GITHUB_TOKEN scoped to one repository and for
   MODEL_CREDENTIAL_KEY (a random >=32-char string you may generate locally).
4. Preview the setup with `pnpm shiba dev --dry-run`, fix what it flags, then
   start the stack with `pnpm dev`.
5. Verify: Wrangler serves http://127.0.0.1:8788 and Vite serves
   http://localhost:5173. Report the URLs and any remaining setup steps for me
   (provider sign-in happens in the dashboard).
```

## Prompt 2 — Self-host on Cloudflare

```text
Deploy a self-hosted Shiba instance on my Cloudflare account.

Rules while you work:
- Read AGENTS.md, docs/DEPLOY.md, and README.md "Deploy" first. Follow
  docs/DEPLOY.md exactly; it is the runbook.
- Secrets live only in .env (gitignored); bootstrap never asks for them
  interactively. Never commit secrets, never echo them, and do
  not run `wrangler secret put` values through the chat.
- Stop and ask before deploying, before touching an existing production
  Worker, and before any destructive command.

Steps:
1. Check prerequisites from docs/DEPLOY.md: Node.js 22.23.4+, pnpm 12+, Docker,
   a Cloudflare account with Workers Paid, and `npx wrangler login` or a
   CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID I provide through .env.
2. Run `pnpm install`, then `pnpm run bootstrap`. It signs in to Cloudflare in
   the browser, finds the account, workers.dev subdomain and hostname, writes
   .env, and deploys. `pnpm run bootstrap --advanced` asks every question that is not already set by the environment.
   Edit .env directly for optional secrets, then re-run bootstrap.
3. Confirm the bootstrap applied remote D1 migrations. If this is a wrangler-only
   rollback install instead, ask me first, then run
   `node scripts/apply-remote-d1-migrations.ts` — it mutates the account.
4. Verify: GET /api/setup/status on the deployed host returns JSON, and the
   Access sign-in (or built-in auth) loads at the dashboard URL.
5. Report the dashboard URL and list what remains manual: provider keys,
   the Slack app from slack-app-manifest.yaml, Discord/Teams apps, and MCP
   tokens.
```

## Prompt 3 — Add Slack

```text
Connect my deployed Shiba instance to a Slack workspace.

Rules while you work:
- Read docs/DEPLOY.md and slack-app-manifest.yaml first. The manifest is YAML;
  use `node scripts/check-slack-setup.ts` to validate what you configure.
- Slack secrets (SLACK_SIGNING_SECRET, SLACK_BOT_TOKEN) go into .env only —
  never into the chat, logs, or commits. A redeploy uploads the secrets in .env
  and keeps the others. To remove one, use `npx wrangler secret delete`.
- Stop and ask before redeploying the Worker.

Steps:
1. Walk me through creating a Slack app from slack-app-manifest.yaml
   (from-scratch manifest install) and installing it to my workspace.
2. Put SLACK_SIGNING_SECRET, SLACK_BOT_TOKEN, SLACK_APPROVERS, and optionally
   SLACK_CHANNEL_REPOS and SLACK_APPROVALS_CHANNEL into .env.
3. Run `node scripts/check-slack-setup.ts` and fix anything it reports.
4. With my approval, redeploy (`node scripts/deploy.ts --plan` first, show me
   the plan, then deploy) and point Slack's event/interactivity URLs at the
   deployed host's /api/slack/* paths.
5. Verify end to end: mention the bot in Slack, confirm an approval card
   appears, and confirm nothing runs before I approve it.
```

## Why prompts alongside the installer

Tagged releases also publish `@shiba/selfhost`, a scoped npm installer for the
no-checkout path. These prompts remain useful when you want an agent to explain
or adapt the install on a plain clone. They keep every secret on the operator's
own machine. The agent follows the same runbook a human would (`docs/DEPLOY.md`),
so the safety rules that apply to manual deploys apply here too: secrets stay in
`.env`, nothing runs in a sandbox before human approval, and prod deploys always
wait for an explicit go-ahead. The unscoped npm package `shiba` is unrelated;
do not ask an agent to use `npx shiba`.
