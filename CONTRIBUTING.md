# Contributing to Shiba

Thank you for helping build Shiba, an **open-source, self-hostable** workspace for AI employees. This file is the entry point; the detailed guide lives in the docs site.

## Before you open a PR

1. Read the [product contract](docs/product/ai-employees.md) and the [security and authority model](docs/architecture/security-model.md), especially **no credentials in containers** and **human approval before execution**.
2. Run risk-proportionate validation. Use the narrowest useful local checks
   while iterating, leave broad lanes to CI, and state what remains unverified.
   Before merging cross-cutting runtime, deployment, credential, approval, or
   release work, run the full repository gate from the root:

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

   Knip rejects new findings by category, file, and name. When you fix a
   listed finding, remove its entry from `knip-baseline.jsonl`.
   Run `pnpm check:knip --list` to list the current findings without updating the baseline.

3. When you touch Worker bindings or secrets documentation:

   ```sh
   pnpm check:deploy
   node scripts/check-dev-vars-example.ts
   ```

   Binding contract: edit **`apps/backend/wrangler.jsonc`**. Add secret names to **`apps/backend/worker-secrets.json`**, and settings that a self-host operator can change to `OPERATOR_VARS` in **`scripts/stage-config.ts`**. Owner deploy steps: **`docs/DEPLOY.md`**.

4. When you change docs under `apps/web/src/content/docs/`:

   ```sh
   pnpm docs:check
   ```

5. **Do not** commit secrets, `.dev.vars`, or `.env`. Keep `.dev.vars.example` in sync (`check-dev-vars-example.ts`).

6. Describe user-visible changes under `## [Unreleased]` in `CHANGELOG.md`
   (Added/Changed/Fixed/Deprecated/Removed/Security). Internal-only changes
   need no entry. The release contract lives in `docs/RELEASES.md`.

## TypeScript only

`pnpm typecheck` includes `pnpm typecheck:tools`, the incremental, no-emit
check for standalone tools. `scripts/tsconfig.json` explicitly lists the
scripts that have migrated to strict checking. Add a script to that list when
it and its imports pass; don't relax compiler options for the entire directory.

All repository code is TypeScript. Scripts, test runners, and config run with Node's
native type stripping (`node scripts/foo.ts`, Node >=22.18; no flag, no loader), so
use erasable syntax only (no `enum`, `namespace`, parameter properties, or `<T>expr`
casts) and import sibling modules with their `.ts` extension. Use `.cts` where CommonJS
is required (Electron bootstraps, desktop build scripts).

Code that a browser, Chrome, or npm consumer loads as plain JavaScript keeps a `.ts`
source and a generated, gitignored `.js` built by stripping types:

| Source | Generated | Built by |
| --- | --- | --- |
| `apps/frontend/browser/*.ts` | `/app/push-sw.js`, `/assets/theme-bootstrap.js` in the dashboard bundle | `apps/frontend/vite.config.ts` |
| `apps/web/src/browser/theme-bootstrap.ts` | `/assets/theme-bootstrap.js` | Astro endpoint `src/pages/assets/theme-bootstrap.js.ts` |
| `apps/installer/browser/app.ts` | `apps/installer/public/app.js` | `pnpm -C apps/installer build:public` (wrangler `build`) |
| `extensions/*/*.ts` | sibling `*.js` | `node scripts/build-extensions.ts` |
| `packages/selfhost/src/**` | `bin/`, `lib/` | `node packages/selfhost/scripts/build.ts` (`prepack`) |
| `apps/backend/src/harness/agent-harness-source.ts` | embedded sandbox script | `node scripts/embed-agent-harness.ts` |

Exceptions, because the tool only reads JavaScript config: `apps/mobile/babel.config.cjs`,
`apps/mobile/metro.config.cjs`, and `.codex/skills/jev-computer-use/dom-extractor.js`
(a skill asset injected verbatim into pages).

## PR validation labels

Pull requests do not spend CI runner minutes when opened or updated. A maintainer opts in with labels; once applied, the label stays active for later pushes so checks always describe the current head.

| Label | Effect |
| --- | --- |
| `build:validate` | Runs the required core lanes: `biome-knip`, `check`, `build`, `test-backend` and `test-frontend`. The two test lanes run in parts, side by side. |
| `verify:shiba` | Runs the slow browser verification lane in addition to core validation. |
| `ci:deferred` | Explicitly defers `verify-shiba` for the PR after maintainer review. It never skips `build:validate` core validation. |
| `skip:check` | Overrides optional validation/deploy labels so browser, desktop, image, and preview lanes skip for a fast pass. It never skips `build:validate` core validation. |
| `desktop:validate` | Runs the macOS/Electron desktop lane, including DMG install and first-run smoke validation, and the Windows installer build/install smoke lane when changed files need them. |
| `image:validate` | Builds and verifies changed sandbox or offline-computer images. |
| `preview:deploy` | Deploys the isolated same-repository PR preview described in `docs/DEPLOY.md`. |

Branch protection should require only `all-checks-pass`. That gate fails if core validation is missing, if a selected lane fails, or if browser verification was neither run with `verify:shiba` nor consciously deferred with `ci:deferred` or `skip:check`.

## QA handoff

Before marking a PR ready, add or update one `QA handoff` PR comment with:

- the exact tested head SHA,
- the validation labels and lanes used,
- commands or user flows exercised,
- sanitized evidence or a reason browser QA was not needed,
- limitations and anything still untested.

A new commit supersedes earlier QA. Repeat the affected checks on the new head
and update the handoff. Never include credentials, private bypass links,
cookies, or access tokens in the comment or evidence.

## Docs and claims

- Write behavior from **source** (`apps/backend/src/`, `wrangler.jsonc`, `env.ts`), not stale README prose.
- Distinguish **unit tests**, **local `wrangler dev`**, and **cloud-live** evidence; cite dated entries in **`docs/verification/verification.md`**.
- Do not claim production readiness without verify-shiba or equivalent live evidence.

Extended contributor guide: [https://tryshiba.dev/docs/contributing/](https://tryshiba.dev/docs/contributing/) (source: `apps/web/src/content/docs/docs/contributing.md`).

## License

Shiba is open source under **AGPL-3.0-only** (see `LICENSE`). The same code is also offered under a paid commercial license (see `COMMERCIAL_LICENSE.md`).

When you send a pull request, you agree to these points:

- You wrote the work, or you have the right to send it. If your employer or a client owns it, you have their written permission.
- You keep the copyright in your work.
- Your work is published under AGPL-3.0-only.
- You also give the owner of the Shiba project a permanent, worldwide, free and non-exclusive right to use, change, publish and license your work under other terms, commercial licenses included.
- You name every part that comes from another project, with its license.
