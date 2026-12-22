---
title: Implementation status
description: Find the code behind each part of Shiba, and see which parts still have no dated test against a real service or account.
---

This page is for developers. It shows where the main parts of Shiba are in the repository. It also lists what nobody has tested live.

**In the code** means that the path exists and has tests. **Live** means a dated record from a real account, container, model and GitHub. For the product view, read [Product status](/docs/product-status/).

## In the tree

| Part | Where |
| --- | --- |
| Task with approval, sandbox run, diff, optional pull request and review | `apps/backend/src/agents/orchestrator.ts` |
| Review findings, the review loop setting and its automatic merge request | `apps/backend/src/review/`, `apps/backend/src/api/v1/pulls-handler.ts` |
| Employee profiles (`/api/custom-agents`) | `apps/backend/src/custom-agents-routes.ts` |
| Employee chat, and questions between employees | `apps/backend/src/employee-runtime-do.ts` |
| Team rooms and handoffs | `apps/backend/src/collaboration-routes.ts` |
| Parallel runs and the Swarm desk | `apps/backend/src/den-routes.ts` |
| Browser test captures | `apps/backend/src/browser-e2e/capture.ts` |
| Linear webhook and agent sessions | `apps/backend/src/linear/` |
| Sandbox runtime (Cloudflare Sandbox SDK 1.0) and network rules | `apps/backend/src/sandbox/` |
| Sandbox providers: Cloudflare, `docker-local` and ComputeSDK | `packages/sandbox/src/` |
| Public API (`/api/v1`) and TypeScript SDK (`@shiba/sdk`) | `apps/backend/src/v1/`, `apps/backend/src/api/v1/`, `packages/sdk/` |
| Desktop app | `apps/desktop/` |
| Operator commands, such as `pnpm shiba dev` and `pnpm shiba doctor` | `scripts/shiba.ts` |

The review loop asks for a new review when it is on. With automatic merge on, it queues a merge approval. A person still approves the merge.

## Not live-verified

- One run with a real container, a live model and a live GitHub pull request on your own deployment.
- ComputeSDK providers, such as E2B, Daytona and Modal, against the network rules of Shiba.
- Slack, Microsoft Teams, Telegram, Discord and Linear against a real workspace.
- The review loop over several rounds.
- Pairing and running a task from the desktop app. The macOS release is not signed or notarized.

## Next

The [roadmap](https://github.com/opentoolsorg/shiba/blob/main/docs/plans/roadmap.md) holds the order of work. A dated live run comes first, and the other parts depend on it.

To record a live run, use the [receipt template](https://github.com/opentoolsorg/shiba/blob/main/docs/verification/P2-RECEIPT-TEMPLATE.md).

## Related

- [Architecture](/docs/architecture/) for how the parts fit together.
- [Readiness checklist](/docs/readiness/) to test an installation.
- [Contributing](/docs/contributing/) to change the code.
