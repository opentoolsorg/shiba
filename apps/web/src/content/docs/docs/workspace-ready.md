---
title: Get a workspace ready
description: Learn what each setup card in Shiba means, which setting is missing, and where to add it so that employees can start work and use tools.
---

Shiba shows a setup card when something is missing. Use this page to find what the card needs and where to set it. Some steps are for you. Others are for the person who hosts Shiba.

Shiba names the missing setting but never shows its value.

| Card or notice | Who fixes it |
| --- | --- |
| [Connect a model](#connect-chatgpt-or-claude-to-run-tasks) | You, or the host |
| [Connect your Slack workspace](#set-up-slack) | The host |
| [Needs setup](#tools-that-need-setup) on a tool | The host |

## Connect ChatGPT or Claude to run tasks

Employees need a model. Until you have one, Chat shows **Connect a model to send messages** and you cannot send. First-run setup and **Work** show **Connect ChatGPT or Claude to run tasks**.

You need one of these:

- **Your own account or key.** Open **Settings → Providers**. Sign in with ChatGPT or Claude if your installation offers it, or add an API key.
- **A model connection.** The host can add one that is ready to use.
- **A gateway token.** The host can set `AI_GATEWAY_TOKEN`.

For the choices and their terms, see [Model authentication modes](/docs/model-auth/).

## Set up Slack

Settings shows this card until Slack has its values. These steps are for the host.

1. Create a Slack app from `slack-app-manifest.yaml`. Replace the example host name with yours first.
2. Install the app in your Slack workspace.
3. Add `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN` from that app to your secret store.
4. Set `SLACK_APPROVERS` to the Slack user IDs that may approve work. An empty list allows nobody.
5. Invite the app to a channel and send a test message.

A saved value does not prove that Slack works. Only a test message does. The full steps, and the settings that let a workspace owner install Slack, are in [Slack setup](/docs/slack-setup/).

## Tools that need setup

Open **Tool policy**. A tool with a **Needs setup** label has a missing key or binding:

| Tool | What it needs |
| --- | --- |
| Web search | `WEB_SEARCH_API_KEY`. Set `WEB_SEARCH_PROVIDER` to `tavily`, `exa` or `brave`. The default is `tavily`. |
| Image generation | The `AI` binding, and the `FILES` or `ARTIFACTS` storage binding |
| Browser | The `BROWSER` binding |
| Knowledge search | The `AGENT_AUDIT` database. Without the `AI` and `MEMORY_VECTORS` bindings, it searches by keyword only. |

**Ready** means that the value or binding exists. It does not mean that a test passed. An employee also needs [permission to use the tool](/docs/permissions/).

## Where to set the values

- **On Cloudflare:** set a secret with `npx wrangler secret put NAME`. Set bindings in your Worker config, then deploy.
- **On another server:** set keys in your secret store or environment. Workers AI, storage and browser bindings need an adapter. A text value is not enough.

Never put a secret in the repository or in a chat message.

## Check the setup by API

`GET /api/setup/status` returns the same information. It shows the names of settings, never the values.

| Field | What it tells you |
| --- | --- |
| `modelRoute.ready` | If you can start a task now |
| `modelRoute.via` | The model source in use: `personal-provider`, `connection` or `gateway` |
| `modelRoute.fix` | Where to go when no model is ready |
| `toolSetup` | The state of each tool in the table above |
| `channels.slack`, `channels.email` | `localConfiguration` shows if the settings are there. `missingPieces` lists the ones that are not. |

Shiba keeps a passed check of the model gateway or of GitHub for up to one minute. A failed check runs again each time, so a fix shows on the next request.

`liveConnection` for Slack and `liveDelivery` for email are always `unverified`. Shiba does not test them here. To test Slack, send a message. To test email, set up Cloudflare Email Routing and send an email.

## Related

- [Onboarding and setup](/docs/onboarding/): go through the first setup.
- [Give your first task](/docs/getting-started/): start work when a model is ready.
- [Configuration](/docs/configuration/): see every setting.
- [Self-hosting](/docs/self-hosting/): deploy Shiba on Cloudflare.
