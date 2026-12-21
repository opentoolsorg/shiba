---
title: Sandbox costs
description: Compare what it costs to run Shiba tasks on Cloudflare or on your own computer, and see the hourly prices of other sandbox vendors.
---

This page helps you estimate the cost of the machine that runs a task. Model costs are separate. See [Costs](/docs/costs/).

## Short answer

| You want to | Use | Machine cost |
| --- | --- | --- |
| Run real tasks in the cloud | Cloudflare, the default | About $0.09 to $0.22 an hour, by size |
| Pay nothing for the cloud machine | [Your own paired computer](/docs/remote-access/) | Your own hardware |

You pay Cloudflare directly. A smaller `INSTANCE_TYPE` costs less. The current image needs `standard-2` or larger.

Shiba does not run coding tasks or file tasks on other providers, even if they cost less. They cannot keep your keys out of the sandbox. [Sandbox providers](/docs/sandbox-providers/#why-only-cloudflare-runs-tasks) explains why.

## Prices of all providers

These prices are from 2026-10-19. Check the vendor's page before you plan a budget.

| Provider | Price for one hour | Runs Shiba tasks |
| --- | --- | --- |
| Cloudflare Containers | About $0.09 to $0.22 ([prices](https://developers.cloudflare.com/containers/pricing/)) | Yes |
| E2B, through ComputeSDK | About $0.166 ([prices](https://e2b.dev/pricing)) | No, adapter tests only |
| Modal, through ComputeSDK | About $0.238 ([prices](https://modal.com/pricing)) | No, adapter tests only |
| `docker-local` | $0 on your hardware | No, adapter tests only |

A Worker cannot load ComputeSDK. You also need a Node host for its runner, and that host can cost money.

## Lower the cost

- Give a task a clear end, so that it finishes sooner.
- Cancel a run that you no longer need.
- Set a [spending limit](/docs/costs/#set-a-spending-limit) in Shiba, and a budget alert with Cloudflare.

## Related

- [Costs](/docs/costs/): model spend, limits and credits.
- [Sandbox providers](/docs/sandbox-providers/): what each provider can do.
- [Runtime costs and limits](/docs/runtime-limits/): time and size limits for a run.
