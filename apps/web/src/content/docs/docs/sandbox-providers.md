---
title: Sandbox providers
description: See where Shiba runs an approved task, why Cloudflare is the only provider for real work, and how to test another provider on your own machine.
---

A **sandbox** is the isolated Linux container where Shiba runs an approved task. This page is for people who host Shiba or write a sandbox adapter.

**Use Cloudflare for real tasks.** It is the default, and you do not need to set anything. Shiba refuses coding tasks and file tasks on every other provider.

## Why only Cloudflare runs tasks

Shiba keeps GitHub tokens and model keys out of the sandbox. To do that, the Worker must check each request that leaves the sandbox and add the real key. Only the Cloudflare adapter can do this.

Before a task starts, Shiba checks that the provider can control outgoing traffic. A provider that cannot do it gets this error:

```text
Sandbox provider "docker-local" is missing required capabilities: edgeEgress.
```

`SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1` does not change this. It only lets Shiba load the provider, so that you can develop and test an adapter.

**To run tasks without Cloudflare Containers**, pair [your own computer](/docs/remote-access/). That path is separate from sandbox providers.

## Compare the providers

| | `cloudflare` | `docker-local` | `computesdk` | `e2b` |
| --- | --- | --- | --- | --- |
| **Runs approved tasks** | Yes | No | No | No |
| **Controls outgoing traffic** | Yes | No | No | No |
| **Preview links** | Yes, with a token | No | Depends on the vendor | Not live |
| **Snapshots** | Yes | No | Depends on the vendor | No |
| **Where it runs** | Your Cloudflare account | Docker on your machine | A hosted vendor | A stub for tests |

Hosted vendors have their own network rules. Shiba has not checked them against its security limits.

## Cloudflare (`cloudflare`)

Shiba uses Cloudflare Containers through the [Sandbox SDK 1.0](/docs/sandbox-sdk-1/). It uses this provider if `SHIBA_SANDBOX_PROVIDER` is unset or `cloudflare`. Set the container size with `INSTANCE_TYPE`: `lite`, `basic`, `standard-1`, `standard-2`, `standard-3` or `standard-4`. The default is `standard-3`. The current image needs `standard-2` or larger.

## Docker on your machine (`docker-local`)

Use this to test an adapter on a machine that you trust. The container shares your machine's network, and nothing limits what it can reach.

1. Build the image from the repository root:

   ```bash
   docker build -t shiba-sandbox:local apps/backend
   ```

2. Set these values:

   ```bash
   SHIBA_SANDBOX_PROVIDER=docker-local
   SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1
   SHIBA_DOCKER_SANDBOX_IMAGE=shiba-sandbox:local
   ```

Without the second value, Shiba refuses to load this provider. This stops you from turning off traffic control by accident.

## Hosted vendors (`computesdk`)

[ComputeSDK](https://github.com/computesdk/computesdk) gives one API for many sandbox vendors. Shiba has settings for `e2b`, `modal`, `daytona`, `vercel` and `cloudflare` (ComputeSDK's own remote version).

ComputeSDK cannot run inside a Worker. Start the runner on a Node host, then point the Worker at it:

1. On the host, install `computesdk` and the vendor's package, such as `@computesdk/e2b`. The repository uses `computesdk` 4.1.32.
2. Set a long random token and start the runner. It listens on port 8789.

   ```bash
   SHIBA_COMPUTESDK_PROVIDER=e2b E2B_API_KEY=... SHIBA_COMPUTESDK_RUNNER_TOKEN=... \
     node scripts/computesdk-runner.ts
   ```

3. On the Worker, set:

   ```bash
   SHIBA_SANDBOX_PROVIDER=computesdk
   SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1
   SHIBA_COMPUTESDK_PROVIDER=e2b
   SHIBA_COMPUTESDK_RUNNER_URL=https://<runner-host>
   SHIBA_COMPUTESDK_RUNNER_TOKEN=...   # the same token, as a secret
   ```

The [vendor table](https://github.com/opentoolsorg/shiba/blob/main/packages/sandbox/adapters/COMPUTESDK-MATRIX.md) in the repository shows what each vendor supports, and what nobody has tested. For prices, see [Sandbox costs](/docs/sandbox-cheapest-provider/).

## Choose the provider

Shiba uses the first of these that has a value:

1. The task.
2. The employee.
3. The workspace, in **Settings → Sandbox**.
4. The deployment, in `SHIBA_SANDBOX_PROVIDER`.

**Settings → Sandbox** also shows what each provider can do.

## Settings

With Alchemy, a value in `.env` has no effect for these names. Add the name in `alchemy.run.ts`. See [Where to put a setting](/docs/configuration/#where-to-put-a-setting).

| Setting | Default | What it does |
| --- | --- | --- |
| `SHIBA_SANDBOX_PROVIDER` | `cloudflare` | The provider to use |
| `INSTANCE_TYPE` | `standard-3` | Size of the Cloudflare container |
| `SHIBA_SANDBOX_TIMEOUT_MS` | `900000` (15 minutes) | Default time limit for one command |
| `SHIBA_SANDBOX_EGRESS_ALLOWLIST` | Unset | More host names that a Cloudflare run can reach, separated by commas |
| `SHIBA_SANDBOX_ENV_PASSTHROUGH` | Unset | `KEY=value` pairs for commands, separated by commas. Never put a secret here |
| `SHIBA_SANDBOX_REGION` | Unset | A region hint. No built-in provider uses it yet |
| `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS` | Off | Lets Shiba load a provider with no traffic control |
| `SHIBA_SANDBOX_PLUGIN` | Unset | A module that adds [your own provider](/docs/sandbox-custom-provider/) |
| `SHIBA_DOCKER_SANDBOX_IMAGE` | `shiba-sandbox:local` | Image for `docker-local` |
| `SHIBA_DOCKER_PREVIEW_HOST` | `127.0.0.1` | Reserved. `docker-local` has no preview links |
| `SHIBA_COMPUTESDK_PROVIDER` | `e2b` | The ComputeSDK vendor |
| `SHIBA_COMPUTESDK_RUNNER_URL`, `SHIBA_COMPUTESDK_RUNNER_TOKEN` | Unset | Address and secret of the ComputeSDK runner |

> **Warning.** Each host that you add to `SHIBA_SANDBOX_EGRESS_ALLOWLIST` is a place where a run can send data. Add only hosts that you trust.

## Related

- [Write your own provider](/docs/sandbox-custom-provider/): add an adapter.
- [Security](/docs/security/): what a run can reach.
- [Your computers](/docs/remote-access/): run tasks on a machine that you own.
