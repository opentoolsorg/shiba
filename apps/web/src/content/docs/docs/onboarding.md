---
title: Setup walkthrough
description: Connect GitHub, a model, a sandbox, Slack and mail to a new Shiba installation, then run one small test task before your team uses it.
---

Use this page after you deploy Shiba. It helps the person who runs the installation connect what the first tasks need. Then it shows how to prove that one task works.

No deployment yet? Start with [Self-host Shiba](/docs/self-hosting/). To try Shiba on your own machine first, use [Local development](/docs/local-development/).

## Open the setup checklist

The app has the same list as this page. In the first-run setup, select **Operator? Open the deployment checklist**. The **Quick Setup & Onboarding** window opens.

A step shows **configuration found** when Shiba finds a saved value. That label does not test the value. A step you mark as reviewed is only a note to yourself.

You do not need every step. Choose what your first task needs:

| First task | What to connect |
| --- | --- |
| Draft a document or research file | A model, and a sandbox or a paired computer. |
| Change code in a repository | The same, plus GitHub. |
| Ask for work from chat | The same, plus Slack or another chat app. |
| Let a cloud agent read mail | A mailbox and an agent token. |

> **Keep secrets in one place.** If you deployed with `pnpm run bootstrap`, put secrets in the root `.env` file and run bootstrap again. The next deploy removes a secret that you set only with `wrangler secret put`. The checklist in the app shows the `wrangler` command, which fits an installation that you deploy only with Wrangler.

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

## Receive mail with a cloud agent

This step is optional. It gives an agent outside Shiba a mailbox that it can read through MCP.

1. In the checklist, select **Open Inbox Setup**. Then open **Settings** in **Mailbox**.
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

## Run one test task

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
