---
title: Setup walkthrough
description: Connect GitHub, a model, a sandbox, Slack and mail to a new Shiba installation, then run one small test task before your team uses it.
---

Use this page after you deploy Shiba. It helps the person who runs the installation connect what the first tasks need. Then it shows how to prove that one task works.

No deployment yet? Start with [Self-host Shiba](/docs/self-hosting/). To try Shiba on your own machine first, use [Local development](/docs/local-development/).

## Open the setup checklist

The app has the same list as this page. In the first-run setup, select **Operator? Open the deployment checklist**. The **Quick Setup & Onboarding** window opens.

A step shows **configuration found** when Shiba finds a saved value. That label does not test the value. A step you mark as reviewed is only a note to yourself.

The app also shows a card or a label when something is missing. [Read the setup cards](#read-the-setup-cards) says what each one needs.

You do not need every step. Choose what your first task needs:

| First task | What to connect |
| --- | --- |
| Draft a document or research file | A model, and a sandbox or a paired computer. |
| Change code in a repository | The same, plus GitHub. |
| Ask for work from chat | The same, plus Slack or another chat app. |
| Let a cloud agent read mail | A mailbox and an agent token. |

> **Keep secrets in one place.** If you deployed with `pnpm run bootstrap`, put secrets in the root `.env` file and run bootstrap again. A deploy keeps a secret that `.env` does not name. To remove one, delete it from `.env`, then run `npx wrangler secret delete <NAME> --name shiba-ai-coworker`. The checklist in the app shows the `wrangler` command, which fits an installation that you deploy only with Wrangler. A binding, such as `AI`, `BROWSER` or `FILES`, goes in the Worker config and needs a deploy.

<span id="4-cloudflare-access--mandatory-webhook-bypasses-planmd-6--9"></span>

## Protect the dashboard

1. Open the dashboard address in a private browser window. You must see a sign-in page, not the dashboard.
2. Sign in with an address from `ACCESS_EMAILS`.
3. Open `/api/setup/status` on the same address. It returns JSON that lists what is configured.

When `ACCESS_EMAILS` is set, the deploy creates two Cloudflare Access applications. One protects the dashboard. The other lets webhooks and other machine callers through on exact paths, and the Worker checks those callers itself.

Keep the `ACCESS_EMAILS` list short. Shiba treats each person that Access admits as a deployment operator. See [Permissions](/docs/permissions/) and [Security](/docs/security/).

<span id="5-github-token--scoped-permissions-planmd-6-t6"></span>

## Connect GitHub

You need this step for private repositories and for pull requests. A task that only returns a diff from a public repository can run without it.

1. In GitHub, create a fine-grained personal access token.
2. Give it access only to the repositories that Shiba may use.
3. Allow **Contents** and **Pull requests**, read and write.
4. Save the token as `GITHUB_TOKEN` in your deployment secrets, then deploy again.

The token stays in the Worker. Never put it in a task, a repository URL or a log. For webhooks and limits, see [GitHub setup](/docs/github-setup/).

<span id="3-ai-gateway--byok-keys-planmd-5--8"></span>

## Connect a model

Choose one way:

- **Provider key in the app.** In the checklist, open **Connect Model Keys**. Choose Anthropic, OpenAI, Google AI Studio or xAI, enter the key, select **Test Key**, then **Save Key**.
- **Provider key in Cloudflare.** Add the key to your AI Gateway. Shiba uses the gateway named in `GATEWAY_ID`, which is `default` unless you change it. Set `AI_GATEWAY_TOKEN` only if your gateway needs a token.
- **An account you already have.** Open **Settings → Providers** for the Claude Code and Codex options. Read [Model authentication](/docs/model-auth/) first, because vendor terms differ.

A saved key does not prove that a model answers. The test task below does. Model use can cost money on your provider account.

<span id="2-infrastructure-setup-planmd-5-t1t2"></span>

## Choose where tasks run

The deploy includes a Cloudflare sandbox, so most installations need nothing more. It needs the Workers Paid plan. Check the current [Containers limits](https://developers.cloudflare.com/containers/platform/limits/) for your account.

You have two other options:

- **Your own runner.** In the checklist, open **Connect Sandbox Runner**. Enter the HTTPS address and token of a runner that you operate, for E2B, Modal or Daytona. Select **Test Runner**, then **Save Runner**. See [Sandbox providers](/docs/sandbox-providers/).
- **A paired computer.** A task can run on a computer that you connect. See [Your computers](/docs/remote-access/).

<span id="6-slack-bot-integration-planmd-9-optional"></span>

## Connect Slack

This step is optional. With Slack, people can ask for work and approve it in a channel. An empty `SLACK_APPROVERS` list allows nobody to approve. Follow [Slack setup](/docs/slack-setup/), then send one real message to test it.

An AI employee can also have its own Slack app, or answer one channel of the shared app. See [Put an employee in Slack](/docs/slack-employees/).

## Receive mail with a cloud agent

This step is optional. It gives an agent outside Shiba a mailbox that it can read through MCP.

1. In the checklist, select **Open Mailbox setup**. Then open **Settings** in **Mailbox**.
2. Register the address. In **Cloud agent token principal**, enter the name that you will give the token, such as `scout`.
3. In Cloudflare Email Routing, send that address to your Worker. Registration does not change DNS or routing.
4. Create a token for the same name. Start with read access only:

   ```bash
   node scripts/mint-token.ts --agent scout --scopes email:read \
     --host <worker-host> --namespace-id <agentTokensNamespace> --write
   ```

   The deploy output shows the value for `agentTokensNamespace`.
5. Connect the token to your MCP client. Do not put it in a message or a public log.
6. Send a message from another address. Check that it appears in **Mailbox** and in the agent's `list_emails` result.

See [Pair a cloud agent with its mailbox](/docs/mcp/#pair-a-cloud-agent-with-its-mailbox) and the [Email API](/docs/api/#email-api).

## Read the setup cards

Shiba names the missing setting but never shows its value. Some steps are for the person who needs a model. The others are for the host.

| Card or notice | Where it shows | Who fixes it |
| --- | --- | --- |
| **Connect a model to send messages** | Chat | You, or the host |
| **Connect ChatGPT or Claude to run tasks** | First-run setup and **All tasks** | You, or the host |
| **Connect your Slack workspace** | **Settings** | The host, with [Slack setup](/docs/slack-setup/) |
| **Needs setup** on a tool | **What it may do**, in your personal workspace | The host |

For the two model cards, open **Settings → Providers**. Sign in with ChatGPT or Claude if your installation offers it, or add an API key. The host can also add a model connection or set `AI_GATEWAY_TOKEN`. In a team workspace, an owner or admin [connects the company's AI key](/docs/team-workspaces/#chat-with-an-employee) for chat and jobs.

### Tools that need setup

| Tool | What it needs |
| --- | --- |
| Web search | `WEB_SEARCH_API_KEY`. Set `WEB_SEARCH_PROVIDER` to `tavily`, `exa` or `brave`. The default is `tavily`. |
| Image generation | The `AI` binding, and the `FILES` or `ARTIFACTS` storage binding |
| Browser | The `BROWSER` binding |
| Knowledge search | The `AGENT_AUDIT` database. Without the `AI` and `CONTEXT_VECTORS` bindings, it searches by keyword only. |

**Ready** means that the value or binding exists. It does not mean that a test passed. An employee also needs [permission to use the tool](/docs/permissions/).

### Check the setup by API

`GET /api/setup/status` returns the same information. It shows the names of settings, never the values.

| Field | What it tells you |
| --- | --- |
| `modelRoute.ready` | If you can start a task now |
| `modelRoute.via` | The model source in use: `personal-provider`, `connection` or `gateway` |
| `modelRoute.fix` | Where to go when no model is ready |
| `toolSetup` | The state of each tool in the table above |
| `channels.slack`, `channels.email` | `localConfiguration` shows if the settings are there. `missingPieces` lists the ones that are not. |

Shiba keeps a passed check of the model gateway or of GitHub for up to one minute. A failed check runs again each time, so a fix shows on the next request.

`liveConnection` for Slack and `liveDelivery` for email are always `unverified`. Shiba does not test them here. Send a real message or email to test each one.

## Run one test task

Do this in your personal workspace, because **Turn into task** works only there.

Use a small public repository that you own and can delete. Keep **Create pull request** off.

1. Queue a small task, such as a change to the README.
2. Check that no work starts before you approve it.
3. Read the exact request, then approve it.
4. Compare the result with the returned changes. Run the repository's own checks yourself.
5. Reject a second task and check that nothing runs.

If the task fails, start with [Common questions](/docs/troubleshooting/). Before your team relies on Shiba, complete the [readiness checklist](/docs/readiness/).

A successful build or a green setup status is not proof that tasks work. The project's own dated test records are in [Readiness](/docs/readiness/), with the gaps that remain.

## Related

- [Readiness and acceptance checklist](/docs/readiness/)
- [Configuration](/docs/configuration/)
- [Give your first task](/docs/getting-started/)
