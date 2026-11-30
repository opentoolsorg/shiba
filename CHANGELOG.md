# Changelog

All notable changes to Shiba are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/): releases are tagged `v<major>.<minor>.<patch>`.

How to use this file:

- While a PR is open, describe user-visible changes under `## [Unreleased]` in
  `Added`, `Changed`, `Fixed`, `Deprecated`, `Removed`, or `Security` groups.
- The release workflow moves `Unreleased` into a dated `## [x.y.z]` section and
  tags the commit. Do not hand-edit released sections.
- Internal-only changes (tests, refactors, CI) do not need an entry.

## [Unreleased]

### Added
- Scoped `@shiba/selfhost` npm installer and release source artifacts: exact
  version download, SHA-256 verification, safe extraction, resumable non-secret
  install state, pinned dependency install, bootstrap delegation, D1 migration
  completion, and `/internal/health` verification. The unscoped npm `shiba`
  package is unrelated and remains unsupported.
- `apps/installer`: a browser-driven installer Worker vertical slice with OAuth/PKCE,
  encrypted session token storage, digest-pinned artifact validation, lock-first
  upload/Access/publish/wake orchestration, resume, sanitized logs, and explicit
  fail-closed capability boundaries. It is documented as experimental because the
  full backend artifact/capability producer is not yet available.
- `SETUP_PROMPT.md` with copy-paste install prompts for agentic coding tools.
- Tagged releases: `scripts/release.mjs`, the `release.yml` one-button workflow,
  stable vs edge channels, source-release artifact publication, scoped npm
  dist-tags, and this changelog. See `docs/RELEASES.md`.

### Changed
- Self-hosted Alchemy bootstrap now applies the append-only D1 migration history
  with the same deployment credential; wrangler rollback installs use the new
  account-local migration helper rather than the checked-in upstream database id.

## [0.1.0] - 2026-11-29

Baseline source release. Shiba was developed in the open before adopting tagged
releases; `v0.1.0` marks the first tagged commit rather than a first feature.

### Added
- Approval-gated AI employees on Cloudflare Workers: queue a task, approve the
  delegation, run in a sandboxed container, and separately approve publication.
- Dashboard, Slack, Teams, Discord, Telegram, email, and MCP surfaces; harnesses
  for opencode, Claude Code, Codex, and ACP agents.
- Self-hosted deploy via `pnpm run bootstrap` (Alchemy) with Wrangler rollback.
