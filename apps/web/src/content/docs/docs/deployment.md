---
title: Deployment
description: Check, deploy, test and update your own Shiba installation on Cloudflare, with the settings that must agree and the limits of a rollback.
---

This page is for the person who runs a Shiba installation on Cloudflare. It explains what a deploy needs, how to update it and what a rollback cannot undo.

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

- **Browser sign-in.** Bootstrap opens Cloudflare in your browser. This is the simpler choice. It cannot manage Cloudflare Access, so use it with the built-in sign-in.
- **API token.** Set `CLOUDFLARE_API_TOKEN` in the root `.env` file. Give it **Edit** permission for Workers Scripts, Workers Containers, Workers KV Storage, Workers R2 Storage, D1, Vectorize, Queues and Workflows. For `ACCESS_EMAILS`, add **Access: Apps and Policies Edit**. For your own domain, add **Workers Routes Edit** on its zone. A token that covers less gets `401` or `403` errors.

Never commit `.env` or paste a token into a source file.

## Set the values that must agree

Bootstrap asks for these values. If you edit `.env` yourself, check them, because the deploy stops when they do not agree.

| Setting | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Your account ID, 32 lowercase hexadecimal characters. |
| `SHIBA_SELF_HOST` | `1`. Without it, the deploy is for the hosted service, and it stops until you name a stage. |
| `WORKERS_SUBDOMAIN` | The name in `<name>.workers.dev`. |
| `WORKER_HOSTNAME` | The public hostname. The default is `shiba-ai-coworker.<name>.workers.dev`. |
| `ACCESS_EMAILS` | The addresses that may sign in, separated by commas. Needs `CLOUDFLARE_API_TOKEN`. |

Do not set `ACCESS_AUD`, and do not set `REQUIRE_ACCESS` without `ACCESS_EMAILS`. The deploy creates both values from the Access application and refuses your own.

A live deploy needs a sign-in method. Set `ACCESS_EMAILS` for Cloudflare Access. Or set `BETTER_AUTH_SECRET` and `BETTER_AUTH_BOOTSTRAP_TOKEN` for the built-in sign-in. See [Security](/docs/security/).

> **The owner email alone is not enough.** The deploy check also accepts `BETTER_AUTH_SECRET` with only `BETTER_AUTH_OWNER_EMAIL`. But on a public hostname, Shiba then refuses to create the first account. Set `BETTER_AUTH_BOOTSTRAP_TOKEN` too.

## Deploy

To see the planned changes, then deploy them:

```sh
pnpm deploy:preview
pnpm deploy:worker
```

`pnpm deploy:worker` builds Shiba first, so you do not need a separate build. It creates or updates the Worker, the sandbox container, Durable Objects, storage, queues, workflows and the Access applications. It also applies database migrations when `SHIBA_SELF_HOST` is `1`.

After the deploy:

1. Open `https://<your-host>/internal/health`. It returns `{"ok":true}`.
2. Open `https://<your-host>/app/` in a private browser window. You must see a sign-in page.
3. Sign in with an allowed address, then open `/api/setup/status`.
4. Follow the [Setup walkthrough](/docs/onboarding/) and run one test task.

Do not share the address until step 2 passes.

### Know what a new deploy replaces

- **Settings.** Each deploy replaces all settings on the Worker with your `.env` values and the defaults. A setting that you changed only in the Cloudflare dashboard is lost.
- **Secrets.** Each deploy uploads the secrets in `.env` and keeps the others. To remove a secret, delete it from `.env`, then run `npx wrangler secret delete <NAME> --name shiba-ai-coworker`.

The deploy keeps no record on your computer. It finds each resource in your account by name, so you can deploy from another computer with the same `.env`. Keep a safe copy of that file.

## Give models access without exposing keys

Provider keys belong in your own AI Gateway, not in the repository or the container. The Worker uses the gateway named in `GATEWAY_ID`. Set `AI_GATEWAY_TOKEN` only if your gateway needs a token. The sandbox gets placeholder keys, and the Worker adds the real one to each allowed request.

## Test on a separate copy

Use a second Cloudflare account for tests, because each account holds one Shiba installation. Use a separate checkout with its own `.env`, and run `pnpm run bootstrap` there.

> **Give the test copy its own secrets.** Do not copy `.env` from your live installation. A test copy with live tokens can post to your real apps.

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
