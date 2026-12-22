---
title: Contributing
description: Set up the repository, run the checks that a pull request needs, and change the docs or a pinned tool without breaking a release.
sidebar:
  order: 12
---

This page is for people who want to change Shiba's code or docs. Read [`CONTRIBUTING.md`](https://github.com/opentoolsorg/shiba/blob/main/CONTRIBUTING.md) first. It has the full rules for pull requests, labels and evidence.

Before you plan a change, read the [product contract](https://github.com/opentoolsorg/shiba/blob/main/docs/product/ai-employees.md) and the [security model](https://github.com/opentoolsorg/shiba/blob/main/docs/architecture/security-model.md). Two rules matter most: no credentials in containers, and a person approves before work runs.

## Check your change

You need Node 22.23.4 or newer and pnpm 12 or newer. From the repository root, run:

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm lint:imports
pnpm test
pnpm build
pnpm test:built
pnpm check:ci
pnpm env:load && pnpm env:scan
```

While you work, run only the checks that fit your change. Run all of them before you merge work on the runtime, deployment, credentials, approvals or releases.

If you change Worker bindings, settings or secrets, also run:

```sh
pnpm check:deploy
node scripts/check-dev-vars-example.ts
npx wrangler deploy --dry-run --config apps/backend/wrangler.jsonc
```

The dry run does not deploy. Many tests use fakes, so a pass does not prove that a real provider or container works. In the pull request, say which checks you ran, which failed and what you did not test.

## Change the docs

1. Edit the pages in `apps/web/src/content/docs/docs/`.
2. Run `pnpm docs:dev` to see them, and `pnpm docs:check` to check them.
3. If you add a page, add it to the sidebar in `apps/web/astro.config.ts`.
4. Run `pnpm build`. It also checks the links.

Follow these rules:

- Keep `title` and `description` at the top of each page. Links to other pages start with `/docs/`.
- Take each fact from the code: `apps/backend/src/`, `apps/backend/wrangler.jsonc` and `apps/backend/Dockerfile`. Do not copy it from a README.
- If a feature is planned, say so. Do not describe it as if it works today.
- Say what kind of evidence you have. A unit test, a local run and a live cloud run are three different things. Dated records are in [`docs/verification/verification.md`](https://github.com/opentoolsorg/shiba/blob/main/docs/verification/verification.md).

## Open a pull request

- Describe changes that a user can see under `## [Unreleased]` in `CHANGELOG.md`.
- Never include a secret, a private run or a customer's data in code, tests, docs, screenshots or issues.
- Review generated code before you send it.
- Checks do not run by themselves on a new pull request. A maintainer adds a label to start them.

Shiba uses the AGPL-3.0-only license, and the same code is offered under a paid [commercial license](/licensing/). When you send a pull request, you agree to the terms under **License** in [`CONTRIBUTING.md`](https://github.com/opentoolsorg/shiba/blob/main/CONTRIBUTING.md). You keep the copyright in your work.

## Change a pinned tool

Shiba pins these versions because the code depends on how each tool behaves. After you change one, run a real task with it, not only the unit tests.

| Package | Version | What depends on it |
| --- | --- | --- |
| `opencode-ai` | `1.18.34` | Shiba reads its output format. |
| `@anthropic-ai/claude-code` | `2.1.284` | Shiba reads its output format. |
| `@openai/codex` | `0.157.1` | Shiba reads its output format. |
| `@xai-official/grok` | `1.0.41` | Shiba reads its output format. |
| `@earendil-works/pi-coding-agent` | `1.3.0` | Shiba reads its output format. |
| `@agentclientprotocol/claude-agent-acp` | `0.86.0` | The ACP driver for `claude-acp`. |
| `@agentclientprotocol/codex-acp` | `2.1.1` | The ACP driver for `codex-acp`. |
| `@google/gemini-cli` | `0.62.0` | The `gemini-acp` agent starts it with `--acp`. |
| `cursor-agent` | `2026.10.01-e373342` | A download that the build checks by checksum. |
| `agy_acp_server` | `1.1.1` | The Antigravity server. |
| `procoder` | `3.6.0` | Code checks inside the sandbox. |
| `@cloudflare/sandbox` | `1.0.3` | The Worker package. The Dockerfile copies `sandbox-shim` from the `1.0.3` image. |
| `cloudflare/sandbox` base image | `0.12.9-opencode` | The image that the sandbox starts from. |

The tool versions are in `apps/backend/Dockerfile`. The Worker package version is in `apps/backend/package.json`. If you change a coding agent's version, also change it in `apps/backend/src/harness/catalog.ts`.

The default model `google/gemini-3.5-flash-lite` can also change. Providers retire models, and Shiba refuses some retired names.

## Related

- [Local development](/docs/local-development/): run Shiba on your machine.
- [Architecture](/docs/architecture/): how the parts fit together.
- [Security](/docs/security/): the limits that your change must keep.
- [Readiness](/docs/readiness/): what has been tested.
