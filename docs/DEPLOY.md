# Worker deploy runbook

The maintained Worker entry is `node scripts/deploy.ts --stage=prod|dogfood|pr-<number>`. Alchemy is primary; `prod` maps to the existing `live` state to avoid creating a second production stack. Use `--plan` before a deploy; `--destroy` requires an explicit stage.

The following files describe the same Worker surface:

| File | Role |
| --- | --- |
| **`apps/backend/wrangler.jsonc`** | **Source of truth** — bindings, vars, Durable Object migrations, container image settings, routes, crons, and pinned resource IDs (KV, D1, R2, Vectorize). Wrangler is Cloudflare’s native config format and the **rollback** path; every static drift check compares against this file. |
| **`alchemy.run.ts`** | **Deploy orchestrator** — provisions or adopts the same stack via `pnpm deploy:alchemy`, manages optional Cloudflare Access apps, and binds deploy-time secrets from root `.env`. Must mirror `wrangler.jsonc`; never edit bindings here without updating wrangler first. |
| **`apps/backend/worker-secrets.json`** | **Secret binding manifest** — canonical list of Worker secret names. Alchemy `secrets([...])` must match exactly; wrangler operators use the same names with `wrangler secret put`. |

**CI gate:** `node scripts/check-alchemy-drift.ts` (also `pnpm check:deploy`) fails on binding, var, container, queue-consumer, or secret-list drift. `node scripts/check-env-types.ts` keeps `apps/backend/src/env.ts` aligned with wrangler.

**Workers Logs are on in every Wrangler config** (`observability`). Read application logs and errors in the Cloudflare dashboard, under the Worker, Observability. Keep `redact_query_string` on: OAuth callbacks and search requests carry codes and user text in the query string. Automatic invocation logs are off because public share links carry bearer credentials in URL paths, and Cloudflare's path redaction is heuristic. Do not log complete request URLs or share tokens.

**Production deploys run automatically on pushes to `main`** through `deploy-worker.yml`. Docs-, marketing- and Markdown-only changes go through the separate Pages workflow. Real deploys replace the live or dogfood Worker with `scripts/deploy.ts --wrangler`; manual `plan` runs remain read-only dry runs. Dogfood deploys first apply the append-only D1 history with `scripts/apply-remote-d1-migrations.ts`. Live deploys do this only when the repository variable `SHIBA_LIVE_D1_MIGRATIONS` is `1`. Many live migrations were applied by hand, so the live `d1_migrations` history is incomplete and Wrangler would replay them. An owner first records every applied file in that table and then sets the variable. Until then, an owner applies each new live migration by hand before the deploy that needs it. The `cloudflare-production` GitHub Environment is restricted to `main` and supplies the account ID and deploy token. Wrangler preserves existing Worker secrets and undeclared vars with `keep_vars`. Set production secrets with `wrangler secret put`.

**Dogfood deploys and any other production deploy require an owner's explicit action**, on a trusted Mac or through the manual `deploy-worker.yml` run button. The manual workflow can select `plan` to build the dashboard and run a Wrangler dry run, or accept a digest-pinned sandbox image from the same Cloudflare account. Without an override, dogfood uses its pinned image, and production uses the image whose tag is the hash of the Dockerfile and the scripts it copies. The workflow builds and pushes that image only when the tag is missing, so most merges deploy only the Worker. When you add a `COPY` source to `apps/backend/Dockerfile`, add it to the `hashFiles` list in `deploy-worker.yml` too. To refresh the unpinned packages in the image, change the Dockerfile. Cloud agents must not invoke deploys, remote migrations, or secret writes without owner approval. The automated preview workflow below may mutate only its isolated PR stack. Alchemy replaces the Worker secret set, so never use production application secrets for previews.

---

## PR preview wiring

The checked-in preview workflow uses the `preview:deploy` label on same-repository PRs, updates on new heads while that label remains, and destroys the stage on close or merge. Keep the label until the PR closes: without it, the close does not destroy the stage. Applying that label authorizes subsequent same-repository heads to run with the preview deployment credentials; review the PR before opting in. Forks never enter the credential-bearing job. The old `preview:update-existing` label no longer deploys.

The guard runs from the PR's own checkout: it is a tripwire against mistakes, not a defense against a malicious same-repository writer. The real boundaries must be a Cloudflare token scoped **only to a separate preview account**, and a GitHub Environment named `preview` with required reviewers attached to the deploy job. That Environment attachment is recommended but deliberately **not configured or verified** in this workflow change. The `preview:deploy` label persists across pushes, so new commits deploy without a fresh label; do not treat it as per-commit approval.

Set repository variable `SHIBA_PREVIEW_ACCOUNT_ID` to the preview-only account ID. Required secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `WORKERS_SUBDOMAIN`, `PREVIEW_BETTER_AUTH_SECRET` (32+ characters), and `PREVIEW_BETTER_AUTH_OWNER_EMAIL`. Optional preview-only signing secrets: `PREVIEW_INTERNAL_SIGNING_KEY`, `PREVIEW_ARTIFACT_SIGNING_KEY`. Never reuse production application credentials. The API token needs the resource read/write scopes used by Alchemy and access to the pre-existing remote state backend for state reads/writes; missing bootstrap fails rather than creating one.

Every preview store, queue, workflow and container name ends in `-pr-<number>`. `dispatchQueueBatch` removes that ending to find a queue's handler. D1 migrations run only on the preview database; no production export or clone is used. Previews have no cron, Slack credentials or email binding and at most one container. Unknown bindings, unproven ownership, partial state and replacements require manual review, not automatic repair. Existing incident-repaired PR 188 resources may therefore refuse this full-stack path.

`ephemeral-stack.ts` now supports only its historical `--dry-run` diagnostics; its shared-binding apply path is retired. The Wrangler emergency engine remains behind `scripts/deploy.ts --stage=prod|dogfood --wrangler`, never for PR previews. Existing Wrangler configs stay as binding sources and rollback inputs until live adoption is verified.

## Prerequisites

- Node.js **22.23.4+**, **pnpm 12+**
- **Workers Paid** (Containers + Durable Objects)
- **Docker** (or OrbStack) for Sandbox image build unless `SANDBOX_IMAGE` points at a pre-pushed `registry.cloudflare.com/...` ref
- Cloudflare account with Workers, DO, Containers, Workers AI, KV, R2, D1, Vectorize enabled
- `npx wrangler login` **or** `CLOUDFLARE_API_TOKEN`; Alchemy additionally requires an explicit `CLOUDFLARE_ACCOUNT_ID` in the deploy environment
- Verify that account owns the intended custom domain, workers.dev subdomain, existing resource IDs and container image. Preflight checks account syntax and image-account agreement; it cannot prove remote ownership. Checked-in resource IDs and domain describe one installation and must be reviewed before using another account.

---

## Sandbox container sizing and image workflow credentials

The run sandbox defaults to **`INSTANCE_TYPE=standard-3`** (2 vCPU, 8 GiB memory, 16 GB disk). On 2026-12-02 the pinned amd64 image measured about **12.6 GB unpacked across image layers**; `standard-1` (8 GB) cannot unpack it and `standard-2` (12 GB) is still too small. The sizing regression in `apps/backend/test/deploy-config-wiring.test.ts` keeps the configured instance disk aligned with `SANDBOX_RESOURCES` and requires at least **2 GB of image-size headroom** before runtime writes such as the repository clone, package installation, caches, and scratch files. Recheck the image's unpacked size when changing `apps/backend/Dockerfile`; do not assume compressed registry size is the disk requirement. The separate shared human desktop contract remains fixed at `standard-1` because it uses the separate computer image and contract.

`.github/workflows/build-sandbox-image.yml` builds and pushes the dogfood sandbox image. Its `CLOUDFLARE_API_TOKEN` Actions secret must be a Cloudflare API token scoped to the target account with **Account → Containers → Edit** (API permission group `Workers Containers Write`). **Containers Read is insufficient** because the workflow generates push credentials and pushes to `registry.cloudflare.com`. `CLOUDFLARE_ACCOUNT_ID` must name the same account. No zone permission is required. **User → User Details → Read** is optional; without it Wrangler prints a diagnostic about being unable to retrieve the user email, but the build can still push. The workflow preflights the Containers metadata endpoint and generation of a one-minute push credential before the multi-gigabyte build, discarding the credential response without logging it.

The live production Sandbox Durable Object namespace is already attached to the Container application named **`shiba-ai-coworker-sandbox-do`**. Wrangler and Alchemy both require the configured application name to match that attachment before adopting or updating it; do not rename the production container entry without replacing or adopting the existing namespace attachment.

---

## Pre-deploy gate (every release)

From the repository root:

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm lint:imports && pnpm test && pnpm build && pnpm test:built
pnpm check:ci
pnpm env:load && pnpm env:scan
pnpm check:deploy
```

Optional local packaging check (needs Docker, **no upload**):

```sh
npx wrangler deploy --dry-run --config apps/backend/wrangler.jsonc
```

---

## Voice synthesis configuration

`POST /api/voice/speak` uses the existing Workers AI binding and the existing
`FILES` R2 bucket. No new binding or migration is required. The checked-in
deployment enables the Workers AI adapter with `TTS_PROVIDER=cloudflare`; set
empty or `none` to disable it. Generated MP3 objects are cached under
`voice-tts/<sha256>.mp3`, where the digest covers exactly the input text and
effective voice id. Unknown provider values fail closed instead of silently
selecting a provider.

## Staging Worker first (recommended)

Use an isolated Alchemy stage so live hostnames and stores are never touched.

1. Use the explicit `dogfood` stage; the maintained entry rejects arbitrary stage names.
2. Export stage and deploy:

   ```sh
   pnpm env:load
   node scripts/deploy.ts --stage=dogfood --plan
   node scripts/deploy.ts --stage=dogfood
   ```

   The entry sets `$ALCHEMY_STAGE` before loading Alchemy, so resource names and the state stage agree.

3. Staging gets **suffixed** worker, container, and datastore names and **workers.dev** enabled with version preview URLs disabled. Set `WORKERS_SUBDOMAIN` to the target account's subdomain. `WORKER_HOSTNAME` and `BETTER_AUTH_URL` derive from that stage's workers.dev origin; remove inherited production overrides or set them to that exact host/origin. Staging never attaches the live custom domain.
4. Every public stage requires authentication: `ACCESS_EMAILS` creates managed Access at the stage's actual hostname, including staging. Alternatively, unset `ACCESS_EMAILS` and set a >=32-character `BETTER_AUTH_SECRET` plus `BETTER_AUTH_BOOTSTRAP_TOKEN`. The deploy check also accepts `BETTER_AUTH_OWNER_EMAIL` alone, but then nobody can create the first account. Use stage-specific secrets. Runtime session/authentication behavior is unchanged. Do not export `ACCESS_AUD`; it derives from the managed application. `REQUIRE_ACCESS` may only be `1` with managed Access and cannot override the binding.
5. Smoke on the printed URL: `/app/`, `/api/setup/status` (JSON, not SPA HTML).
6. When satisfied, deploy with `--stage=prod`, live credentials, and `WORKER_HOSTNAME` explicitly matching the checked-in custom domain. `prod` aliases `live`; `dogfood` and `pr-<number>` always use suffixed resources.

---

## Live deploy (Alchemy primary)

1. Copy and fill secrets (never commit):

   ```sh
   cp .env.example .env
   # Edit: CLOUDFLARE_*, WORKER_HOSTNAME, ACCESS_EMAILS or built-in auth, integration secrets
   pnpm env:load
   ```

2. **Secret semantics (one-way per environment):** Alchemy deploy **replaces** the Worker secret binding set with whatever is present in `.env` for names listed in `worker-secrets.json`. A value set only via `wrangler secret put` but missing from `.env` is **removed** on the next Alchemy deploy. Pick one store per stage: **`.env` for Alchemy**, or **wrangler-only** secrets if you never run `deploy:alchemy` on that worker name.

3. Build and deploy:

   ```sh
   pnpm build
   pnpm deploy:alchemy
   ```

4. **D1 migrations (remote)** — self-hosted bootstrap (`SHIBA_SELF_HOST=1`) lets Alchemy adopt/apply the append-only migration history during the deploy. For a wrangler-only rollback install, or if migrations must be finished manually, use the account-local helper; it resolves the operator's database id instead of trusting the checked-in upstream id:

   ```sh
   node scripts/apply-remote-d1-migrations.ts
   ```

5. Verify: Access login (if configured), `/internal/health`, `/api/setup/status`, throwaway task with publishing disabled.

6. **Vector metadata indexes:** the Worker does not wait for the metadata indexes of `shiba-context`. Alchemy waits only for what a Worker binding names, and that is the vector index. A vector written before its metadata index never matches a search. If a metadata index failed or came late, deploy again and clear the marks. The `context.vectors` job then embeds all text again:

   ```sh
   npx wrangler d1 execute shiba-audit --remote --config apps/backend/wrangler.jsonc \
     --command "UPDATE knowledge_chunks SET vector_state=NULL; UPDATE brain_vectors SET vector_state=NULL"
   ```

### First self-hosted install: lock-first sequence

`pnpm run bootstrap` is the one-command operator path. It patches `.env` without rewriting comments or unchanged values, mints missing operational secrets locally, and loads the saved file with dotenv semantics for the deploy child while process environment stays authoritative. It uses the resumable lock-first sequence only when the operator explicitly types the selected hostname or `.shiba/selfhost-install.json` has an incomplete install for that live host:

1. `SHIBA_DEPLOY_PHASE=locked` uploads `apps/backend/src/installer-lock.ts`, a Worker that re-exports the production Durable Object/workflow classes but refuses every route except thin `/internal/health` liveness. On a new install the queues have no consumer until step 3, so jobs wait there. On an existing install the locked Worker puts each job back for ten minutes, so jobs survive the locked phases.
2. `SHIBA_DEPLOY_PHASE=access` keeps that locked Worker live while Alchemy creates/updates the managed Access application and exact machine-caller bypass destinations, including the self-authenticating Slack sync and Teams notification ingress paths.
3. `SHIBA_DEPLOY_PHASE=open` uploads the real `src/index.ts` Worker with the managed Access AUD. The production ingress verifies `Cf-Access-Jwt-Assertion` in-Worker before trusting identity headers. Because bootstrap sets `SHIBA_SELF_HOST=1`, Alchemy also adopts/applies the append-only D1 migration history with the same deploy credential.
4. The deploy verifies `https://<WORKER_HOSTNAME>/internal/health` and records the wake step in `.shiba/selfhost-install.json` (gitignored, metadata only). A failed bootstrap resumes at the first incomplete phase; a verified install uses the normal open deploy for later upgrades.

Never run the lock-first sequence against the upstream production custom domain. `scripts/deploy.ts --lock-first` requires `SHIBA_SELF_HOST=1`, the live stage, `WORKER_HOSTNAME`, and `ACCESS_EMAILS`; it refuses `app.tryshiba.dev`, preview/destroy/plan operations, and inherited manual `SHIBA_DEPLOY_PHASE` values.

### Browser-driven installer Worker boundary

`apps/installer` contains a standalone Deploy-to-Cloudflare installer Worker vertical slice with OAuth/PKCE, encrypted session token storage, digest-pinned artifact loading, lock-first upload ordering, Access setup, publish, wake, resume, and fail-closed manual prerequisites. It is **not** the default self-host path and is not a replacement for Alchemy bootstrap: the current full Shiba backend requires capabilities that the raw API installer explicitly refuses to fake (containers, static assets, workflows, secrets, and D1 migration execution). Its artifact schema is also not yet produced by the repository build. Operators evaluating that lane must read `apps/installer/README.md` and treat absent artifact/capability support as a block, not as permission to paste owner credentials into a browser.

### Required / optional secrets

Every name in `apps/backend/worker-secrets.json` may be bound; only configure what you use. Minimum for a coding + PR install is typically:

| Secret | Purpose |
| --- | --- |
| `GITHUB_TOKEN` | Worker-side git/PR operations |
| `AI_GATEWAY_TOKEN` | Only if your AI Gateway requires auth |
| `DASHBOARD_APPROVERS` | Emails allowed to resolve shared approvals |
| `BETTER_AUTH_SECRET` | Required for built-in dashboard sign-in when managed Access is absent; >=32 characters |
| `BETTER_AUTH_BOOTSTRAP_TOKEN` / `BETTER_AUTH_OWNER_EMAIL` | At least one required alongside built-in auth on a public stage |
| `ACCESS_AUD` | Derived automatically from the stage's managed Access app; manual configuration is for the wrangler-only path |

Shiba Cloud deployments that bill customers set `SHIBA_CLIENT_MODEL_KEYS_ONLY=1`. Runs and sandbox egress then use only the customer's model access, and team model turns and the router classifier are turned off. Workers AI features inside the Worker, such as voice transcription and search embeddings, still run on the deployment's account. They also set the Stripe secrets and the three plan price ids. The [costs guide](https://tryshiba.dev/docs/costs/) explains both settings and the Stripe webhook events.

Provider model keys belong in **AI Gateway BYOK**, not Worker secrets. Full operator tables: [Self-hosting](https://tryshiba.dev/docs/self-hosting/) and `apps/backend/.dev.vars.example`.

### Binding and secret inventory (names only)

All declared infrastructure bindings must be available for deployment even when the feature using them is idle. Secrets remain optional unless their feature/authentication lane is selected. `apps/backend/worker-secrets.json` remains the canonical secret-name list; no values belong in this inventory.

| Category | Binding names |
| --- | --- |
| Core state and sandbox | `WorkOrchestrator`, `OpenCodeAgent`, `Sandbox`, `Automations`, `Mailbox`, `EmailDirectory`, `Memory`, `Waitlist`, `ModelConfig`, `LocalDispatch`, `ChatGptAuth`, `UserProviderOAuth` |
| Assets and compute | `ASSETS`, `AI`, `LOADER`, `BROWSER` |
| Storage and limits | `AGENT_TOKENS`, `AGENT_AUDIT`, `ATTACHMENTS`, `MEMORY_VECTORS`, `CONTEXT_VECTORS`, `MCP_RATE_LIMIT` |
| Email transport | `SEND_EMAIL` |

| Feature/lane | Secret names |
| --- | --- |
| Built-in dashboard authentication | `BETTER_AUTH_SECRET`, `BETTER_AUTH_BOOTSTRAP_TOKEN`, `BETTER_AUTH_OWNER_EMAIL` |
| GitHub operations (token or App credentials); webhook verification | `GITHUB_TOKEN`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_REPO_INSTALLATIONS`, `GITHUB_WEBHOOK_SECRET` |
| Shared approval authorization | `DASHBOARD_APPROVERS` |
| Gateway/model and provider connections | `AI_GATEWAY_TOKEN`, `MODEL_CREDENTIAL_KEY`, `TYPESAFE_API_KEY`, `GOOGLE_ANTIGRAVITY_CLIENT_SECRET` |
| Deployment subscription lanes | `CLAUDE_SUBSCRIPTION_TOKEN`, `CODEX_SUBSCRIPTION_AUTH_JSON`, `CURSOR_SUBSCRIPTION_TOKEN` |
| Local runtime/pairing/internal identity | `LOCAL_ADAPTER_TOKEN`, `PAIRING_SECRET`, `INTERNAL_SIGNING_KEY` |
| Slack | `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`, `SLACK_APPROVERS`, `SLACK_CHANNEL_REPOS` |

Slack notification endpoints (`/api/v1/notifications/endpoints`) post through the deployment bot, so registration verifies the registrant's Slack membership first: the bot token needs `users:read.email` (resolve the registrant's email), `channels:read` and `groups:read` (channel membership), `im:read` (DM ownership), and `chat:write` (delivery). Registration fails closed when any scope is missing.
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` |
| Discord guild installation | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_APPROVERS`, `DASHBOARD_APPROVERS`; optional `DISCORD_CHANNEL_REPOS`, `DISCORD_AGENT_HARNESS`, `DISCORD_OAUTH_REDIRECT_URI` |
| Linear | `LINEAR_WEBHOOK_SECRET`, `LINEAR_API_KEY`, `LINEAR_OAUTH_ACCESS_TOKEN`, `LINEAR_DEFAULT_REPO_URL` |
| Gmail | `GMAIL_CLIENT_SECRET`, `GMAIL_TOKEN_KEY` |
| Automation triggers | `TRIGGER_TOKEN` |

Per-account subscription suffix secrets and per-MCP credential secrets are runtime-resolved names outside the base manifest. Provision them only for enabled connections. `SANDBOX_IMAGE`, when supplied, must use `registry.cloudflare.com/<CLOUDFLARE_ACCOUNT_ID>/...`; cross-account image overrides fail preflight.

### Connect a Discord server

1. Create a Discord application with a bot and enable **Guild Install** and **Requires OAuth2 Code Grant**. Register `https://<app-host>/api/discord/installations/callback` under OAuth2 → Redirects. Only set `DISCORD_OAUTH_REDIRECT_URI` if you want to configure that value explicitly; it must use the dashboard origin.
2. Bind the application's ID, OAuth client secret, Ed25519 public key, and bot token to the Worker. Set **Interactions Endpoint URL** to `https://<app-host>/api/discord/interactions` after binding the public key. If you use Cloudflare Access, let Discord reach that exact interaction path without dashboard login; the Worker verifies every POST's Discord signature. Keep dashboard and OAuth management routes protected.
3. Put the deployment operator's dashboard identity in `DASHBOARD_APPROVERS` and the Discord approvers' numeric user IDs in `DISCORD_APPROVERS`. In the operator's personal dashboard, open **Integrations → Chat & approval channels → Discord → Connect a server** and authorize a server you can manage. The bot needs View Channel, Send Messages, Read Message History, and Send Messages in Threads in the channels you use. The bot receives addressed mentions without the privileged Message Content intent.
4. Use `/shiba` or mention the bot in a server channel or thread. Include a GitHub repository URL or configure `DISCORD_CHANNEL_REPOS` for that channel or thread ID. A listed approver must decide the card before a run starts. Disconnect stops new Discord work, and reconnect reruns the install. Existing approved runs are not cancelled by disconnecting.

---

## Rollback (wrangler only)

When Alchemy is broken or you need an emergency script-only deploy:

```sh
pnpm build
# Secrets: repeat for each name in apps/backend/worker-secrets.json you use
npx wrangler secret put GITHUB_TOKEN --config apps/backend/wrangler.jsonc
# ...
node scripts/apply-remote-d1-migrations.ts
node scripts/deploy.ts --stage=prod --wrangler
```

Wrangler keeps **undeclared** existing secrets (`keepSecrets`); it does **not** create Access applications — configure Access manually before exposing a public hostname. After changing `wrangler.jsonc` bindings, update `alchemy.run.ts` and run `pnpm check:deploy` before the next Alchemy release.

---

## Sandbox SDK 1.0 — one-way door

Production today pins **`@cloudflare/sandbox@0.12.9`** behind `apps/backend/src/sandbox/interface.ts` (`SandboxOps`). A future **Sandbox SDK 1.0** upgrade is a **container image + adapter** change, not a Worker binding rename:

- Rebuild and push the Sandbox Docker image (`apps/backend/Dockerfile`).
- Swap the factory behind `SandboxOps` / `acquireSandboxOps` (see comments in `sandbox/interface.ts` and `preview/port-gateway.ts`).
- Run full backend tests and a live sandbox smoke on **staging** before live.

Do not flip SDK major versions in the same deploy as DO migration tag changes or binding edits; treat SDK migration as its own release with rollback via the previous image tag (`SANDBOX_IMAGE` or wrangler `containers[].image`).

---

## Durable Object migrations

Tags in `wrangler.jsonc` `migrations` are **append-only**. Never edit or remove a tag already applied in production. Alchemy emits provider tags for new classes; wrangler must list every tag the published script has ever carried (including `alchemy:v*` placeholders) so rollback deploys do not re-apply history.

Wrangler 4.140 has no `migrations list` subcommand. Read the tag the plan
intends to apply from `pnpm deploy:preview`, and the tag already on the script
from `GET /accounts/<account_id>/workers/services/<worker>`
(`default_environment.script.migration_tag`) or the current version's details
in the dashboard (Workers → the Worker → Deployments).

If that tag is missing from `wrangler.jsonc`, **stop before deploying**.
Wrangler only warns and then submits every configured migration step, which
fails on the first class that already exists. Reconcile the history and add the
missing tag; never edit an existing one. If the tag is present but not last,
wrangler applies only the entries after it.

### Renaming a Durable Object class

A class rename must ship as Cloudflare's `renamed_classes` migration, which
keeps the namespace and every object's storage. Any path that produces
`deleted_classes` plus a new class instead wipes the data. Each deploy path
expresses the rename differently:

| Path | How the rename is declared |
| --- | --- |
| `wrangler.jsonc` | Append a tag with `renamed_classes: [{ from, to }]`. Old tags keep the old name. |
| `alchemy.run.ts` | Keep the declaration's **logical id** (first argument) unchanged and change only `className`. Alchemy matches classes by logical id; a new id means delete + create. |
| `wrangler.dogfood.jsonc` (`exports`) | Keep the old export as `{ "state": "renamed", "renamed_to": "<New>" }` next to the new export. |

### `WorkOrchestrator` rename release gate (migration `v20`)

`CodingOrchestrator` was renamed to `WorkOrchestrator`, the binding to
`env.WorkOrchestrator`, and the agent URL to `/agents/work-orchestrator/`.
`/agents/coding-orchestrator/` stays as a routed alias for existing clients.

Each run's `OpenCodeAgent` sub-agent stores its parent class name. Finished runs
are safe: the next `subAgent()` call rewrites that path. A run still in progress
can wake on its own before its parent recovers it and fail to find the old
class. Release in this order:

1. Confirm the live script carries `alchemy:dos:` tags that map the logical id
   `CodingOrchestrator`
   (`GET /accounts/<account_id>/workers/scripts/<worker>/settings`, `tags`).
   Without them Alchemy falls back to matching by binding name, which changed,
   and would delete the class. If they are missing, **stop** and deploy with
   wrangler instead.
2. Deploy dogfood. Open a finished run and a room, and check that their history
   and approvals load. Start a new run and let it finish.
3. **Mandatory:** pause automations and wait until no runs are active (the
   operational inbox shows none queued or running). A run still in flight keeps
   recovery records that name `CodingOrchestrator`; after the rename they fail
   the root's ownership check on every alarm and the sub-agent cannot find its
   parent class.
4. Deploy prod. Check the deploy log's `durable object reconciliation` line
   lists `renamedClasses` and an empty `deletedClasses`.
5. Add the live `alchemy:v*` tag to `wrangler.jsonc` so a wrangler rollback does
   not re-apply `v20`.

Self-hosted operators get the same steps in the release notes: drain active runs
before updating.

---

## Related docs

- Release channels and the one-button release workflow: `docs/RELEASES.md`
- Copy-paste agent install prompts: `SETUP_PROMPT.md`
- Operator guide: `apps/web/src/content/docs/docs/self-hosting.md`
- Alchemy review notes: `docs/audits/ALCHEMY-REVIEW.md`
- Architecture: `ARCHITECTURE.md`

## Mobile API secrets

Mobile pairing uses `DEVICE_TOKEN_SECRET` when configured and falls back to the existing single-worker signing secrets. Web Push uses optional `WEBPUSH_VAPID_PUBLIC_KEY`/`WEBPUSH_VAPID_PRIVATE_KEY` for VAPID authority and RFC 8291 encrypted payloads when browser subscription keys are registered (legacy keyless subscriptions remain wake-only); authenticated clients can discover only the public VAPID key at `/api/v1/notifications/webpush-key`. `/api/v1` bypasses Cloudflare Access only because the Worker independently verifies its bearer/session credentials.
