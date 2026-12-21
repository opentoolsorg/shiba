---
title: Launch
description: Deploy Shiba to your own Cloudflare account with one bootstrap command, then finish the few steps that only a dashboard or vendor can do.
---

This page is for the person who hosts Shiba. `pnpm run bootstrap` asks for your settings, connects to Cloudflare, builds Shiba and deploys it. Then it prints the steps that are left.

Bootstrap changes your Cloudflare account and can cost money. To see the plan first, run `pnpm run bootstrap --dry-run`. The dry run writes nothing.

> **Known problem with a first installation.** The deploy script refuses a plan that creates a new live Worker. On an account with no Shiba yet, bootstrap stops with `Refusing to deploy live: no Alchemy state here`. Your answers stay in `.env`. Until this is fixed, use the Wrangler path in [Self-hosting](/docs/self-hosting/#path-b-wrangler) for a new account.

## Before you start

- Node.js 22.23.4 or later, and pnpm 12 or later.
- A Cloudflare account on the Workers Paid plan.
- Docker, running. You can skip Docker if you set `SANDBOX_IMAGE` to an image that is already in your Cloudflare registry.
- A checkout of the [Shiba repository](https://github.com/opentoolsorg/shiba), with `pnpm install` complete.

## Run bootstrap

1. From the repository root, start the script:

   ```sh
   pnpm run bootstrap
   ```

2. If a browser window opens, approve the Cloudflare connection. To use an API token instead, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in `.env`.
3. Enter your account ID, your `workers.dev` subdomain and the dashboard hostname.
4. Enter the email addresses that may sign in (`ACCESS_EMAILS`). Each of these people becomes a deployment operator, so keep the list short.
5. Answer the questions about optional features. Enter `1` to turn a feature on or `0` to turn it off. A blank answer keeps the default. Automations, memory and Codex plan sign-in are on by default.
6. Enter an agent mailbox address on a domain that you own. The suggested address, `dev@tryshiba.dev`, belongs to the hosted service.
7. For a new public hostname, type the hostname when the script offers a lock-first deployment. Press Enter for a normal deployment.

A lock-first deployment uploads a closed Worker, creates Cloudflare Access, then opens the real Worker. So sign-in is ready before the dashboard is. If a step fails, run bootstrap again and it continues from there.

When it finishes, open `https://<your-host>/app/` and sign in. Then open `/api/setup/status` on the same host.

## Add secrets

Bootstrap never asks for a secret value in the terminal. It creates the internal signing keys that it needs, including `MODEL_CREDENTIAL_KEY`. Add the other secrets, such as `GITHUB_TOKEN` or the Slack values, to the root `.env` file. Then run bootstrap again.

> **`.env` is the source of truth.** Each deploy replaces the Worker's secrets with the values in `.env`. A secret that is not in `.env` is removed from the Worker. Keep a safe copy of this file, and never commit it. Git ignores it, and bootstrap makes it readable only by you.

To use a ChatGPT plan with Codex, each person signs in from the app. Do not paste `auth.json`. See [Model authentication](/docs/model-auth/).

## Finish the setup

Do only the steps for the features you use.

- **Access.** Bootstrap creates the Cloudflare Access applications when `ACCESS_EMAILS` is set. Check the sign-in page from a private browser window. If neither Access nor the built-in sign-in is configured, a public host answers API requests with `401`.
- **Custom domain.** Enter the domain as `WORKER_HOSTNAME`. Its zone must be in the same Cloudflare account. The deploy then attaches the domain and turns off the `workers.dev` address.
- **Model.** Add a provider key to the AI Gateway named `default`, or connect a model in the app.
- **Agent mailbox.** In Cloudflare Email Routing, create the address and route it to the Worker `shiba-ai-coworker`. Then register the same address in **Mailbox** in the app, or with `POST /api/mailboxes`. Shiba rejects mail for an address that is not registered.
- **Slack.** Create the app from `slack-app-manifest.yaml`. Follow [Slack setup](/docs/slack-setup/).
- **Telegram.** Follow [Telegram setup](/docs/telegram-setup/). The webhook path is `/api/telegram/webhook`, and `TELEGRAM_WEBHOOK_SECRET` protects it.
- **Discord.** Follow [Discord setup](/docs/discord-setup/). The interactions path is `/api/discord/interactions`, and `DISCORD_PUBLIC_KEY` verifies it.

The setup status shows which values exist. It does not prove that Slack, mail or a model works. Send a real test through each one. [Setup walkthrough](/docs/onboarding/) gives you the order.

## Use a sandbox image you already built

Set `SANDBOX_IMAGE` when the deploy machine has no Docker. The image must be in the registry of the same Cloudflare account. Build and push it with Wrangler:

```sh
npx wrangler containers build --push --tag shiba-sandbox:<tag> apps/backend
```

Run this command on a machine with Docker. Then set `SANDBOX_IMAGE` in `.env` to `registry.cloudflare.com/<account-id>/shiba-sandbox:<tag>`.

## If the deploy cannot read your account

The deploy reads the state of D1, KV, R2, Vectorize and Access. A token that covers only Workers gets `401` or `403` errors. Give the token access to those products, or use the browser sign-in. [Deployment](/docs/deployment/#connect-the-deploy-to-cloudflare) lists what it needs.

## Rollback

To return the Worker to its previous version:

```sh
npx wrangler rollback -c apps/backend/wrangler.jsonc
```

A rollback changes only the code. It does not restore stored data, and it does not undo branches or pull requests. To turn off one feature instead, set its value to `0` in `.env` and deploy again.

## Related

- [Setup walkthrough](/docs/onboarding/)
- [Deployment](/docs/deployment/)
- [Configuration](/docs/configuration/)
