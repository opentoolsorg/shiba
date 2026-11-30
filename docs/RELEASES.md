# Releases

Shiba ships tagged GitHub releases. Tags are `v<major>.<minor>.<patch>` on
`main`; release notes come from `CHANGELOG.md`. This file owns the release
contract; `scripts/release.mjs` and `.github/workflows/release.yml` implement
it.

## Channels

| Channel | What it is | Who it's for |
| --- | --- | --- |
| **stable** | A tagged release (`vX.Y.Z`) whose changelog section was reviewed and which passed the validation gate below. GitHub marks it `latest`. | Self-hosters who want a known-good commit. |
| **edge** | A tagged prerelease (`vX.Y.Z-rc.N`, or a plain tag cut with `channel=edge`). GitHub marks it `prerelease`, never `latest`. | Operators who want the newest merged work. Tracking `main` directly is edge too — it is not a supported pin. |

Recommend stable tags in docs and prompts. Edge is fine for trying new lanes,
but the repo makes no compatibility promise between `main` commits: Durable
Object migration tags and `.env.schema` move forward and are append-only.

## What runs when (one-button release)

`Release` is a manual `workflow_dispatch` workflow on `main` with two inputs:
`version` (semver, e.g. `0.2.0` or `0.2.0-rc.1`) and `channel` (`stable` or
`edge`). Run it from Actions → Release → Run workflow. It:

1. Runs `scripts/release.mjs stamp <version>` — moves `Unreleased` changelog
   entries into `## [<version>] - <date>` and sets `package.json#version`.
   Fails (before any push) when `Unreleased` is empty, the version already
   exists, or stable was requested for a prerelease semver.
2. Commits `chore(release): v<version>` on `main`, tags `v<version>`, pushes.
3. Runs `release.mjs check` and creates the GitHub release with the changelog
   section as notes; edge releases are created with `--prerelease`.

If step 3 fails after the tag pushes, re-run `gh release create` locally with
`node scripts/release.mjs notes <version>`; do not re-run the workflow for the
same version — `check` refuses existing tags by design.

## Maintainer checklist

1. Merge the PRs going in; confirm `## [Unreleased]` describes the user-visible
   delta. Changelog discipline lives in `CONTRIBUTING.md`.
2. Run the pre-deploy gate from `docs/DEPLOY.md` on the exact head being
   tagged:
   `pnpm typecheck && pnpm lint && pnpm lint:imports && pnpm test && pnpm build && pnpm test:built && pnpm check:ci`.
3. Dispatch the `Release` workflow with the version and channel.
4. The workflow builds `shiba-source-v<version>.tar.gz` plus a SHA-256 sidecar,
   attaches both to the GitHub release, embeds the artifact digest in
   `@shiba/selfhost`, and publishes that scoped npm package with the `latest`
   dist-tag for stable or `edge` for edge. Only `packages/selfhost` is published;
   the private monorepo root is never an npm artifact.
5. Deploy the tagged commit per `docs/DEPLOY.md`. A tag is not a deploy; prod
   and dogfood still require an owner's explicit action.

The source archive is `git archive` for the exact tag plus a tracked-file
manifest. The installer extracts it without requiring `.git`, verifies the
SHA-256 before extraction, and refuses archive links/traversal. The npm package
version must match the Shiba version because `npx @shiba/selfhost@<version>`
implies source release `v<version>`.

npm publication uses trusted publishing/OIDC when the package is configured for
this workflow. Bootstrapping a brand-new npm package or recovering from a failed
publish may require a one-time maintainer publish or npm trusted-publisher
configuration; never commit an npm token. If the GitHub release exists but npm
publish failed, do not retag. Publish the same `packages/selfhost` version after
fixing the npm-side configuration, or cut the next patch version when the
release itself is wrong.

The unscoped npm package name `shiba` belongs to an unrelated project. The
installer therefore ships as `@shiba/selfhost`; documentation must not tell
users to run literal `npx shiba` unless that name is transferred and verified.

## Versioning rules

- `0.x`: anything may change; still note breaking deploy steps (new bindings,
  env vars, DO migration tags) in the changelog under `Changed`.
- Security fixes get a `Security` group and their own patch release.
- Never retag. If a tag points at the wrong commit, cut the next patch version.
