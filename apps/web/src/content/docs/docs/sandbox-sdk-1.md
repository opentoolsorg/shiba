---
title: Move to Sandbox SDK 1.0
description: Upgrade an older Shiba installation to Sandbox SDK 1.0, test the move locally and on a staging Worker, and avoid a change you cannot undo.
---

This page is for people who host a Shiba version that used Sandbox SDK 0.12. The current code uses **Sandbox SDK 1.0**. A new installation does not need these steps.

> **You cannot go back.** You cannot undo this deploy on a live Worker. A rollback to 0.12 fails, or it deploys code that cannot start containers. Read [Cloudflare's migration guide](https://developers.cloudflare.com/sandbox/sdk/migrate/plan-the-move/) and test first.

Plan for these effects:

- Running commands stop. Let active runs finish before you deploy.
- Files in old containers do not move to new ones.
- The old container application keeps running, and Cloudflare keeps billing for it. Delete it with `npx wrangler containers delete` when you no longer need it. This deletes its files.

## What changes

- Your Worker now owns the `Sandbox` Durable Object. It starts the container and handles commands, files, previews and snapshots.
- The `@cloudflare/sandbox` package supplies only file helpers.
- The Worker still controls all outgoing traffic. The code is in [`egress.ts`](https://github.com/opentoolsorg/shiba/blob/main/apps/backend/src/egress.ts).

The security rules stay the same:

1. A person approves before a container starts.
2. No GitHub token or provider key enters the container.
3. A run can reach only the hosts that its task needs.
4. A run can reach only the one repository that you approved.
5. The Worker posts reviews. The container cannot write to GitHub.

## Test on your machine

You need Docker.

1. Run `pnpm install && pnpm build`.
2. Start the Worker with `npx wrangler dev --config apps/backend/wrangler.jsonc`.
3. Send a small task. Check that no container starts before you approve it.
4. Approve the task. Check that a container starts and that you get a diff.

The repository has scripted versions of these checks. See `task-submit-and-approval` and `sandbox-run-and-diff` in [`.cursor/skills/verify-shiba`](https://github.com/opentoolsorg/shiba/tree/main/.cursor/skills/verify-shiba).

## Test on a staging Worker

1. Copy `apps/backend/wrangler.jsonc` to a staging file, for example `wrangler.staging.jsonc` in the same folder.
2. In the copy, remove `routes` and set `workers_dev` to `true`. If you keep `routes`, the copy tries to take your live domain.
3. Change the other names that the table below lists.
4. Deploy with `npx wrangler deploy --config apps/backend/wrangler.staging.jsonc`.
5. Use a test repository. Publish one pull request and run one review.
6. Move your live Worker only after these checks pass.

> **A plain copy still points at your live installation.** Change every setting in this table before you deploy.

| Setting in the copy | Change it to |
| --- | --- |
| `name` | A new Worker name. The `--name` option does not rename the container application |
| `containers[].name`, and the `container` value of `Sandbox` under `exports` | One new name, the same in both places |
| `WORKER_HOSTNAME`, `BETTER_AUTH_URL` | The staging hostname, and `https://` with that hostname |
| `kv_namespaces`, `d1_databases`, `r2_buckets` | A separate namespace, database and buckets |
| `vectorize[].index_name` | A separate index |
| `queues.producers` and `queues.consumers` | Separate queues, with their own dead-letter queues |
| `workflows[].name` | A new name for each workflow |

Shiba knows its queues by name. For the ingest, webhook and email queues, use `shiba-ingest-dogfood`, `shiba-webhooks-dogfood` and `shiba-email-dogfood`. With another name, Shiba drops the messages. `apps/backend/wrangler.dogfood.jsonc` shows a complete set of separate names.

## Versions

| Component | Version |
| --- | --- |
| `@cloudflare/sandbox` | `1.0.3` |
| `wrangler` | `4.136.0` or newer. The repository uses `4.172.1` |
| `sandbox-shim` in the Dockerfile | From the `cloudflare/sandbox:1.0.3` image |
| Base image in the Dockerfile | `cloudflare/sandbox:0.12.9-opencode` |

## Related

- [Deployment](/docs/deployment/): deploy and roll back.
- [Sandbox providers](/docs/sandbox-providers/): where Shiba can run a task.
- [Security](/docs/security/): what a run can reach.
