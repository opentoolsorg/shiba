# @shiba/selfhost

Install a pinned Shiba self-host release without cloning the repository.

```sh
npx --yes @shiba/selfhost@latest --plan
npx --yes @shiba/selfhost@latest --dir ./shiba
```

The package name is intentionally scoped. The unscoped npm package `shiba` is
an unrelated markdown-preview project, so do not run `npx shiba` unless the
Shiba project explicitly announces ownership of that name.

What the installer does:

1. prints the exact release, artifact URL, SHA-256 source, install directory,
   and Cloudflare-mutating steps;
2. downloads `shiba-source-v<version>.tar.gz` from the matching GitHub release
   and verifies its SHA-256 before extraction;
3. extracts the source into `<dir>/app` with archive traversal/link protection;
4. enables a local Corepack pnpm shim under `<dir>/.installer` when possible;
5. runs `pnpm install --frozen-lockfile` and the existing interactive
   `pnpm run bootstrap` self-host deploy;
6. confirms bootstrap applied the remote D1 migrations, or uses the account-local
   Wrangler fallback for nonstandard rollback installs;
7. verifies `https://<WORKER_HOSTNAME>/internal/health` and records non-secret
   step metadata in `<dir>/.installer/state.json`.

Secrets are never requested by this installer and are never written to the
installer state. The existing bootstrap still owns `.env` creation, operational
secret minting, Cloudflare authentication, lock-first deployment, and Access
setup. Cloudflare API tokens may be exported before running the installer, or
browser sign-in may be completed when bootstrap asks.

Prerequisites are Node.js 22.23.4 or newer, Docker running for the first
sandbox image build, a Cloudflare account with the required Workers products,
and an interactive terminal. Use `--plan` to inspect the release without
downloading or mutating anything.

The unscoped command `npx shiba` is not currently safe to document as Shiba:
npm resolves it to the unrelated package. This package provides the same
one-command path as `npx --yes @shiba/selfhost@latest` until/unless the
unscoped name is transferred to the project.
