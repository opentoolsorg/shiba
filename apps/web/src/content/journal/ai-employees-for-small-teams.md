---
title: AI employees for small teams and startups
description: How a small team can start with one AI employee, keep review cheap, and decide whether to self-host Shiba or use a shared workspace.
pubDate: 2026-12-03
category: guide
summary: A starting plan for teams of a few people, covering the first employee, the first tasks, what it costs, and when Shiba is the wrong tool.
---

![Single compact glass console with a holographic helper cube and three task cards](/blog/ai-employees-for-small-teams.webp)

This guide is for teams of a few people who want AI employees to take on real work without adding a new job called "managing the AI." It covers how to pick a first employee and first tasks, how to keep review fast, what you will pay for, and when Shiba is a poor fit.

The details come from the [AI employees](/docs/employees/), [Costs](/docs/costs/), [Work with your team](/docs/team-workspaces/), and [Product status](/docs/product-status/) docs.

## What a small team actually needs

Small teams have two constraints that larger ones can paper over. Nobody has spare hours to babysit a tool, and nobody wants a surprise invoice. So the useful questions are narrow: which tasks can an AI employee draft well enough that reviewing them is faster than doing them, and how do you stop the cost and the risk from drifting?

Shiba's shape suits that. Every workspace run waits for a person to approve the exact request, publishing is a second decision, and the software itself is free. The flip side is that someone has to approve each run, and someone has to run or have access to an installation.

## Pick one employee and one kind of task

Start with a single employee whose output you already know how to judge. The four core templates are engineering, marketing, research, and operations. Sales, product, design, and QA templates also exist, though Shiba's own product contract notes that their full journeys have not been verified yet, so treat them as starting text rather than proven workflows.

Good first assignments for a small team, by role:

| Role | A first task that is easy to review |
| --- | --- |
| Engineering | Fix one specific bug and add a test for it. |
| Marketing | Draft a launch brief and three announcement options from product notes you supply. |
| Research | Answer one question with cited evidence and a list of what remains uncertain. |
| Operations | Turn a process you already run into a checklist or handoff document. |

Each of these produces something you can check in a few minutes: a diff with a test, a brief against your notes, a report against its sources, a checklist against how you actually work. Avoid starting with open-ended tasks like "improve our onboarding," where you cannot tell a good result from a plausible one.

## You do not need GitHub to start

A common assumption is that AI employees are for code. In Shiba, an **artifact workspace** creates reviewable files without a repository, so a marketing or operations employee can return a Markdown brief, a CSV, or a set of files under `out/` with no GitHub setup at all. Use a **repository task** when the work belongs in a codebase, and **employee tools and supplied context** when it needs an app account you have explicitly granted.

For the files, name what you expect in the task. Named deliverables let Shiba confirm a file was actually produced, and a missing file fails the run instead of returning something partial. [Files and revisions](/docs/artifacts/) lists the formats and size limits.

## Keep review cheap

Review is where small teams either save time or lose it. Three habits help.

**Write the brief once, then reuse it.** A clear brief states the outcome, the audience, the sources, and how you will judge the result. Put the parts that repeat into the employee's instructions or a [skill](/docs/skills/) so you are not retyping them. The post on [writing a brief for an AI employee](/blog/write-a-brief-for-an-ai-employee/) has a template.

**Keep tasks small.** A diff you can read in five minutes gets reviewed properly. A diff you need an hour for gets skimmed. If a task comes back too large, reject it and split it.

**Approve where you already are.** If your team lives in Slack, an authorized teammate can decide from a Slack card instead of opening another dashboard. See [approvals in Slack](/blog/approvals-in-slack-not-another-dashboard/).

## Recurring work still needs a person

[Automations](/docs/automations/) can request work on a schedule or from an event. They cannot approve it. Every allowed workspace run from an automation still waits for a human, and each automation has a daily request limit, 20 per UTC day by default. For a small team that means a weekly report request is cheap to set up, but somebody still clicks approve each week. Plan for that rather than expecting a fully unattended loop.

## What it costs

Shiba is free, open-source software under AGPL-3.0. You pay for two things:

- **Hosting.** On Cloudflare, that covers Workers, Durable Objects, container time for runs, and storage. If you use a teammate's or a provider's installation, ask whoever runs it how usage is paid for.
- **Models.** Provider API usage through AI Gateway, or a ChatGPT plan sign-in on a self-hosted instance.

There is no fixed price per task. Planning can use some model time before you approve a run, and the approval gate does not make that free. A sensible way to estimate: run five or ten typical tasks, read the token usage in your provider's dashboard, and multiply by current prices. Then set provider-side budgets and alerts. Shiba's optional daily container budget is a useful guardrail, but it relies on harness-reported costs and is not a full invoice. The post on [what AI agents cost to run](/blog/ai-agent-costs/) walks through the estimate in more detail.

## Self-host or use a shared workspace

If one person on the team is comfortable with Cloudflare and `wrangler`, self-hosting gives you an installation in an account you own, with your own provider keys and your own approver lists. The [self-hosting guide](/docs/self-hosting/) covers setup.

If nobody wants to run infrastructure, use a workspace someone else operates and keep in mind that its operator controls model connections, hosting, and billing. Either way, joining a team workspace does not hand a member the operator's model credentials or every connected account. Access is granted separately.

## Where small teams get stuck

- **Granting too much on day one.** Connect one account, grant one employee access to one resource, and check a small read before approving any write. The [permissions guide](/docs/permissions/) explains the layers.
- **Expecting employees to coordinate.** Multiple employee profiles do not hand work to each other or share private conversations automatically. Named employee-to-employee coordination is review-only today. One person routes the work.
- **Trusting "Captured" as "correct."** A captured file passed presence and size checks. It still needs reading. See [checking AI agent output](/blog/checking-ai-agent-output/).

## When Shiba is the wrong fit

Shiba is a poor match if you want work to happen with no human decision in the loop, since every workspace run waits for approval by design. It is also a stretch if nobody on the team can operate an installation and you have no shared workspace to join, or if the role you care about most is one of the templates that has not been verified yet and you need it to work reliably today. Check [Product status](/docs/product-status/) for what depends on your setup.

It fits well when you want a draft-first workflow, you are comfortable reviewing, and you would rather own the infrastructure and the keys than rent them.

## Try it

Create one employee in [the Shiba app](https://app.tryshiba.dev/tasks/), give it a single artifact-workspace task with a named output file, and review the result before trying a second task. To run your own installation, start with the [self-hosting guide](/docs/self-hosting/). The [AI employees for startups](/industries/startups/) page lists example tasks for a lean team.
