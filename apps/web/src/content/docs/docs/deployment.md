---
title: Deployment
description: Check, deploy, test and update your own Shiba installation on Cloudflare, with the settings that must agree and the limits of a rollback.
---

This page is for the person who runs a Shiba installation on Cloudflare. It explains what the Alchemy deploy needs, how to update it and what a rollback cannot undo.

For a new account, start with [Self-host Shiba](/docs/self-hosting/). It compares the two deploy paths and explains the bootstrap questions.

## Check your copy first

You need Node.js 22.23.4 or later, pnpm 12 or later, and Docker. From the repository root, run:

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm docs:check
pnpm build
npx wrangler deploy --dry-run --config apps/backend/wrangler.jsonc
```

The last command builds the package but does not upload it. These checks prove that the code builds on your machine. They do not prove that a deployed task, a model or an app connection works.

## Connect the deploy to Cloudflare

Your account needs the Workers Paid plan. Choose one sign-in method:

- **Browser sign-in.** Bootstrap opens Cloudflare in your browser. This is the simpler choice, because it asks for the access that it needs.
- **API token.** Set `CLOUDFLARE_API_TOKEN` in the root `.env` file. The token must be able to manage Workers scripts, containers, Durable Objects, KV, R2, D1, Vectorize, Queues, Workflows and Access applications. A token that covers only Workers gets `401` or `403` errors.

Never commit `.env` or paste a token into a source file.

## Set the values that must agree

Bootstrap asks for these values. If you edit `.env` yourself, check them, because the deploy stops when they do not agree.

| Setting | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Your account ID, 32 lowercase hexadecimal characters. |
| `SHIBA_SELF_HOST` | `1`. Without it, the deploy accepts only the hosted service's own hostname. |
| `WORKERS_SUBDOMAIN` | The name in `<name>.workers.dev`. |
| `WORKER_HOSTNAME` | The public hostname. The default is `shiba-ai-coworker.<name>.workers.dev`. |
| `ACCESS_EMAILS` | The addresses that may sign in, separated by commas. |

Do not set `ACCESS_AUD`, and do not set `REQUIRE_ACCESS` without `ACCESS_EMAILS`. The deploy creates both values from the Access application and refuses your own.

A live deploy needs a sign-in method. Set `ACCESS_EMAILS` for Cloudflare Access. Or set `BETTER_AUTH_SECRET` and `BETTER_AUTH_BOOTSTRAP_TOKEN` for the built-in sign-in. See [Security](/docs/security/).

> **The owner email alone is not enough.** The deploy check also accepts `BETTER_AUTH_SECRET` with only `BETTER_AUTH_OWNER_EMAIL`. But on a public hostname, Shiba then refuses to create the first account. Set `BETTER_AUTH_BOOTSTRAP_TOKEN` too.

## Deploy

> **Known problem with a first installation.** This deploy path stops on an account with no Shiba yet. The message starts with `Refusing to deploy live: no Alchemy state here`. For a new account, use the Wrangler path in [Self-hosting](/docs/self-hosting/#path-b-wrangler).

To see the planned changes, then deploy them:

```sh
pnpm deploy:preview
pnpm deploy:alchemy
```

`pnpm deploy:alchemy` builds Shiba first, so you do not need a separate build. It creates or updates the Worker, the sandbox container, Durable Objects, storage, queues, workflows and the Access applications. It also applies database migrations when `SHIBA_SELF_HOST` is `1`.

After the deploy:

1. Open `https://<your-host>/internal/health`. It returns `{"ok":true}`.
2. Open `https://<your-host>/app/` in a private browser window. You must see a sign-in page.
3. Sign in with an allowed address, then open `/api/setup/status`.
4. Follow the [Setup walkthrough](/docs/onboarding/) and run one test task.

Do not share the address until step 2 passes.

### Keep secrets and state safe

> **Mixing tools can delete secrets.** Each Alchemy deploy replaces all Worker secrets with the values in `.env`. A secret that you set only with `wrangler secret put` is removed. Use one deploy tool for each installation.

Alchemy also saves a record of what it deployed. By default, that record is in `.alchemy/` on the computer that ran the deploy. Deploy from the same computer each time, and back up that folder with `.env`. Without the record, the deploy stops instead of guessing.

To keep the record in Cloudflare instead, read the comments at the top of `alchemy.run.ts`. Then set `ALCHEMY_STATE_BACKEND=cloudflare`.

## Give models access without exposing keys

Provider keys belong in your own AI Gateway, not in the repository or the container. The Worker uses the gateway named in `GATEWAY_ID`. Set `AI_GATEWAY_TOKEN` only if your gateway needs a token. The sandbox gets placeholder keys, and the Worker adds the real one to each allowed request.

## Test on a separate copy

A stage gives the Worker, the container and the storage their own names. So a test does not touch your live data. Use a separate checkout with its own `.env`, because a test stage uses every secret in that file.

1. In the test `.env`, set `CLOUDFLARE_ACCOUNT_ID`, `WORKERS_SUBDOMAIN` and `ACCESS_EMAILS`. Set `SHIBA_SELF_HOST` to `1` so the deploy applies the database migrations.
2. Leave `WORKER_HOSTNAME` empty. The hostname becomes `shiba-ai-coworker-<stage>.<name>.workers.dev`.
3. Build, then deploy the stage:

   ```sh
   pnpm build
   ALCHEMY_STAGE=test-preview npx alchemy deploy
   ```

Set the stage only with `ALCHEMY_STAGE`. A different `--stage` flag stops the deploy.

> **Give the test stage a sign-in.** Without `ACCESS_EMAILS` or the built-in sign-in, anyone can load the empty app page of a test stage. Its API then refuses every request with `401`. Set a sign-in, and use only data that you can lose.

## Update and roll back

Before an update:

1. Record the current revision, and keep its lockfile.
2. Wait until no tasks are running.
3. Read the release notes for database or Durable Object changes.
4. Run the checks at the top of this page on the new revision.

Then deploy, and run one test task again.

To return the Worker to its previous version:

```sh
npx wrangler rollback -c apps/backend/wrangler.jsonc
```

To turn off one feature instead, set its value to `0` in `.env` and deploy again.

> **A rollback does not restore data.** Rolling back the code does not roll back Durable Object or database data. It also does not undo repository branches or pull requests. Do not delete stored data as part of a normal update.

## Related

- [Setup walkthrough](/docs/onboarding/)
- [Self-host Shiba](/docs/self-hosting/)
- [Security](/docs/security/)
- [Readiness and acceptance checklist](/docs/readiness/)
