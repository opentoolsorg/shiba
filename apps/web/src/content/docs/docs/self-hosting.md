---
title: Self-host Shiba on Cloudflare
description: Run Shiba in your own Cloudflare account. Prepare the account, choose one deploy path, set your secrets, and check the installation before use.
---

This guide is for the person who runs Shiba for a team. Shiba runs in **your** Cloudflare account, under the **AGPL-3.0-only** license. Your tasks, files and run data stay in that account. You pay Cloudflare and your model provider directly.

Run the commands on a computer where you can sign in to Cloudflare. To try Shiba on your computer first, see [Local development](/docs/local-development/).

> **New account? Use [Path B: Wrangler](#path-b-wrangler).** Path A, the bootstrap script, stops on a first installation today. Path A works for an installation that Alchemy already manages.

## What runs where

| Part | Where it runs | What it needs |
| --- | --- | --- |
| Dashboard, API and stored data | Your Cloudflare Worker, Durable Objects, D1, KV and R2 | A Workers Paid plan |
| Task execution | Cloudflare Containers | The sandbox image |
| Model calls | Your AI Gateway, or a connected plan | Provider keys or a sign-in |
| Memory search | Vectorize and Workers AI | Both products turned on |
| Apps such as GitHub and Slack | Each provider | Its own credentials and setup |

Shiba does not include model weights or a local model server. It cannot run offline. An app without credentials is not connected.

## Before you start

You need:

- **Node.js 22.23.4+** and **pnpm 12+**.
- A Cloudflare account on the **Workers Paid** plan.
- These products turned on: Workers, Durable Objects, Containers, Workers AI, KV, R2, D1, Vectorize, Queues and Workflows.
- A Docker-compatible engine to build the sandbox image. You can also [deploy without Docker](#deploy-without-docker).
- An AI Gateway with your own provider keys (BYOK), or a plan that people can connect.

Browser Rendering is optional and makes screenshots. Email Sending is optional and sends email.

The sandbox uses the `standard-3` container size: 2 vCPU, 8 GiB memory and 16 GB disk. The image is about 12.6 GB, so smaller sizes do not have enough disk. See [Containers limits](https://developers.cloudflare.com/containers/platform/limits/).

Get the code and check it:

```sh
git clone https://github.com/opentoolsorg/shiba.git
cd shiba
pnpm install
pnpm typecheck && pnpm test && pnpm build
```

> **Do not install from npm.** The repository contains an installer package named `@shiba/selfhost`. It is not published on npm yet. Do not run `npx @shiba/selfhost`. The npm package named `shiba` is a different product, so do not run `npx shiba` either. Use a copy of the repository.

## Choose one deploy path

Use one deploy tool for each installation. The two tools store secrets in different places.

| | Path A: Alchemy | Path B: Wrangler |
| --- | --- | --- |
| Creates Cloudflare resources | Yes | No, you create them |
| Creates Cloudflare Access | Yes, when you set `ACCESS_EMAILS` | No, you create it |
| Runs database migrations | Yes, during bootstrap | You run one command |
| Where secrets live | The root `.env` file | Cloudflare, with `wrangler secret put` |
| First installation | Blocked now, see the note below | Use this path, with your own resource IDs |
| Background queues | Only the jobs queue runs, see [What is not ready](#what-is-not-ready) | All four queues run |

> **Mixing the tools can delete secrets.** Each Alchemy deploy **replaces** all Worker secrets with the values in `.env`. A secret that you set only with `wrangler secret put` is **removed**. Before you change tools, copy every secret value into `.env`. Cloudflare does not show a secret again after you save it.

## Path A: Alchemy

Use this path when Alchemy already deployed Shiba to your account. Deploy from the computer that holds the Alchemy state.

> **Known problem with a first installation.** The deploy script stops when this computer has no Alchemy state for the live Worker. The message starts with `Refusing to deploy live: no Alchemy state here`. A new account has no state, so a first bootstrap stops there. Your answers stay in `.env`. Use [Path B](#path-b-wrangler) for a new account until this is fixed.

Bootstrap changes your Cloudflare account and can cost money.

1. See the plan. This command changes nothing:

   ```sh
   pnpm run bootstrap --dry-run
   ```

2. Start the setup:

   ```sh
   pnpm run bootstrap
   ```

3. Approve the Cloudflare sign-in in your browser. You can also set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in `.env` first.
4. Enter your account ID, your `workers.dev` subdomain and the public hostname.
5. Enter the emails that can sign in (`ACCESS_EMAILS`). Each of these people becomes a deployment operator, so keep the list short.
6. Answer the questions about optional features. Enter `1` to turn a feature on or `0` to turn it off. An empty answer keeps the default. Automations, memory and ChatGPT plan sign-in are on by default.
7. Enter an agent mailbox address on a domain that you own. The suggested address, `dev@tryshiba.dev`, belongs to the public Shiba installation.
8. For a new public hostname, type the exact hostname when the script asks. This starts a locked deploy. Press Enter for a normal deploy.
9. Open `https://<your-host>/app/` and sign in. Then do the [checks after deploy](#check-the-installation).

The script never asks for a secret value. It creates the signing keys that Shiba needs and saves them in `.env`. To add a token, edit `.env` and run the script again. Keep a safe copy of `.env`, and never commit it.

A locked deploy keeps the hostname closed until Cloudflare Access protects it. It uploads a closed Worker, creates Access, and then uploads the real Worker. It needs `ACCESS_EMAILS`. The progress is in `.shiba/selfhost-install.json`. If a step fails, run the script again. It continues from the first step that is not complete.

To deploy again later:

```sh
pnpm deploy:preview          # show the planned changes
pnpm run deploy:alchemy      # deploy
```

**To use your own domain**, enter it as `WORKER_HOSTNAME`. Its zone must be in the same Cloudflare account. The deploy attaches the domain and turns off the `workers.dev` address.

Do not set `ACCESS_AUD` in `.env`. Alchemy creates that value and refuses your own. See [Deployment](/docs/deployment/) for the values that must agree.

## Path B: Wrangler

The file `apps/backend/wrangler.jsonc` describes the public Shiba installation. Replace its IDs and hostnames with yours before you deploy.

### 1. Create the resources

```sh
npx wrangler login

npx wrangler r2 bucket create shiba-attachments
npx wrangler r2 bucket create shiba-artifacts
npx wrangler r2 bucket create shiba-files
npx wrangler r2 bucket lifecycle add shiba-artifacts expire-run-archives run-archives/ --expire-days 8

npx wrangler kv namespace create AGENT_TOKENS
npx wrangler d1 create shiba-audit

npx wrangler vectorize create shiba-memory --dimensions=768 --metric=cosine
npx wrangler vectorize create-metadata-index shiba-memory --property-name=agent --type=string
npx wrangler vectorize create-metadata-index shiba-memory --property-name=workspace --type=string
npx wrangler vectorize create-metadata-index shiba-memory --property-name=kind --type=string

npx wrangler queues create shiba-ingest
npx wrangler queues create shiba-ingest-dlq
npx wrangler queues create shiba-webhooks
npx wrangler queues create shiba-webhooks-dlq
npx wrangler queues create shiba-email
npx wrangler queues create shiba-email-dlq
npx wrangler queues create shiba-jobs
npx wrangler queues create shiba-jobs-dlq
```

### 2. Edit `apps/backend/wrangler.jsonc`

| Setting | Change it to |
| --- | --- |
| `kv_namespaces[].id` | The ID of your KV namespace |
| `d1_databases[].database_id` | The ID of your D1 database |
| `routes` | Your own domain. For a `workers.dev` address, remove `routes` and set `workers_dev` to `true` |
| `WORKER_HOSTNAME` | Your public hostname, without `https://` |
| `BETTER_AUTH_URL` | `https://` and the same hostname |
| `BETTER_AUTH_VERIFICATION_FROM` | A sender address that you verified, or an empty value |

See [Configuration](/docs/configuration/) for the other settings.

### 3. Protect the hostname

Do this before you deploy. Wrangler does not create Cloudflare Access for you.

1. In Cloudflare One, open **Access** and then **Applications**.
2. Add an application for your hostname. Allow only the emails of your team.
3. Copy the application audience (AUD) value. You need it in the next step.
4. Add bypass rules for the callbacks that sign their own requests. The list is `ACCESS_BYPASS_PATHS` in `alchemy.run.ts`. MCP clients that sign in with OAuth need [more paths](/docs/mcp/#if-you-use-cloudflare-access).

### 4. Add the secrets

Run this command one time for each name in the [secret checklist](#secret-checklist):

```sh
npx wrangler secret put ACCESS_AUD --config apps/backend/wrangler.jsonc
```

### 5. Migrate and deploy

```sh
pnpm build
npx wrangler deploy --dry-run --config apps/backend/wrangler.jsonc
node scripts/apply-remote-d1-migrations.ts
npx wrangler deploy --config apps/backend/wrangler.jsonc
```

The migration script finds the `shiba-audit` database in your account. The dry run and the deploy build the sandbox image, so start Docker first.

## Deploy without Docker

The deploy computer does not need Docker when the sandbox image is already in your Cloudflare registry.

1. On a computer with Docker, build the image and push it:

   ```sh
   npx wrangler containers build --push --tag shiba-sandbox:<tag> apps/backend
   ```

2. The image address is `registry.cloudflare.com/<account-id>/shiba-sandbox:<tag>`. The registry must belong to the account that you deploy to.
3. Deploy with that image:
   - **Path A:** set `SANDBOX_IMAGE` in `.env` to the address, then deploy.
   - **Path B:** set `CLOUDFLARE_ACCOUNT_ID` in your shell, then run this command in place of `wrangler deploy`:

     ```sh
     SANDBOX_IMAGE=<your-image-address> node scripts/deploy.ts --stage=prod --wrangler
     ```

## Connect a model

In the Cloudflare dashboard, open **AI Gateway** and then your gateway. The default gateway ID is `default`, which matches `GATEWAY_ID`. Add your provider under **Provider keys**.

Do not put provider keys in the repository, in a task or in the container. The sandbox gets placeholder keys only.

The default settings send the orchestrator role to a ChatGPT plan. If you do not use one, change that role under **Settings → Models**, or in `ROLE_MODEL_MAP`. See [Model authentication](/docs/model-auth/).

## Secret checklist

Set only what you use. `apps/backend/worker-secrets.json` lists every supported name.

| Name | Purpose | Needed |
| --- | --- | --- |
| `ACCESS_AUD` | Verifies Cloudflare Access sign-ins | Path B with Access. Never set it for Path A |
| `BETTER_AUTH_SECRET` | Turns on the built-in sign-in. Use 32 characters or more | When you do not use Access |
| `BETTER_AUTH_BOOTSTRAP_TOKEN` | Unlocks the first account on a public hostname. `BETTER_AUTH_OWNER_EMAIL` does not replace it | With `BETTER_AUTH_SECRET` |
| `INTERNAL_SIGNING_KEY` | Signs internal requests | Always |
| `ARTIFACT_SIGNING_KEY` | Signs file download links | For file downloads |
| `MODEL_CREDENTIAL_KEY` | Encrypts saved provider sign-ins. Use exactly 64 hex characters | When people connect their own plans |
| `GITHUB_TOKEN` | Clones private repositories and opens pull requests | For GitHub work |
| `GITHUB_WEBHOOK_SECRET` | Verifies GitHub webhooks | For GitHub automations |
| `AI_GATEWAY_TOKEN` | Signs in to your AI Gateway | Only if your gateway requires it |
| `DASHBOARD_APPROVERS` | Emails that can decide shared approvals. Empty means nobody can | For email and automation approvals |
| App secrets | Slack, Teams, Discord, Telegram and other apps | Only for apps you use |

Path A creates the signing keys, the built-in sign-in secrets and `MODEL_CREDENTIAL_KEY` for you. For Path B, create each key with `openssl rand -hex 32`. Use a different value for each name.

For `GITHUB_TOKEN`, use a fine-grained token with **Contents** and **Pull requests** permission. Limit it to the repositories that Shiba needs.

> **Keep a safe copy of the encryption key.** Shiba uses `MODEL_CREDENTIAL_KEY` to read saved sign-ins. If you lose or change it, people must connect again.

## Connect a mailbox and chat apps

Do only the steps for the features that you use.

- **Agent mailbox.** In Cloudflare Email Routing, create the address and route it to the Worker `shiba-ai-coworker`. Then register the same address in **Apps → Advanced → Mailbox**. Shiba rejects mail for an address that is not registered.
- **Slack.** Create the app from `slack-app-manifest.yaml`. Follow [Slack setup](/docs/slack-setup/).
- **Telegram, Discord and Teams.** Follow [Telegram setup](/docs/telegram-setup/), [Discord setup](/docs/discord-setup/) or [Teams setup](/docs/teams-setup/).

## Check the installation

1. Open `https://<your-host>/internal/health`. It returns `{"ok":true}`.
2. Open your hostname in a private window. You must see a sign-in page, not the dashboard.
3. Sign in and open `/api/setup/status`. It returns JSON and lists missing settings.
4. Send a small task on a test repository, with publishing turned off.
5. Check that nothing starts before you approve. Approve the task, then read the result and the diff.
6. Turn on pull requests only after that task works.

A setting that shows as present does not prove that the app works. Test each app one time. The [setup walkthrough](/docs/onboarding/) gives you the order.

## Before your team uses it

- [ ] Cloudflare Access or the built-in sign-in protects the hostname. A hostname that is hard to guess is not protection.
- [ ] Each credential has only the access it needs. No credential is in a task, a log, an address or a sandbox.
- [ ] The database migrations are complete.
- [ ] You decided how long to keep data and how to delete it.
- [ ] You have a backup plan for each Cloudflare product that you use. You tested a restore.

Shiba has no single command to back up or restore a deployed installation. D1, Durable Objects, KV, R2 and Vectorize each need their own plan. For data on your computer, see [local backup and restore](/docs/local-development/#local-data-backup-and-restore).

## Optional: host the website and docs

The Worker serves the dashboard only, from `app-public/`. The `public/` folder holds the website and these docs. You can publish it on Cloudflare Pages:

```sh
pnpm build
pnpm exec wrangler pages deploy public --project-name <your-project> --branch main
```

First, change the hostnames in `apps/web/public/_redirects`. The file sends `/app`, `/dashboard` and `/api/waitlist` to `app.tryshiba.dev`. If you keep it, your visitors go to the public Shiba installation.

## What is not ready

- **Browser installer.** `apps/installer` is an experiment. It cannot install the containers, static files, workflows, secrets and database migrations that Shiba needs.
- **Background queues on Path A.** `alchemy.run.ts` connects a consumer to the jobs queue only. If only Alchemy deployed your installation, nothing reads the ingest, webhook and email queues. Then:
  - Shiba does not send invitation, email confirmation and password reset messages. Copy the invitation link in the app and send it yourself. With the built-in sign-in, a new person cannot confirm their email address.
  - New files and notes stay unprocessed, so search does not find them. The company brain gets no new facts.
  - Test events for webhook addresses do not go out.
  - Messages from synced Slack and Teams channels wait for a retry, which runs every five minutes.

  The Wrangler configuration connects all four queues.

## Related

- [Setup walkthrough](/docs/onboarding/)
- [Update and roll back](/docs/deployment/#update-and-roll-back)
- [Configuration](/docs/configuration/)
- [Security and privacy](/docs/security/)
- [Runtime costs and limits](/docs/runtime-limits/)
- [Readiness checklist](/docs/readiness/)
