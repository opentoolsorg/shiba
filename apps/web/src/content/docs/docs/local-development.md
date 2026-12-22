---
title: Local development
description: Run Shiba on your computer. Check a clean install, start the dashboard and API, run the tests, and back up your local data.
---

This page is for developers who change Shiba, or who want to try it before a deploy. You can start Shiba on your computer without a Cloudflare account. Real tasks need a model and, for private code, access to a repository.

You need Node.js 22.23.4+ and pnpm 12+. Corepack reads the exact pnpm version from `package.json`.

```sh
git clone https://github.com/opentoolsorg/shiba.git
cd shiba
corepack pnpm install --frozen-lockfile
```

## Choose a command

| You want to | Command | Address |
| --- | --- | --- |
| Check that a clean copy starts | `pnpm selfhost:smoke` | None. It stops by itself |
| Use the built app and run tasks in Docker | `pnpm shiba dev` | `http://127.0.0.1:8788/app/` |
| Change the dashboard or the API | `pnpm dev` | `http://localhost:5173/app/` |
| Change the website or these docs | `pnpm docs:dev` | `http://localhost:4321/` |

None of these commands deploys anything.

## Check a clean copy

```sh
corepack pnpm selfhost:smoke
```

This test builds the app, creates a temporary database, and starts a local Worker. It checks the setup API and the dashboard, and then deletes the temporary data. It needs no credentials, no Docker and no model.

A pass means that the app starts. It does not mean that an employee can complete a task.

## Worker and sandbox quickstart

```sh
pnpm shiba dev
```

`bash scripts/dev.sh` does the same. The first start opens a setup wizard. It asks for GitHub access, a model, a sandbox provider and a test repository. You can skip each question.

The command then does these steps:

1. Installs the packages, if `node_modules` does not exist.
2. Builds the dashboard and the docs.
3. Creates `apps/backend/.dev.vars` and adds local keys. It does not change values that you set.
4. Applies the database migrations in `.shiba/local-state`.
5. Builds the sandbox image, if Docker is running.
6. Starts the Worker on port `8788`.

Without Docker, Shiba starts with containers off. The dashboard and the API work, but sandbox tasks do not.

The app is ready when this command returns JSON:

```sh
curl -sS http://127.0.0.1:8788/api/setup/status
```

Then open `http://127.0.0.1:8788/app/`. Local requests need no sign-in if `REQUIRE_ACCESS`, `ACCESS_AUD` and `BETTER_AUTH_SECRET` are not set.

Useful options:

| Option | What it does |
| --- | --- |
| `--dry-run` | Shows the steps and runs nothing |
| `--skip-setup` | Skips the wizard |
| `--skip-build` | Uses the last build |
| `--skip-image` | Does not build the sandbox image |
| `--port=<n>` | Uses another port |
| `--persist-to=<dir>` | Uses another data folder |

To change your wizard answers, run `pnpm shiba setup`. To find setup problems while the Worker runs, use `pnpm shiba doctor`.

### Prepare for real tasks

Add these to `apps/backend/.dev.vars`, and then restart:

- `GITHUB_TOKEN`: a fine-grained token with **Contents** and **Pull requests** permission. Limit it to your test repository.
- Model access: add provider keys to the AI Gateway in your Cloudflare account. Add `AI_GATEWAY_TOKEN` if your gateway requires it.

Run `npx wrangler login` one time, so that the local Worker can use your Cloudflare account. Model calls can cost money.

After you approve the first sandbox task, `docker ps` shows its container.

## Work on the dashboard and API

```sh
pnpm dev
```

This command prepares `.dev.vars` and the local database. It then starts the Worker on port `8788` and the dashboard on port `5173`. It also starts the helper that completes provider sign-ins on ports `51121` and `56121`. You do not need to build first.

Containers are off in this mode. Use `pnpm shiba dev` to run sandbox tasks.

If the dashboard opens but shows no data, read the terminal. Check that the Worker listens on port `8788`.

Keep `.dev.vars` on your computer and never commit it. Put provider keys in AI Gateway, not in the sandbox. See [Configuration](/docs/configuration/) for each setting.

## Start each part by hand

Use these commands when you need full control:

```sh
pnpm install
pnpm build
cp apps/backend/.dev.vars.example apps/backend/.dev.vars
CI=1 npx wrangler d1 migrations apply shiba-audit --local --config apps/backend/wrangler.jsonc
npx wrangler containers build -t shiba-ai-coworker-sandbox:local apps/backend --config apps/backend/wrangler.jsonc
npx wrangler dev --config apps/backend/wrangler.jsonc --port 8788 --local-upstream localhost
```

To start without Docker, skip the `containers build` command. Use this command to start the Worker:

```sh
npx wrangler dev --local --config apps/backend/wrangler.jsonc --port 8788 \
  --enable-containers=false --local-upstream localhost
```

These commands keep data in the default Wrangler folder, not in `.shiba/local-state`. To use the same data, add `--persist-to="$PWD/.shiba/local-state"` to the migration and `dev` commands.

## What works on your computer

| Part | On your computer | What else it needs |
| --- | --- | --- |
| Dashboard, API and database | Yes | Nothing |
| Coding tasks in a container | Yes | Docker, a model and repository access |
| Model calls | No local model | A provider or AI Gateway |
| Memory search | No | Vectorize and Workers AI in your Cloudflare account |
| Cloudflare Access, email delivery and public webhooks | No | A deployed installation |
| GitHub, Slack, Telegram, Discord and Gmail | Off | Their own credentials. Some also need a public address |

Shiba does not include a model, so it cannot work offline.

## Work on the docs

```sh
pnpm docs:dev       # live preview at http://localhost:4321/
pnpm docs:check     # check the pages
pnpm docs:build     # build into apps/web/dist
pnpm docs:preview   # open the built site
```

`pnpm build` builds everything. It puts the website, docs and dashboard in `public/`. It puts the dashboard for the Worker in `app-public/`. It also checks the links in the docs.

## Check your changes

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm docs:check
pnpm build
npx wrangler deploy --dry-run --config apps/backend/wrangler.jsonc
```

The dry run needs Docker. It does not deploy.

Most tests use fakes for models and other services. A pass does not prove that a real model, app or deployment works. Test that path yourself, and see the [Readiness checklist](/docs/readiness/).

If you add a setting or a secret, run these checks too:

```sh
node scripts/check-dev-vars-example.ts
node scripts/validate-credentials.ts --offline
```

## Local data backup and restore

Your local data is in `.shiba/local-state`. The recovery tool copies the complete folder: databases and stored files. It works on macOS and Linux and needs `lsof`.

> **A backup can contain private data.** A backup is not encrypted. It can contain messages, files and saved credentials. Keep it outside the repository and encrypt it.

### Back up

1. Stop Shiba and every other program that uses the folder. Keep them stopped until the copy is complete.
2. Create a private folder for backups:

   ```sh
   mkdir -p -m 700 "$HOME/shiba-backups"
   ```

3. Make the backup. The target folder must not exist:

   ```sh
   node scripts/local-state-recovery.ts backup --offline \
     .shiba/local-state "$HOME/shiba-backups/local-snapshot-001"
   ```

4. Check the backup:

   ```sh
   node scripts/local-state-recovery.ts verify \
     "$HOME/shiba-backups/local-snapshot-001"
   ```

The tool stops if it finds an open file. It cannot stop a program that starts later, so do not use it on a running installation.

The backup does **not** include `.dev.vars`, `.env`, `.shiba/setup.json` or your provider sign-ins. Keep the encryption and signing keys in another safe place. Without them, some restored data cannot be read.

### Restore

1. Install the same Wrangler version that made the backup. The `manifest.json` file in the backup names it.
2. Restore into a new folder. The tool never replaces an existing folder:

   ```sh
   node scripts/local-state-recovery.ts restore --offline \
     "$HOME/shiba-backups/local-snapshot-001" .shiba/local-state-recovered
   ```

3. Read the warning below.
4. Start Shiba with the new folder:

   ```sh
   SHIBA_PERSIST_TO=.shiba/local-state-recovered pnpm dev
   ```

   For the other command, use `pnpm shiba dev --persist-to=.shiba/local-state-recovered`.

> **Old data can repeat old work.** A backup can contain waiting approvals, active tasks, schedules and messages that are not sent. If you start Shiba on it, that work can run or send again. The tool does not prevent this. Decide what is safe before you start.

To go back, stop Shiba and start it with the original folder. Do not copy one folder over the other.

The tool checks the size and SHA-256 hash of each file, and it checks each database. This finds damage. It does not find a person who changed both the files and the manifest.

To test the tool, run:

```sh
pnpm -C apps/backend exec vitest run test/local-state-recovery.test.ts
```

This tool is for local data only. There is no single command to back up a deployed installation. See [Self-host Shiba](/docs/self-hosting/#before-your-team-uses-it).

## Related

- [Self-host Shiba on Cloudflare](/docs/self-hosting/)
- [Configuration](/docs/configuration/)
- [Contributing](/docs/contributing/)
- [Architecture](/docs/architecture/)
