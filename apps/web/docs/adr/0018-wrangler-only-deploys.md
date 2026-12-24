# 0018 — Wrangler is the one deploy tool

Date: 2026-12-24. Supersedes [0015](0015-alchemy-deploy-stages.md).

## Context

ADR 0015 chose Alchemy, a beta, for every stage. Three things changed:

- Hosted live and dogfood moved to Wrangler on 2026-12-08 (#538). Alchemy then served only pull request previews and self-host installs.
- `alchemy@2.0.0-beta.80` imports a file that Effect 4.1.5 does not have. Each preview deploy since 2026-12-22 failed with that error. Newer betas remove the module that the stack used.
- A self-host install stopped on a new account, because no Alchemy state existed there.

The stack also repeated each binding of `wrangler.jsonc` by hand, with a 716-line script to compare the two.

## Options

- **Fix and keep Alchemy** — loses: a beta stays on the deploy path, and each binding stays declared twice.
- **Wrangler, with the config of owned stages generated from `wrangler.jsonc`** — chosen.
- **Drop previews and the self-host bootstrap** — loses: both are used and documented.

## Decision

`scripts/deploy.ts` uploads every stage with Wrangler. `scripts/stage-config.ts` builds the config of a self-host install or a preview from `wrangler.jsonc`. `scripts/provision.ts` creates and finds resources by their exact names, so no state file exists.

## Consequences

- One declaration for each binding. A new kind of resource stops a preview until somebody reviews the guard.
- Wrangler sign-in cannot manage Cloudflare Access. An install with `ACCESS_EMAILS` needs an API token.
- A deploy keeps Worker secrets that `.env` does not name. Alchemy deleted them.
- Previews and self-host installs have no container limit (Alchemy asked for 1 and 10), because the `durable_object` scheduling policy does not accept one.
- Test stages with free names are gone. A second Cloudflare account replaces them.
- Reversal cost: low. The resources have the same names as before.

## Notes for AI

- Decision: the hosted configs stay committed files. Only owned stages are generated.
- Trap: `SANDBOX_IMAGE` must be pinned by digest. Wrangler refuses a tag.
- Trap: installs made with Alchemy have their history in `__alchemy_migrations`. `adoptMigrationHistory` copies it. Keep it until such installs are gone.
- Shared contract: `ACCESS_BYPASS_PATHS` must match `MACHINE_BYPASS_PATHS` in `apps/installer` and the exemptions in the Worker. Tests compare them.
- Pending: a first install on an empty Cloudflare account, and a real preview deploy and delete, were not run in this change.
