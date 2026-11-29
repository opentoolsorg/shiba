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
- `SETUP_PROMPT.md` with copy-paste install prompts for agentic coding tools.
- Tagged releases: `scripts/release.mjs`, the `release.yml` one-button workflow,
  stable vs edge channels, and this changelog. See `docs/RELEASES.md`.

## [0.1.0] - 2026-11-29

Baseline source release. Shiba was developed in the open before adopting tagged
releases; `v0.1.0` marks the first tagged commit rather than a first feature.

### Added
- Approval-gated AI employees on Cloudflare Workers: queue a task, approve the
  delegation, run in a sandboxed container, and separately approve publication.
- Dashboard, Slack, Teams, Discord, Telegram, email, and MCP surfaces; harnesses
  for opencode, Claude Code, Codex, and ACP agents.
- Self-hosted deploy via `pnpm run bootstrap` (Alchemy) with Wrangler rollback.
