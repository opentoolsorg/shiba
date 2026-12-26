<div align="center">

# Shiba AI employee workspace

**AI employees you own. They ask before they act.**
Self-host in your own Cloudflare account. Review the work and its run record.

<p>
<a href="https://tryshiba.dev/"><b>Website</b></a> ·
<a href="https://tryshiba.dev/docs/"><b>Docs</b></a> ·
<a href="https://app.tryshiba.dev/app/"><b>Dashboard</b></a> ·
<a href="https://tryshiba.dev/pricing/"><b>Pricing</b></a> ·
<a href="https://tryshiba.dev/docs/team-workspaces/"><b>For teams</b></a> ·
<a href="#quickstart"><b>Quickstart</b></a>
</p>

<sub>The workspace for your AI employees. Open source. Self-hosted. AGPL-3.0-only.</sub>

</div>

<br>

<div align="center">
<img src="docs/readme/workspace.webp" alt="Shiba group chat with people and AI employees. A client report task waits for approval, with Approve run and Reject run buttons" width="100%">
<sub>Example screen from <a href="https://tryshiba.dev/">tryshiba.dev</a>, with made-up names and numbers.</sub>
</div>

## What it is

Shiba is an open-source workspace for AI employees doing company work: engineering, design, marketing, research, operations, and revenue support.

Describe the outcome. Review the exact proposed input. Approve or reject it before execution. Shiba is designed to return durable output you can inspect: a code change, campaign draft, account brief, operating checklist, research table, or budget draft using figures you supply. Publication to GitHub, Slack, email, or another external system requires separate authority.

What works today: the dashboard, approval gate, run records, and chat channel adapters are implemented, and the approval gate is covered by repository tests. The interactive bootstrap script provisions and deploys the Worker in your Cloudflare account. Live end-to-end execution is still unverified. Read [Known limitations](#known-limitations) before you rely on it for important work.

## Quickstart

You need Node.js 22.23.4+, pnpm 12+, a Cloudflare Workers Paid plan, and a Docker engine (or a compatible pre-pushed sandbox image). Check the [self-hosting guide](https://tryshiba.dev/docs/self-hosting/) for required Cloudflare products and model-provider setup.

```sh
git clone https://github.com/opentoolsorg/shiba.git
cd shiba
pnpm install
pnpm run bootstrap --dry-run
pnpm run bootstrap
```

The dry run does not change your Cloudflare account. The interactive bootstrap signs in through Wrangler if needed, finds your account, `workers.dev` subdomain, and dashboard hostname, asks only for what it cannot find, and builds and deploys the Worker. Run `pnpm run bootstrap --advanced` to answer every question. Review the settings and expected costs before confirming. Install and deploy time depends on the machine, sandbox image, and Cloudflare provisioning. After deployment, follow the [installation checks](https://tryshiba.dev/docs/self-hosting/#check-the-installation).

Prefer to try it locally? See [Local quickstart](#local-quickstart) for the dependencies and commands, or [Deploy](#deploy) for more deployment options.

## Three claims, with proof

| Claim | Proof you can inspect |
| --- | --- |
| **You own the workspace.** | The source is public under AGPL-3.0-only. The deployment runs in infrastructure you control. Credentials, artifacts, workspace state, and operating decisions belong to the installation. |
| **You control what gets approved.** | Queued sandbox and file tasks require approval of the exact frozen input. Eligible tools can run according to Ask, Auto or Off permissions; publication and external effects require separate authority. |
| **Every run leaves a receipt.** | Runs preserve authority, runtime, output references, verification results, and remaining gaps. The exact approval and run evidence can be reviewed after refresh, retry, or handoff. |

## Who it is for

Shiba is for teams that can operate or supervise infrastructure and want inspectable, approval-first AI employees.

It is not for teams that need a finished managed enterprise platform today, a compliance certification now, or unattended sandbox and file tasks without human approval.

## Self-host vs hosted

| | Self-host | Hosted Team plans (planned) | Enterprise (inquiry) |
| --- | --- | --- | --- |
| Where it runs | Your Cloudflare account | Shiba hosts it | Shiba hosts it, or it runs in your own account |
| Keys and data | Yours. Credentials stay in your account. | Held in the hosted workspace | Agreed with you |
| Code | Open source, AGPL-3.0-only | Same code | Same code |
| Who operates it | You | Shiba | Proposed support: Shiba engineer |
| Availability | Source available; prototype | Plans not on sale; hosted access by invitation | Ask about a pilot |

Prices and plan details are on [the pricing page](https://tryshiba.dev/pricing/). Teams can read [For teams](https://tryshiba.dev/for-teams/) and [the team workspace guide](https://tryshiba.dev/docs/team-workspaces/).

## Contents

- [Quickstart](#quickstart)
- [Self-host vs hosted](#self-host-vs-hosted)
- [What employees can do](#what-employees-can-do)
- [Product tour](#product-tour)
- [How work flows](#how-work-flows)
- [Chat channels](#chat-channels)
- [Workspace credits](#workspace-credits)
- [Local quickstart](#local-quickstart)
- [Deploy](#deploy)
- [Architecture and safety](#architecture-and-safety)
- [Known limitations](#known-limitations)
- [Repository layout](#repository-layout)

## What employees can do

| Capability | Current behavior |
| --- | --- |
| Plan before work | A goal becomes a scoped plan with required access, deliverables, verification, cost limits, and open questions. |
| Ask before acting | Queued sandbox and file tasks require human approval. Eligible tools use configured permissions; publication and external effects require separate authority. |
| Work in bounded runtimes | Repository tasks run in isolated sandboxes. Approved local work can use a paired machine without widening authority. |
| Return reviewable output | Required files, reports, diffs, source references, and verification evidence survive refresh and restart. |
| Collaborate in a workspace | People and bots can share a room, assign work, and keep parent and child progress visible without merging identities or permissions. |
| Meet people where they work | Slack, Discord, Microsoft Teams, Telegram, email, MCP clients, and the dashboard can enter the same approval-first system with different capability levels. |
| Use the AI you choose | API key, subscription, local daemon, and ACP harness lanes are explicit. Credentials stay outside execution containers. |
| Meter usage | Optional prepaid workspace credits debit settled run cost through an append-only ledger. |

## Product tour

**Watch one job from the question to the result.** The team asks, one person approves, and the report comes back.

<img src="docs/readme/demo.gif" alt="Example in five steps: the team asks, a task waits for approval, a person approves the run, the AI employee works, and the report is ready" width="100%">

<sub>Example screens from <a href="https://tryshiba.dev/">tryshiba.dev</a>, with made-up names and numbers. They show the product flow, not a live model run.</sub>

<table>
<tr>
<td width="50%"><img src="docs/readme/templates.webp" alt="Shiba Agents page with the template catalog, role filters and featured employee templates"></td>
<td width="50%"><img src="docs/readme/apps.webp" alt="Shiba Apps page with a search box, categories, and apps such as Gmail, GitHub, Notion and Slack"></td>
</tr>
<tr>
<td><sub><b>Hire from a template.</b> Choose a ready-made role, then change it to fit your work.</sub></td>
<td><sub><b>Connect your apps.</b> Find an app and connect it. The page says which apps Shiba cannot connect yet.</sub></td>
</tr>
</table>

The two pictures above come from the hosted app at [app.tryshiba.dev](https://app.tryshiba.dev/app/), on December 26, 2026. Hosted access is by invitation.

## How work flows

```text
Person or channel
  -> authenticated workspace ingress
  -> goal or task intake
  -> exact frozen human approval
  -> bounded execution lane
     repository sandbox, artifact workspace, employee app action,
     paired local machine, browser or computer session, or automation
  -> durable deliverables, provenance, and verification
  -> human review
  -> separately approved publication or external effect
```

A model response is not completion. Shiba records the plan, authority, runtime, output references, verification result, and remaining gaps so a refresh, retry, or handoff does not rewrite what happened.

## Chat channels

| Surface | Current behavior | Main gap before parity |
| --- | --- | --- |
| Slack | `/shiba`, `@shiba`, signed events and interactions, approval cards, thread continuity, progress and outcome replies, optional result files, and room mirroring. | No P3 live workspace verification is claimed. |
| Discord | `/shiba`, signed interactions, approval buttons, channel progress and outcome replies. | Narrower continuation, file delivery, and room integration behavior than Slack. |
| Microsoft Teams | Mention or direct-message intake, signed Bot Framework activities, Adaptive Card approval, and outcome replies. Optional result files (consent card in one-to-one chats, sign-in link card elsewhere) and Graph history for group chats and linked channels. | No publication approval in Teams. Bots cannot add reactions; one-to-one chat history and name lookups are unsupported. |
| Telegram | `/shiba` commands, and optionally plain messages in private chats or when the bot is mentioned or replied to in a group, with approval buttons, progress, outcome replies and result files. | The Bot API has no message history, so Shiba cannot read earlier chat messages. |
| Email | Mailbox and per-employee intake with approval in the dashboard or Slack; approval-gated outbound mail, optionally with Shiba file attachments listed on the approval. | Email can never approve. Intake ignores inbound attachments. |
| Dashboard | Full workspace, employees, approvals, runs, artifacts, integrations, automations, credits, and review surfaces. | Live end-to-end cloud execution remains unverified. |

Detailed setup lives in [Slack](apps/web/src/content/docs/docs/slack.mdx), [Discord](apps/web/src/content/docs/docs/discord.mdx), [Microsoft Teams setup](apps/web/src/content/docs/docs/teams-setup.md), [Telegram setup](apps/web/src/content/docs/docs/telegram-setup.md), and [Email](apps/web/src/content/docs/docs/email.md).

## Workspace credits

Current implementation: an installation can enable prepaid workspace credits through Stripe. Credits pay for computer time and models the deployment pays for. A person's own provider key, plan subscription, or paired computer is not charged as deployment model spend. Runs stop at zero unless the owner explicitly exempts user-funded lanes.

Plan features such as starter credits, shared workspace plan credits, rollover rules, on-demand top-ups, and enterprise billing controls are not implemented yet. The current shipped surface is prepaid top-ups and balance enforcement. See [the product roadmap](docs/plans/roadmap.md).

## Local quickstart

Requirements: Node.js **22.23.4+**, pnpm **12+**, and a running Docker engine for sandbox containers.

```sh
pnpm install
cp apps/backend/.dev.vars.example apps/backend/.dev.vars
pnpm dev
```

- `pnpm dev` starts Wrangler on `http://127.0.0.1:8788`, OAuth loopback listeners, and Vite on `http://localhost:5173`.
- Use `pnpm shiba dev` when you also need local secrets, D1 migrations, a sandbox image build, and containers.
- In `.dev.vars`, set `GITHUB_TOKEN` scoped to the approved repository and `MODEL_CREDENTIAL_KEY` for encrypted provider tokens. Add provider sign-ins from the dashboard.
- Task flow: compose a task, approve the exact delegation card, inspect the result, then separately approve publication.

Runtime contract:

- The deployment fallback harness is `AGENT_HARNESS`. The OpenCode default coding model is `google/gemini-3.5-flash-lite`.
- Subscription lanes are explicit and opt-in. Anthropic consumer Free/Pro/Max credentials are not routed as a general hosted-agent credential.
- The pinned run contract includes `opencode-ai@1.18.31`, `@cloudflare/sandbox@1.0.3`, and `wrangler@4.172.1`.
- The Cloudflare container ceiling is `standard-4`: 4 vCPU, 12 GiB memory, and 20 GB disk.
- Signature-authenticated ingress includes `/api/slack/events`, `/api/slack/command`, and `/api/github/webhook`. Slack approval remains fail-closed through `SLACK_APPROVERS`.

Preview the setup with `pnpm shiba dev --dry-run`. Full local gate: `pnpm typecheck && pnpm lint && pnpm test && pnpm docs:check && pnpm build`.

## Deploy

### Static site

The Cloudflare Pages project hosts the marketing site and `/docs/`:

```sh
pnpm build
pnpm exec wrangler pages deploy public --project-name shiba --branch main --commit-dirty=true
```

### Worker backend

Deploy from a checkout of the repository:

```sh
git clone https://github.com/opentoolsorg/shiba.git && cd shiba
pnpm install
pnpm run bootstrap
```

The repository also contains a scoped installer, `@shiba/selfhost`. It is not published on npm yet, so do not run `npx @shiba/selfhost`. Once it is published, it will be the path that downloads the exact source artifact, verifies its SHA-256, installs the pinned toolchain, runs the same lock-first bootstrap, applies D1 migrations, and checks `/internal/health`.

Bootstrap provisions the Worker, Durable Objects, Containers, KV, R2, D1, Vectorize, Queues and Workflows with Wrangler, and configures Cloudflare Access when requested and the required API token is present. Deploy again with `pnpm run deploy:worker`; see the planned changes with `pnpm deploy:preview`. Release channels and tags are documented in [`docs/RELEASES.md`](docs/RELEASES.md).

Secure-by-default deployment behavior:

- When Cloudflare Access is configured, `REQUIRE_ACCESS=1` and `ACCESS_AUD` are paired on live stages. Protected dashboard and API routes reject requests without a verified Access identity.
- `ACCESS_EMAILS`, `WORKERS_SUBDOMAIN`, and `ACCESS_AUD` configure the Access application and JWT verification.
- Settings and secrets come from `.env`. A deploy keeps Worker secrets that `.env` does not name.
- Cloudflare Access needs `CLOUDFLARE_API_TOKEN`, because Wrangler sign-in cannot manage it. Without Access, the built-in sign-in protects the dashboard.

## Architecture and safety

The pnpm monorepo contains a Cloudflare Worker backend, React dashboard, Expo mobile approval scaffold, Astro docs and marketing site, shared wire contracts, sandbox runtime packages, and an Electron desktop prototype.

Core invariants:

- **Approval first.** Queueing work mints an approval. No sandbox starts before it is granted.
- **Credentials stay outside containers.** Provider and GitHub credentials are not general sandbox environment variables.
- **Repository authority is narrow.** GitHub access is scoped to the approved repository path.
- **Evidence survives execution.** Runs retain output references, verification state, provenance, and remaining gaps.
- **External effects are separate.** Publishing, sending, merging, and account mutations need their own authority.

Read [the security page](https://tryshiba.dev/security/) and [the operator security guide](apps/web/src/content/docs/docs/security.md) before using Shiba for important work.

## Known limitations

**Status: deployed prototype, not production-ready.** No live end-to-end cloud run is claimed. `tryshiba.dev` serves the static landing and docs site. `app.tryshiba.dev` serves the Worker dashboard and API. The Worker deploy proves provisioning and serving, not a live coding run. `docs/verification/verification.md` records local typecheck, lint, test, and build evidence. The backend remains a prototype until a dated run meets the P2 acceptance bar in `docs/plans/plan.md` §15.

| Area | Status |
| --- | --- |
| Worker and dashboard deployment | Deployed prototype. Serving is verified. A live cloud coding run is not claimed. |
| Approval gate | Implemented and covered by repository tests. Live production behavior still needs the P2 receipt. |
| Slack | Implemented adapter and approval flow. P3 live workspace acceptance is unverified. |
| Discord and Teams | Implemented narrower adapters. Capability parity is incomplete. |
| Employee app actions | Partial. Connector-specific behavior and verification depth vary. |
| Cloud Team pricing | Planned. Price is `TODO(price)`. |
| Commercial license | By signed agreement. See [`COMMERCIAL_LICENSE.md`](COMMERCIAL_LICENSE.md). The price is not decided yet. |
| macOS desktop app | Unsigned GitHub release artifact. Ad-hoc signed only, with no Developer ID and no notarization, so macOS blocks the first launch until the person allows the app. [Desktop app](https://tryshiba.dev/docs/desktop/) says what to expect. |

## Repository layout

| Path | Purpose |
| --- | --- |
| `apps/backend` | Cloudflare Worker, Durable Objects, API routes, runtime and channel adapters. |
| `apps/frontend` | React dashboard. |
| `apps/web` | Astro marketing site and documentation. |
| `apps/desktop` | Electron desktop shell prototype. |
| `packages/shared` | Browser-safe wire contracts and validation schemas. |
| `packages/sandbox` | Sandbox provider interfaces and execution support. |
| `docs/verification` | Dated verification receipts. Historical evidence is not rewritten. |
| `docs/plans` | Planning records. Read only the relevant section because plans are dated. |

## License

Shiba is open source under [AGPL-3.0-only](LICENSE), and free to run at any company size. A paid [commercial license](COMMERCIAL_LICENSE.md) is the second option for the same code.

| Use | What you need |
| --- | --- |
| Run Shiba for yourself or inside your company | AGPL-3.0-only. It is free. |
| Change Shiba and offer it to others over a network | AGPL-3.0-only. Offer your source code to the users. |
| Do that and keep your changes private | A commercial license |
| Put Shiba in a closed product, or sell it under your own brand | A commercial license |

This is a summary, and [`LICENSE`](LICENSE) decides. Other projects' code keeps its own license: see [`NOTICE.md`](NOTICE.md). See also [the licensing page](https://tryshiba.dev/licensing/).
