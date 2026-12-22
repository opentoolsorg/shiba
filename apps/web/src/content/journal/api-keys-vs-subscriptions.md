---
title: "Paying for models: API keys, gateways, and plan sign-in"
description: The ways a Shiba installation can pay for model inference, where each credential lives, and which options are deprecated or unavailable.
pubDate: 2026-12-02
updatedDate: 2026-12-22
category: guide
summary: API keys through AI Gateway, ChatGPT plan sign-in on self-hosted instances, and the Claude paths that are deprecated, explained by where the credential sits.
---

![Glass vault holding a glowing key linked through a gateway arch to a model console](/blog/api-keys-vs-subscriptions.webp)

This guide explains the ways a Shiba installation can pay for model inference and which one to choose. The short version: provider API keys through Cloudflare AI Gateway are the default. A person can also add their own API key in Shiba. ChatGPT plan sign-in is available for open-source self-hosted instances. Storing a Claude subscription token is deprecated.

The source for every rule here is the [model authentication](/docs/model-auth/) page and the [Security](/docs/security/) page. Vendor terms change, so read the linked provider policies before you settle on a mode.

## Why the payment path matters

Picking a model is a quality and cost decision. Picking how you pay for it is a custody decision. The credential that pays for inference is also a credential that can be stolen, replayed, or used outside the terms it was issued under.

By default, real model credentials do not enter the container where the agent runs. The harness inside the sandbox gets a dummy key or a placeholder and calls the provider's host. The Worker attaches the real credential at the egress boundary. A few optional sign-ins work differently, and the [security page](/docs/security/#where-credentials-stay) lists them. Each payment mode below shows how it keeps to that default, or why it was dropped. The longer explanation is in [credentials that never enter the container](/blog/credentials-that-never-enter-the-container/).

## The modes at a glance

| Provider | Mode | Status in Shiba |
| --- | --- | --- |
| Anthropic | API key through AI Gateway | Supported, default for Claude Code and OpenCode |
| Anthropic | Stored `claude setup-token` subscription | Deprecated |
| Anthropic | Native cloud login | Unavailable |
| OpenAI | API key through AI Gateway | Supported, default for Codex and OpenCode |
| Google | API key through AI Gateway | Supported. The default OpenCode model is a Google Gemini model |
| Providers that offer **Connect with API key** | Your own API key, saved in Shiba | Supported. The person who adds the key pays the provider |
| OpenAI | Sign in with ChatGPT plan | Supported for open-source, self-hosted instances |

## API keys through AI Gateway

This is the default and the mode to start with. You add a provider key to the installation's AI Gateway connection, and the Worker forwards supported provider requests through that gateway binding. The container only ever holds a dummy key.

Reasons to choose it:

- It works for every kind of task, including automations with no signed-in user.
- Usage is billed per request by the provider, so you can set provider-side budgets and alerts.
- The gateway sits in your Cloudflare account, which gives you one place to watch traffic.

The trade-off is that you pay metered prices for every token, including tokens spent on planning before a run is approved. The [costs page](/docs/costs/) is explicit that the approval gate does not guarantee zero model usage before approval.

## Your own API key in Shiba

One person can also use their own key. Open **Settings → Providers**, find the provider, paste the key, and choose **Connect with API key**. Shiba stores the key encrypted and does not show it again. The run gets only a placeholder. The operator must set `MODEL_CREDENTIAL_KEY` first, as [model authentication](/docs/model-auth/#for-one-person) explains.

## ChatGPT plan sign-in

If you have a ChatGPT plan, a self-hosted, open-source Shiba instance can use it for Codex runs through OpenAI's Sign in with ChatGPT flow. The docs note that a shared or paid hosted Shiba needs OpenAI's interest form first, so this mode is aimed at people running their own installation.

The flow keeps custody on the Worker side:

1. The operator sets `MODEL_CREDENTIAL_KEY` on the Worker.
2. A user starts sign-in from **Settings → Models → ChatGPT subscription**, signs in through OpenAI, and pastes the final `127.0.0.1` callback URL back into Shiba.
3. Shiba validates the response, exchanges the code with PKCE, and stores the tokens encrypted per user. Refresh runs in a per-user Durable Object.
4. Runs start Codex with a placeholder access token. When the run calls `api.openai.com`, the Worker looks up the initiating user's connection and attaches the real token on the way out.

No access token, refresh token, or `auth.json` file is placed in the run container. If sign-in or refresh fails, the docs ask you to diagnose the connection and deployment configuration rather than moving the token exchange into a sandbox.

Two limits matter in practice. Automations without a signed-in user cannot select the ChatGPT plan mode, because there is no user whose plan the run would draw on. And a separate method, device sign-in inside a sandbox, is off by default. The docs tell you not to rely on it.

## The Claude subscription paths

Shiba once allowed storing a `claude setup-token` on the Worker so runs could draw on a Claude subscription. That mode is deprecated, because Anthropic's terms do not permit third-party storage or relay of Claude.ai tokens. The native cloud login path is unavailable for a related reason: a Claude login must not enter a sandbox. `SHIBA_CLAUDE_SUBSCRIPTION` is `0` in the default settings. Keep it there.

That leaves two supported ways to use Claude models:

- An Anthropic API key through AI Gateway, as above.
- A paired computer you own, running an already authenticated official Claude CLI. The credential stays on your machine, and Shiba never reads or relays `~/.claude` credentials.

The second option is useful if you already pay for a plan and want to use it for your own work. It comes with the trade-offs of local execution described in [Remote access](/docs/remote-access/), including weaker isolation than a cloud sandbox.

## How credits interact with each mode

An installation can optionally charge workspaces up front through Stripe credits. Credits pay for computer time and for models the installation pays for. Runs on a person's own provider key or plan do not use credits for the model. They still use credits for cloud computer time.

By default, runs stop when the balance reaches zero. This includes runs on your own key, a plan, or a paired computer. An operator can exempt plans and paired computers, but not runs on a person's own key. The [costs page](/docs/costs/#what-happens-at-zero) has the setting.

Operators also have an emergency stop, `SHIBA_HOSTED_PROVIDER_KILL_SWITCH=1`, which halts AI Gateway provider traffic and gateway-backed runs. People's own keys, plan sign-ins, and paired computers keep working. The stop also does not cover Workers AI features like chat replies, summaries, and embeddings, which run inside the Worker. If you need those halted too, the docs say to stop the deployment.

## How to estimate what a mode will cost

There is no fixed per-task price, so estimate from your own usage rather than from a published number. A practical method:

1. Run a handful of representative tasks on an API key with provider-side usage reporting turned on.
2. Note the tokens per task from the provider dashboard, including the planning step before approval.
3. Multiply by the provider's current published price for the model you used.
4. Add your Cloudflare costs for Workers, Durable Objects, and container time, using the pricing pages linked from [Runtime costs and limits](/docs/runtime-limits/).

For plan sign-in, the question changes from price to limits: whether your plan's usage allowance covers the volume of work you expect. Check that with the provider, not with Shiba. To set a guardrail in your personal workspace, open **Analytics** and find **Spending limits**. The limit uses the model cost that each run reports, plus an estimate for computer time. Some runs report no cost, so compare it with real invoices. More on estimating in [what AI agents cost to run](/blog/ai-agent-costs/).

## Which one to pick

- **A team or any automation:** API keys through AI Gateway. They work for scheduled requests and keep billing in one place.
- **One person who wants their own bill:** a personal API key in **Settings → Providers**.
- **A solo developer self-hosting with a ChatGPT plan:** plan sign-in for interactive Codex work, with an API key as a fallback for automations.
- **Someone with a Claude plan:** an API key for cloud runs, or a paired computer with the official CLI for local work.

Shiba is probably not the right fit if your plan depends on routing a consumer subscription through shared cloud infrastructure for a team. The supported modes are built around per-user custody and provider terms, and they will refuse that setup. For how the model choice interacts with the harness, see [what an agent harness is](/blog/what-is-an-agent-harness/).

## Try it

Open [the Shiba app](https://app.tryshiba.dev/tasks/) and check **Settings → Providers** to see which model connections your workspace offers. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. If you run your own installation, the [self-hosting guide](/docs/self-hosting/) covers adding a provider key to AI Gateway.
