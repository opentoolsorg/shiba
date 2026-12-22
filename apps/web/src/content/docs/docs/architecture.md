---
title: Architecture
description: See how a request moves from a person to an approved, reviewable result, where the work runs, and where to find each part in the source code.
---

This page is for people who host Shiba or change its code. It shows the path of one request, the parts that handle it, and the limits between them.

Shiba runs in your own Cloudflare account. The dashboard and your chat channels send requests to one Cloudflare Worker. The Worker keeps the conversation, waits for approvals, starts the work and records the result.

## From request to result

1. **You ask.** You pick an employee, describe the result, and add context. For work that makes files, you choose a repository or an artifact workspace. An app task uses the accounts and resources that the employee was granted.
2. **Shiba asks you.** It records the task and shows an approval with the exact task, target and settings. No sandbox starts at this point.
3. **The work runs.** After you approve, the orchestrator sends the task to a place that can run it. For a sandbox run, a [coding agent](/docs/claude-code/) works in its own container.
4. **You review.** You read the answer, the files, the changes and the evidence. To publish a pull request is a separate decision.

A marketing brief, a research report, a checklist and a code change all follow the same path. The employee's instructions and tools shape the work.

## The workspace

| Part | What it does |
| --- | --- |
| **Employees** | Hold a role, instructions, a model connection and task defaults. |
| **Chats and work** | Keep conversations, tasks, results and review decisions together. |
| **Skills** | Hold instructions that you can reuse. |
| **Connections and tools** | Make connected services available, within each employee's permissions. |
| **Automations** | Request work on a schedule or an event. Each run waits for a person's approval. |

A role does not give access to a service. Access depends on your installation, the connected account and the employee's tool policy. See [Connections](/docs/connections/).

## Where state and credentials live

| What | Where it lives |
| --- | --- |
| Tasks, approvals and run state | Durable Objects, one orchestrator for each person or workspace scope |
| Accounts, permissions and the audit log | A D1 database |
| MCP tokens and API keys, as hashes | A KV namespace |
| Attachments and files | R2 buckets |
| Model and subscription credentials | The Worker or your AI Gateway, never the sandbox |

The Worker adds the real credential to a request as it leaves the sandbox. The sandbox holds only a placeholder. A run cannot reach GitHub until a person approves one repository, and it can reach only that one. See [Security](/docs/security/) for each limit.

## Where work can run

| Place | Status |
| --- | --- |
| Cloudflare sandbox | The default. |
| Your own paired computer | Needs setup. See [Your computers](/docs/remote-access/). |
| Another sandbox provider | For adapter development only. Shiba refuses coding tasks there. See [Sandbox providers](/docs/sandbox-providers/). |

A connected provider or a listed app is not proof that it works with your account. Test the workflow you need. [Product status](/docs/product-status/) lists the current limits, and [Readiness](/docs/readiness/) says what has been verified.

## Source map

| Area | Where to look |
| --- | --- |
| Dashboard and navigation | `apps/frontend/src/app.tsx` and `apps/frontend/src/components/` |
| Worker routes and sign-in | `apps/backend/src/index.ts` and `apps/backend/src/request-auth.ts` |
| Orchestration and approvals | `apps/backend/src/agents/orchestrator.ts` |
| Coding agents | `apps/backend/src/harness/` |
| Sandbox runs and network rules | `apps/backend/src/runtime.ts` and `apps/backend/src/egress.ts` |
| Sandbox providers | `packages/sandbox/` |
| Employee templates | `packages/shared/src/agent-templates.ts` |
| API contract | `apps/backend/src/v1/openapi.json` |

## Related

- [Local development](/docs/local-development/): run Shiba on your machine.
- [Security](/docs/security/): the limits in detail.
- [API reference](/docs/api/): call Shiba from your own code.
