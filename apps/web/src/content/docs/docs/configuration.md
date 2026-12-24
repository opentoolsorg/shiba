---
title: Configuration
description: Find each setting for a Shiba installation, its default value and what it does. Learn where to put settings and secrets for each deploy tool.
---

This page is for the person who runs a Shiba installation. It lists the settings that most installations need. To install Shiba first, see [Self-host Shiba](/docs/self-hosting/).

A default here is the value in `apps/backend/wrangler.jsonc`. "Unset" means that the file does not set the value. A model name is a default, not a promise that your account can use the model.

## Where to put a setting

| You use | Settings go in | Secrets go in |
| --- | --- | --- |
| Local development | `apps/backend/.dev.vars` | `apps/backend/.dev.vars` |
| Bootstrap (`pnpm deploy:worker`) | The root `.env` file | The root `.env` file |
| Your own Wrangler config | `vars` in `apps/backend/wrangler.jsonc` | `npx wrangler secret put <NAME> --config apps/backend/wrangler.jsonc` |

Never commit `.dev.vars` or `.env`. Shiba does not upload `.dev.vars` to Cloudflare.

> **Use one place for each installation.** Each bootstrap deploy replaces all settings with the values in `.env` and the defaults. It keeps a secret that is only in Cloudflare.

With bootstrap, some names in `.env` have no effect. A setting reaches the Worker only when `OPERATOR_VARS` in `scripts/stage-config.ts` lists it. A secret needs its name in `apps/backend/worker-secrets.json`. The following names are in neither list. To use one, add it to the correct list first.

- `GATEWAY_ID`, `ORCHESTRATOR_MODEL`, `CODING_MODEL`, `BUILTIN_MODEL`
- `RUNTIME`, `INSTANCE_TYPE`, `MCP_TRUSTED_HOSTS`
- `SHIBA_ELEVATED_CONCURRENCY`, `SHIBA_DAILY_CONTAINER_BUDGET_USD`
- `SLACK_AGENT_HARNESS`, `GITHUB_PROJECT_TOKEN`, `GITHUB_PROJECT_NUMBER`
- `SHIBA_SSO_ENABLED` and the `SSO_*` settings, `SHIBA_VIDEO_GENERATION`,
  `SHIBA_VIDEO_BACKEND`
- `SHIBA_SANDBOX_PROVIDER` and the other sandbox provider settings
- `WEB_SEARCH_PROVIDER`, `FILES_MAX_UPLOAD_BYTES`
- Secrets for a named account, such as `CURSOR_SUBSCRIPTION_TOKEN_<ACCOUNT>`, `CLAUDE_SUBSCRIPTION_TOKEN_<ACCOUNT>` and `CODEX_SUBSCRIPTION_AUTH_JSON_<ACCOUNT>`

After a change, run these checks:

```sh
pnpm env:load
pnpm env:scan
pnpm check:dev-vars
```

`pnpm check:deploy` is for contributors. It compares the committed files with the public Shiba installation, so it fails after you put your own IDs in `wrangler.jsonc`.

## Address and sign-in

Change the first three values. The defaults belong to the public Shiba installation.

| Setting | Default | What it does |
| --- | --- | --- |
| `WORKER_HOSTNAME` | `app.tryshiba.dev` | Your public hostname, without `https://`. Shiba uses it in links and screenshots |
| `BETTER_AUTH_URL` | `https://app.tryshiba.dev` | The dashboard address for the built-in sign-in |
| `BETTER_AUTH_VERIFICATION_FROM` | `no-reply@tryshiba.dev` | The verified sender for invitation and password emails. With bootstrap, it is empty until you set it, and these emails stay off. After five failed tries, Shiba stops sending to that address |
| `REQUIRE_ACCESS` | Unset | Any value requires Cloudflare Access. Set `ACCESS_AUD` too. Bootstrap sets both when you set `ACCESS_EMAILS` |
| `ACCESS_AUD` | Unset, secret | Your Access application audience. Shiba uses it to verify each sign-in. Do not set it with bootstrap |
| `BETTER_AUTH_SECRET` | Unset, secret | Turns on email and password sign-in. Use 32 characters or more |
| `BETTER_AUTH_BOOTSTRAP_TOKEN` | Unset, secret | Unlocks the first account. Required on a public hostname |
| `BETTER_AUTH_OWNER_EMAIL` | Unset, secret | Limits the first account to one email. It does not replace the token |
| `DASHBOARD_APPROVERS` | Unset, secret | Emails that can decide shared approvals, separated by commas. Unset means nobody can |

Bootstrap sets `WORKER_HOSTNAME` and `BETTER_AUTH_URL` from the hostname that you deploy to.

If you set neither Access nor the built-in sign-in, Shiba accepts requests only from your own computer. The first built-in account runs the installation. Other people then need an invitation and a verified email. To use your identity provider, see [Single sign-on](/docs/single-sign-on/).

## Models

| Setting | Default | What it does |
| --- | --- | --- |
| `GATEWAY_ID` | `default` | The AI Gateway in your account |
| `AI_GATEWAY_TOKEN` | Unset, secret | Signs in to a gateway that requires it |
| `ORCHESTRATOR_MODEL` | `@cf/zai-org/glm-4.7-flash` | Plans the work. Runs on Workers AI |
| `AGENT_HARNESS` | Unset, so `opencode` | The coding tool that runs a task when the task does not name one |
| `SLACK_AGENT_HARNESS` | Unset | The coding tool for Slack tasks. Falls back to `AGENT_HARNESS`, then `claude-code` |
| `CODING_MODEL` | `google/gemini-3.5-flash-lite` | Default model for OpenCode |
| `CLAUDE_CODE_MODEL` | Unset, so `anthropic/claude-sonnet-4-6` | Default model for Claude Code |
| `CODEX_MODEL` | Unset, so `openai/gpt-5.3-codex` | Default model for Codex |
| `GROK_MODEL` | Unset, so `xai/grok-4.6` | Default model for Grok, with medium reasoning effort |
| `PI_MODEL` | Unset, so `anthropic/claude-sonnet-4-6` | Default model for Pi |
| `BUILTIN_MODEL` | Unset, so `deepseek/deepseek-chat` | Default model for the Shiba agent |
| `TTS_PROVIDER` | `cloudflare` | Makes speech with Workers AI. Empty or `none` turns it off |

Put provider keys in your AI Gateway (BYOK), not in the repository, a log or a task. The sandbox gets placeholder keys.

### Roles

`ROLE_MODEL_MAP` chooses a coding tool and a model for each role. A role in this map wins over the defaults above. The map has these defaults:

| Role | Coding tool | Model |
| --- | --- | --- |
| `orchestrator` | `codex-subscription` | `openai-subscription/gpt-6.2-sol` |
| `explorer`, `fixer`, `reviewer`, `designer` | `opencode` | `google/gemini-3.5-flash-lite` |

The orchestrator role needs a connected ChatGPT plan. If you do not have one, change that entry:

```json
{"orchestrator":{"harness":"opencode","model":"google/gemini-3.5-flash-lite"}}
```

A role that is not in the map uses `ROLE_MODEL__ORCHESTRATOR`, `ROLE_MODEL__EXPLORER`, `ROLE_MODEL__FIXER`, `ROLE_MODEL__REVIEWER` or `ROLE_MODEL__DESIGNER`. The value is `harness/model`, or only the harness. These are unset by default.

### Coding tools

The sandbox image includes OpenCode, Claude Code, Codex, Grok, Pi, Gemini CLI and Cursor CLI. A tool in the image does not mean that your account can use it. Run one small task with each tool that you plan to use.

See the pages for [OpenCode](/docs/agents/opencode/), [Claude Code](/docs/agents/claude-code/), [Codex](/docs/agents/codex/) and the [Shiba agent](/docs/agents/shiba-agent/).

## Plans and subscriptions

A person can connect their own plan so that Shiba does not use your provider keys. Read the terms of the provider first. [Model authentication](/docs/model-auth/) explains each option.

`MODEL_CREDENTIAL_KEY` encrypts these sign-ins. It is a secret, it is unset by default, and it must have exactly 64 hex characters.

| Setting | Default | What it does |
| --- | --- | --- |
| `SHIBA_CODEX_SUBSCRIPTION` | `1` | ChatGPT plans. `0` turns them off |
| `CODEX_SUBSCRIPTION_MODEL` | Unset, so `openai-subscription/gpt-5.3-codex` | Model for ChatGPT plans |
| `SHIBA_CURSOR_SUBSCRIPTION` | `0` | Cursor plans |
| `CURSOR_SUBSCRIPTION_MODEL` | Unset, so `cursor-subscription/auto` | Model for Cursor plans |
| `SHIBA_ANTIGRAVITY_SUBSCRIPTION` | `0` | Google Antigravity plans. Read the security warning below |
| `ANTIGRAVITY_SUBSCRIPTION_MODEL` | Unset, so `google-subscription/gemini-3-pro` | Model for Antigravity plans |
| `SHIBA_CLAUDE_SUBSCRIPTION` | `0` | Claude plans. Deprecated, see below |
| `CLAUDE_SUBSCRIPTION_MODEL` | Unset, so `anthropic-subscription/claude-sonnet-4-6` | Model for Claude plans |
| `SHIBA_CODEX_DEVICE_AUTH` | `0` | A second ChatGPT sign-in method. Not verified |
| `SHIBA_SINGLE_USER` | Unset | `1` lets the whole installation use one `CODEX_SUBSCRIPTION_AUTH_JSON` secret. Old method |

### ChatGPT plans

1. Set `MODEL_CREDENTIAL_KEY` and keep `SHIBA_CODEX_SUBSCRIPTION` at `1`.
2. Each person opens **Settings → Models** and starts **Sign in with ChatGPT**.
3. After the sign-in, they paste the final `127.0.0.1` address back into Shiba.

The sandbox gets `ACCESS_TOKEN=shiba-egress-placeholder`, not a real token. The Worker adds the real token to each request for the person who started the task. It also renews the token. No `auth.json` file enters the sandbox.

Do not set `SHIBA_CODEX_DEVICE_AUTH=1` for normal use. That method needs a storage volume for each person. Shiba does not prove that the volume exists.

### Claude plans

Keep `SHIBA_CLAUDE_SUBSCRIPTION` at `0`. Anthropic does not permit other apps to collect or pass on Claude.ai subscription tokens. See the [Anthropic terms](https://code.claude.com/docs/en/legal-and-compliance). Use an API key, or [connect your own computer](/docs/remote-access/) where Claude Code is already signed in. The `claude-login` option is not available in the cloud.

### Cursor plans

1. Set `SHIBA_CURSOR_SUBSCRIPTION` to `1`.
2. Create a Cursor Agent API key in your Cursor settings.
3. Save it as the `CURSOR_SUBSCRIPTION_TOKEN` secret. For a named account, use `CURSOR_SUBSCRIPTION_TOKEN_<ACCOUNT>`.
4. Send `POST` requests to `/api/auth/cursor-subscription/begin` and then `/verify`.

The key stays outside the sandbox. The Worker adds it only to requests for `api2.cursor.sh` and `repo2.cursor.sh`. To sign out, send a `POST` request to `/clear`. This stops the running Cursor tasks.

### Antigravity plans

> **The sandbox holds the Google sign-in.** Antigravity saves its sign-in tokens in a file inside the container. Code from the repository can read that file. Do not turn on this option for a repository that you do not trust.

1. Set `SHIBA_ANTIGRAVITY_SUBSCRIPTION` to `1`.
2. Send a `POST` request to `/api/auth/antigravity-subscription/begin`. The answer has a Google sign-in address.
3. Sign in. The browser then shows an error on a `http://127.0.0.1` address. This is expected.
4. Send that full address to `/api/antigravity/callback` as `{"url": "<address>"}`.
5. Send a `POST` request to `/api/auth/antigravity-subscription/verify`.

To use a named account, add `"account": "<name>"` to each request. Send `/clear` to delete the sign-in. A task cannot renew an expired token, so you must sign in again.

## Tasks, limits and cost

| Setting | Default | What it does |
| --- | --- | --- |
| `RUNTIME` | `sandbox` | Where tasks run. `sandbox` is Cloudflare Containers |
| `INSTANCE_TYPE` | `standard-3` | Container size. The image does not fit in a smaller size |
| `SHIBA_ELEVATED_CONCURRENCY` | Unset | `1` raises the limit from five active tasks to ten |
| `SHIBA_DAILY_CONTAINER_BUDGET_USD` | Unset | Stops new tasks when the reported cost for the UTC day reaches this amount. It is not a limit on your invoice |
| `SHIBA_HOSTED_PROVIDER_KILL_SWITCH` | `0` | `1` stops AI Gateway calls that the installation pays for. It does not stop all Workers AI use |
| `SHIBA_CLIENT_MODEL_KEYS_ONLY` | `0` | `1` refuses model calls that the installation pays for. People then use their own keys or plans |
| `AUTOMATIONS_ENABLED` | Unset, so on | `0` stops all automations |
| `MEMORY_ENABLED` | Unset, so on | `0` stops Shiba from saving what it learns from tasks |
| `FILES_MAX_UPLOAD_BYTES` | Unset, so 50 MB | Largest file that a person can upload |

See [Runtime costs and limits](/docs/runtime-limits/) and [Costs](/docs/costs/).

## Tasks on your own computer

| Setting | Default | What it does |
| --- | --- | --- |
| `SHIBA_LOCAL_RUNTIME` | Unset | `1` lets the dashboard send approved tasks to a connected computer |
| `PAIRING_SECRET` | Unset, secret | Signs the codes that connect a computer |
| `LOCAL_ADAPTER_TOKEN` | Unset, secret | One shared token for all connected computers. Older method |

Each task still needs an approval. Only the dashboard can send a task to a computer. Slack, email, MCP and automations cannot. OpenCode, Claude Code and Codex can run there.

The computer uses its own sign-ins, and these never go to the Worker. If the computer stops during a task, Shiba releases that task after 45 minutes.

To connect a computer, use the steps in [Computer setup](/docs/remote-access-setup/). To use the shared token instead, run this from a copy of the repository with Node.js 22.23.4+:

```sh
export SHIBA_WORKER_URL=https://<your-host>
export LOCAL_ADAPTER_TOKEN=<your-token>
node scripts/shiba-local-daemon.ts
```

## Optional features

These features are off until you turn them on. Set `1` to turn one on.

| Setting | What it turns on |
| --- | --- |
| `SHIBA_CHECKINS` | [Check-ins](/docs/check-ins/) and the weekly digest |
| `SHIBA_ROUTINE_DELIVERY` | Reports from [routines](/docs/routines-and-reminders/) in Slack, Teams or email |
| `SHIBA_CONVERSATION_REMINDERS` | [Reminders](/docs/routines-and-reminders/) in a conversation |
| `SHIBA_CHAT_COMMANDS` | [Chat commands](/docs/chat-commands/) such as `!stop` |
| `SHIBA_CONNECT_FROM_CHAT` | A one-time link in chat when a task needs an app account |
| `SHIBA_HOSTED_PAGES` | [Hosted pages](/docs/hosted-pages/) |
| `SHIBA_CUSTOM_API` | [Custom APIs](/docs/custom-apis/) |
| `SHIBA_SKILLS_MARKETPLACE` | A remote catalog for the [skills marketplace](/docs/skills-marketplace/). Also set `SHIBA_SKILLS_CATALOG_URL` |
| `SHIBA_USAGE_ALERTS` | [Cost alerts](/docs/costs/) at 70% and 90% |
| `SHIBA_COMPANY_BRAIN` | Dated facts from workspace files, notes and synced chat rooms. Uses Workers AI |
| `SHIBA_VIDEO_GENERATION` | [Video generation](/docs/media-generation/) |
| `SHIBA_SSO_ENABLED` | [Single sign-on](/docs/single-sign-on/) |
| `SHIBA_TELEGRAM_FREE_TEXT` | Tasks from plain text in [Telegram](/docs/telegram-setup/) |
| `SHIBA_TEAMS_FILE_UPLOAD`, `SHIBA_TEAMS_GRAPH_HISTORY` | Files and message history in [Teams](/docs/teams-setup/) |
| `SHIBA_EMAIL_ATTACHMENTS` | Attachments on approved [email](/docs/email/) |

`SHIBA_CHANNEL_OUTPUT_DELIVERY` is on by default. It sends result files back to the chat where the task started. Set `0` to turn it off.

`apps/backend/src/config/flags.ts` describes every `SHIBA_*` setting.

## Apps and callbacks

All of these are unset by default. A missing value keeps that app off.

| Setting | What it does |
| --- | --- |
| `GITHUB_TOKEN` | Clones private repositories and opens pull requests. Public repositories without a pull request do not need it. See [GitHub setup](/docs/github-setup/) |
| `GITHUB_WEBHOOK_SECRET` | Verifies GitHub webhooks for automations |
| `GITHUB_PROJECT_TOKEN`, `GITHUB_PROJECT_NUMBER` | Add new pull requests to a GitHub project board and move them to **In review**. The token needs the `project` scope |
| `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` | Connect your Slack app. See [Slack setup](/docs/slack-setup/) |
| `SLACK_APPROVERS` | Slack user IDs that can approve. Unset means nobody can approve from Slack |
| `SLACK_CHANNEL_REPOS` | A JSON map from Slack channel to repository |
| `TRIGGER_TOKEN` | Token for `POST /api/trigger`, for example from Apple Shortcuts. See [HTTP triggers](/docs/triggers/) |
| `TYPESAFE_API_KEY` | Checks automation conditions with TypeSafe. Without it, Shiba uses Workers AI |
| `COMPOSIO_API_KEY` | Connects apps through Composio. See [Integrations setup](/docs/integrations-setup/) |
| `WEB_SEARCH_API_KEY`, `WEB_SEARCH_PROVIDER` | Web search. The provider is `tavily` (default), `exa` or `brave` |
| `AGENT_MAILBOX` | The mailbox that employees read for sign-in codes. Without it, Shiba uses `dev@tryshiba.dev`, so set your own address |

The setup status page shows that a value is present. It does not prove that the app works.

For the other chat apps, see [Teams](/docs/teams-setup/), [Discord](/docs/discord-setup/), [Telegram](/docs/telegram-setup/) and [Email](/docs/email/).

## Optional monitoring

Shiba sends nothing to a monitoring service until you turn one on **and** set its address. Each service works alone.

| Setting | Default | What it does |
| --- | --- | --- |
| `SHIBA_ERROR_REPORTING` | `none` | `sentry` reports errors and failed tasks |
| `SENTRY_DSN` | Unset, secret | Your Sentry DSN, with `https://` and the project number |
| `SHIBA_ANALYTICS` | `none` | `posthog` counts dashboard visits and task results |
| `POSTHOG_HOST` | Empty | Your PostHog address, with `https://` |
| `POSTHOG_API_KEY` | Unset, secret | Your PostHog project key, not a personal API key |
| `SHIBA_OPEN_TELEMETRY` | `0` | `1` exports metrics and task traces with OTLP over HTTP |
| `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | Empty | The full metrics address, with `/v1/metrics` |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Empty | The full traces address, with `/v1/traces`. Langfuse uses `/api/public/otel/v1/traces` |
| `OTEL_EXPORTER_OTLP_HEADERS` | Unset, secret | URL-encoded headers, separated by commas, such as `Authorization=Bearer%20your-token` |

Shiba accepts only `https://` addresses. An OTLP or PostHog address cannot contain a query string or a password. If an address is not valid, Shiba sends nothing.

### What Shiba sends

| Service | Data |
| --- | --- |
| Sentry | The event name, the time, the Worker version, the error type and a fixed description |
| PostHog | The event name, the time, the Worker version and a new random ID for each event |
| OTLP metrics | Counts of the same events, in the `shiba.lifecycle.events` metric |
| OTLP traces | Task and approval IDs, hashes, status, model and tool names, token counts and times |

Shiba does **not** send prompts, code, diffs, logs, file paths or repository names. It does not send email addresses, cookies or request headers. Sentry does not get the error message or the stack. PostHog cannot follow one person across events.

The browser never gets a monitoring address or key. Dashboard visits are not counted when the browser asks not to be tracked. Error counts continue.

Monitoring never stops a task. Each send has a two-second limit and no second try, so some events can be lost.

## Related

- [Self-host Shiba](/docs/self-hosting/)
- [Model authentication](/docs/model-auth/)
- [Runtime costs and limits](/docs/runtime-limits/)
- [Security and privacy](/docs/security/)
