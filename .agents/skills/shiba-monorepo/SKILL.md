---
name: shiba-monorepo
description: |
  Repo-specific monorepo guidance for shiba. Covers the three-app
  workspace (backend Worker, frontend dashboard, web docs), the turbo task
  graph, the dual deploy path (alchemy.run.ts primary, wrangler.jsonc rollback),
  what may cross an app boundary, and where a new capability belongs.

  Use when user: adds or changes an app under apps/, touches turbo.json or
  pnpm-workspace.yaml, adds a dependency, changes a binding, migration, or
  env var, edits the Dockerfile or harness catalog, or asks where code should go.
metadata:
  version: 1.0.0
---

# shiba monorepo

Read `ARCHITECTURE.md` first for the system map. This skill covers **how this
repo is laid out and the rules that keep it coherent.**

## Layout

```
apps/backend     Cloudflare Worker: authentication, policy, state and execution
  src/index.ts   router: authenticate per surface, then dispatch
  src/harness/   the six agent CLIs (one transport, per-harness shims)
  test/          backend unit, runtime and integration tests
apps/frontend    React dashboard (Vite + TanStack Router)
  src/components/  25 views
apps/web         docs + marketing (Astro Starlight)
apps/desktop     Electron shell and paired local runtime
apps/acp-server  ACP bridge
packages/shared  pure TypeScript/Zod wire contracts
packages/auth    server-side authentication helpers
packages/sdk     generated public client and OpenAPI types
packages/sandbox server sandbox transport
packages/shiba-login  local sign-in CLI
public/          BUILD OUTPUT — served by the Worker's ASSETS binding
scripts/         ops: setup, docs check, token mint, drift check
```

## The rules that keep this coherent

### 1. Apps do not import each other

Production application source must not import another app's source. Reuse public
workspace packages through `workspace:*` dependencies. `@shiba/shared` owns
browser-safe wire contracts and validation; it must not import Worker bindings,
provider clients, credentials or application source. Backend adapters and policy
remain in `apps/backend`; do not create a package merely to relocate one caller.

Build-time OpenAPI generation and explicit integration-test fixtures may read
application inputs; those dependencies must not enter published SDK runtime or
browser bundles. Keep the SDK's generated output synchronized with the API.

### 2. The backend has no `build` task

`apps/backend/package.json` has `dev`, `lint`, `test`, `test:live` — and
deliberately **no `build`**. Wrangler bundles its TypeScript during deployment. A separate
backend artifact build is not needed by the current deployment contract. The root `build` runs turbo across the two
frontends only.

### 3. Turbo caches `typecheck` and `lint` — never `test`

`typecheck` and `lint` emit no artifacts and depend only on inputs, so they
cache. `test` keeps `cache: false` by decision: a stale green test result is
worse than a slow one. `pnpm knip` reports dead files, deps, and exports.

### 4. Two deploy files, one stack

**`apps/backend/wrangler.jsonc` is the binding source of truth**; `alchemy.run.ts`
mirrors it for `pnpm deploy:alchemy` (rollback: wrangler deploy — see
`docs/DEPLOY.md`). Secret names live in `apps/backend/worker-secrets.json`.
After changing wrangler, align alchemy and run:

```bash
pnpm check:deploy
```

CI runs the same checks in `.github/workflows/ci.yml`. Drift fails the build.

### 5. Migrations are append-only

Durable Object classes get a new `new_sqlite_classes` tag per deploy
(aligned in both deployment definitions). Never edit an existing tag — a live deployment has
already applied it.

### 6. Patches are version-pinned

`patches/brace-expansion@5.0.12.patch` and `patches/chat@4.40.0.patch`. Bumping
either dependency without updating its patch silently drops the patch. Dependency overrides are authoritative in root `package.json`; pnpm ignores a
workspace-file overrides map when the root package declares one. Keep patches
and lockfile updates aligned with the exact dependency versions.

### 7. The design system is one vocabulary

Tokens are defined in `design.md` and delivered at runtime by generated
`packages/theme/tokens.css`, consumed as `@shiba/theme/tokens.css`. App styles
derive legacy aliases (`--paper`, `--card`, `--ink`, `--navy`) from canonical
semantic names via `var()`. Dark mode overrides the **canonical** names only.
**Read `design.md` before adding any color** and run `pnpm theme:generate`
after changing token values. Never introduce a third name for an existing color.

## Common commands

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # the full gate
pnpm -C apps/backend test          # backend tests
pnpm -C apps/backend dev           # wrangler dev, port 8788
pnpm -C apps/frontend dev          # dashboard only
pnpm docs:dev                      # docs only
pnpm deploy:alchemy                # alchemy (primary)
pnpm deploy:preview                # plan, do not apply
npx wrangler deploy --dry-run --config apps/backend/wrangler.jsonc   # needs Docker
```

## Where does a change belong?

| The change | Goes in | Also update |
|---|---|---|
| A new way in (Teams, a webhook) | `apps/backend/src/` + a lane module | `env.ts`, both deploy files, `ARCHITECTURE.md` §2 |
| A new agent CLI | `harness/` + `Dockerfile` + `harness/catalog.ts` | `HARNESS_DEFAULT_MODELS`, egress hosts, image build |
| A new stateful thing | a new `*-do.ts` + a new migration tag | both deploy files, `ARCHITECTURE.md` §4 |
| A new env var | `env.ts` + alchemy `configVars`/`secrets` | wrangler `vars`, `.env.example`, docs |
| A new dashboard view | `apps/frontend/src/components/` | nav rail, `design.md` if it introduces a color |
| A docs page | `apps/web/src/content/docs/` | — |

## Adding a dashboard view

1. Component in `apps/frontend/src/components/`, using canonical color tokens.
2. Register in `AppNavRail.tsx`.
3. Backed by a route in `apps/backend/src/index.ts` — **with its own
   authentication**, following the pattern of the surface it resembles. A new
   ingress surface never inherits another surface's auth.
4. Test alongside the existing `dashboard*.test.ts` files.

## The invariants no change may weaken

These are the repo's security contract (`CLAUDE.md`, `ARCHITECTURE.md` §5). A
refactor that touches any of them is a security change:

1. No sandbox starts without a human approving the **frozen** input.
2. Egress is deny-by-default, narrowed per run to the selected harness + git —
   never the union across harnesses.
3. Git credentials are repo-scoped; `github.com` defaults to refusal.
4. Secrets never reach a container, log, URL, clone string, or UI response.
5. Each ingress surface authenticates by its own mechanism.
