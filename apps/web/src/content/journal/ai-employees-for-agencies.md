---
title: Running AI employees for client work (agencies)
description: How an agency can separate client work, context, accounts, and costs when AI employees draft deliverables, and where one installation is not enough.
pubDate: 2026-12-04
category: guide
summary: Client separation, approvals, cost allocation, and delivery for agencies using AI employees, including when each client needs its own installation.
---

![Three sealed glass server pods behind partition walls linked to one approval console](/blog/ai-employees-for-agencies.webp)

This guide is for agencies and consultancies that want AI employees to draft client deliverables. It covers how to keep one client's context and accounts away from another's, how to allocate costs, and how to deliver work without leaking it. It also covers the point where a single Shiba installation stops being enough.

The sources are the [Security](/docs/security/), [Work with your team](/docs/team-workspaces/), [Context and memory](/docs/context-and-memory/), [Files and revisions](/docs/artifacts/), and [Costs](/docs/costs/) docs.

## The agency problem is separation

A product team uses AI employees on one company's work. An agency uses them on several companies' work at once, often with the same people and the same templates. The main risk is less about bad output and more about the right output reaching the wrong client: a fact from one client's brief in another's draft, a connected account granted too broadly, or a download link forwarded to the wrong inbox.

So the setup questions come before the prompting questions. Where does each client's work live, whose accounts does it use, and who can see the result?

## Decide the boundary first

Shiba has two levels of separation, and they are not equal.

| Boundary | What it separates | What it does not promise |
| --- | --- | --- |
| **Installation** | Everything: the Cloudflare account, provider keys, approver lists, data, and billing. | Nothing beyond your own account's controls. |
| **Team workspace** | Members, employee profiles, skills, workspace connections, and shared work within one installation. | Cross-customer multi-tenant isolation. |

The Security page is explicit: each installation is account-owned, and the application does not provide cross-customer multi-tenant isolation. Workspaces are a way to organize and scope work inside one installation. They are not a security wall between clients who do not trust each other.

A practical rule:

- If a client's contract requires their data to be isolated from other clients, or they want to own the infrastructure and keys, give them their own installation. Self-hosting in the client's Cloudflare account is one way to do that; see the [self-hosting guide](/docs/self-hosting/).
- If the work is lower sensitivity and the client is comfortable with your agency's infrastructure, one installation with a team workspace per client is simpler to run.

Approver lists such as `SLACK_APPROVERS` and `DASHBOARD_APPROVERS` are configured per installation, which is another reason a client with strict approval requirements may need their own.

## Set up a workspace per client

Within one installation, create a team workspace per client and use the workspace switcher before creating an employee, saving a skill, or starting work. Personal records stay personal; team records belong to the selected workspace.

Then grant access deliberately:

- **Members.** Invite only the people working on that client. Joining a workspace does not hand a member every connected account, the operator's model credentials, or billing.
- **Connections.** A workspace app account has its own owner or admin setup and consent. It never borrows a member's private account. Grant each employee access to the specific resources the job needs. See [Permissions and roles](/docs/permissions/).
- **Employees.** Use a template as a starting point, then adapt the instructions to the client. **Copy pack** and **Hire** let you reuse a well-tuned profile across workspaces without retyping it. Strip any client-specific detail before copying.

## Watch your private memory library

This is the trap most likely to catch an agency. Shiba's memory source library is owner-private: it belongs to your signed-in account, and selecting a team workspace does not make it team-readable or scope it to that client. Your Client A fact sheet is still in your library when you switch to Client B's workspace.

That is fine for privacy, and it means separation is your job. Two habits help:

- Name sources with the client in the title, so recall results make their origin obvious.
- Use memory projects, which group up to eight sources around a purpose, one per client engagement. Choosing the project in the task composer makes the context selection explicit and visible on the approval card.

Before approving any run that used private context, read the brief on the approval card for anything from the wrong client. The [context and memory guide](/blog/context-and-memory-for-ai-employees/) covers how snapshots are frozen at approval.

## Approvals and review

Every repository or artifact-workspace run waits for a person to approve the exact request, and publishing a pull request or sending from a mailbox is a separate approval. For agency work, decide in advance who approves for each client. An account manager may approve a draft run, while publication to a client's repository should be someone who knows that codebase.

Review the output before it goes to a client, not after. A file labeled **Captured** passed presence and size checks only, so read it for accuracy and for anything that belongs to another engagement. The checklist in [checking AI agent output](/blog/checking-ai-agent-output/) works well as a pre-delivery gate.

## Delivering the work

How you hand work over matters as much as how it was made.

- **Named deliverables** download only for people with authorized access to the run.
- **Artifact ZIP links** are signed and expire after seven days, but anyone with the complete link can download the archive before then. Treat the link like the files.
- **Chat attachments.** If a run starts in a supported Slack, Discord, or Telegram conversation, Shiba attaches captured files back there, and the chat platform controls who sees them. Start client runs only in conversations whose members may see the result.
- **Sharing a saved task** into a collaboration room creates an editable copy. It does not move the original, start execution, or grant access to the private sources behind it.

None of these sends anything to a client automatically. A draft stays a draft until someone delivers it.

## Allocating costs per client

Shiba itself is free software. Hosting and model usage are what you pay for, and agencies usually need to attribute those to clients.

If clients run their own installations, costs land in their own Cloudflare and provider accounts. Within a shared installation, the optional prepaid credits feature charges each workspace up front through Stripe, which maps naturally to a workspace per client. Credits pay for compute time and for models the installation pays for. Runs on a person's own provider key, a ChatGPT or Claude plan, or a paired computer do not draw on credits.

To quote a client before you have history, estimate from a pilot: run a few representative tasks, read token usage from your provider's dashboard, and multiply by current prices. Add hosting. Remember that planning can use model time before approval. More on the method in [what AI agents cost to run](/blog/ai-agent-costs/).

## When Shiba is not the right fit for an agency

If you need strong multi-tenant isolation inside a single shared deployment, Shiba does not offer it, and running an installation per client adds operational work. If your clients expect fully automated publishing to their channels, Shiba's separate publication approvals will feel slow. And if a client's main need is a role whose template is still unverified, such as sales or design, set expectations accordingly and check [Product status](/docs/product-status/).

It fits agencies that already review everything before it ships and want the separation to be explicit rather than assumed.

## Try it

Create a team workspace for one client in [the Shiba app](https://app.tryshiba.dev/tasks/), add a single employee with one granted connection, and run a draft task end to end. For a client that needs its own installation, start from the [self-hosting guide](/docs/self-hosting/). The [AI employees for agencies](/industries/agencies/) page lists example agency workflows.
