---
title: What "open source" should mean for AI agents
description: For AI agents, publishing code is not enough. The parts that decide what the agent may do should be readable, runnable, and checkable.
pubDate: 2026-11-13
updatedDate: 2026-12-22
category: note
summary: An open-source agent should let you read the rules that govern it, run it on your own infrastructure, and check its claims against dated evidence.
---

![Open transparent glass console showing its rule cards beside a row of dated evidence tiles](/blog/what-open-source-should-mean-for-ai-agents.webp)

This note argues for a stricter reading of "open source" when the software is
an AI agent. The test we use for Shiba is whether you can read the rules that
govern what the agent may do, run it where you choose, and check its claims
yourself. Code on a public repository is the starting point for that, not the
whole of it.

The reason is simple. An agent acts on your behalf. Its value and its risk
both live in the decisions about what it may touch, when it must stop, and
where your credentials go. If those decisions are hidden, the licence on the
rest of the code tells you very little.

## What is different about agents

Ordinary open-source software does what its code says. You can read a function
and know what it will do with its inputs.

An agent adds a model in the middle. The model is usually not something you
can read, and its behaviour varies between calls. What you can read is
everything around it: the instructions it is given, the tools it can call, the
checks applied before a tool runs, and the boundaries around credentials and
network access.

That surrounding layer is where openness matters most. It is the part that
stays fixed while the model changes, and it is the part a security reviewer
can actually audit.

## Four things that should be open

### The control plane

The code that decides whether an action runs should be public. In Shiba that
includes the approval flow, the tool policy levels, and the rule that a person
approves the exact request before a workspace run starts. The [approvals
guide](/docs/approval-gates/) describes these rules, and the code that enforces
them is in the public repository under AGPL-3.0-only.

You should be able to find the place where a write is refused, not only read a
promise that it will be.

### The credential boundary

Where keys live is a design decision with consequences. Shiba's documented rule
is that model and GitHub credentials stay out of the container by default.
Model keys sit on the Worker or in your AI Gateway. The Worker attaches the
GitHub token at egress, scoped to the one approved repository. The [security
page](/docs/security/) lists the exceptions, such as environment variables that
you add to a run. It also names the source files that handle outbound traffic,
and [credentials that never enter the
container](/blog/credentials-that-never-enter-the-container/) walks through it.

An open-source agent that you cannot inspect at this layer asks for the same
trust as a closed one.

### The instructions

Employee roles are prompts. Prompts shape behaviour as much as code does, so
they should be readable too. Shiba's role templates are plain files in the
repository: each pack has a `template.json`, an `INSTRUCTIONS.md`, and up to
three skills, described in the [templates guide](/docs/templates/). You can
read what a template tells the model before you hire it, and change it.

Imported instructions are content to inspect. When you import an agent from
another tool, Shiba runs no package code, hooks, or install scripts. It shows the
translated instructions and warnings, and creates nothing until a person checks
the review box.

### The evidence

The most neglected part of openness is the record of what has been verified.
A project can publish all of its code and still overstate what works.

Shiba keeps dated verification records in the repository and a [product status
page](/docs/product-status/) that separates what the source supports from what
has been proven live. Some of it is uncomfortable to say: that a listed
integration is not a connected account, and that no complete live run on a cloud
installation is on record yet. Publishing those limits is part of being open.

## What open source does not give you

It is worth being exact about the limits, because "open source" gets used as a
proxy for things it does not guarantee.

**It does not open the model.** Shiba does not ship model weights or a local
model server. It calls the providers you configure. The model's behaviour is
still governed by that provider and its terms.

**It does not make the software safe by default.** Readable code makes review
possible. Someone still has to do the review, configure identity in front of
the dashboard, and choose who can approve work. The security page is direct
about this: an obscure URL is not protection.

**It does not make running it free.** The software costs nothing. Hosting and
model usage do, and you pay those providers directly. See [what AI agents cost
to run](/blog/ai-agent-costs/).

**It does not mean multi-tenant isolation.** Each installation is
account-owned. Shiba does not provide cross-customer isolation inside one
installation, and the docs say so.

## Why AGPL

Shiba is licensed AGPL-3.0-only. The practical effect of the AGPL, compared
with more permissive licences, is that if someone modifies the software and
lets users interact with it over a network, those users are entitled to the
modified source.

For agent software that matters. The interesting changes to an agent platform
are often in the control plane: a looser approval rule, a new tool, a
different place to store credentials. Under the AGPL, a hosted fork that
changes those rules has to make the changes available to the people using it.

There is a trade-off. Some organisations have policies against AGPL software,
and the copyleft terms are a real consideration if you plan to modify and offer
the software to others. For those cases, a paid [commercial
licence](/licensing/) covers the same code under separate terms. It starts only
with a signed agreement, and its price is not decided yet.

## Running it yourself is part of the point

Openness is partly about reading and partly about control. Shiba is
self-hosted: it runs in your Cloudflare account by default, and the sandbox
layer has adapters for other backends, with honestly documented limits on what
each one enforces. Your run records, approval history, and captured files sit
in storage you own.

That changes what you can do when something goes wrong. You can read the audit
rows, inspect the approval payload, and compare them with the code that
produced them. [Why self-host a coding
agent](/blog/why-self-host-a-coding-agent/) makes the longer argument.

It also costs you something. You configure the gateway, the identity layer, the
approver lists, and the integrations. Nobody else will notice if a setting is
wrong. If nobody can take on that work, a self-hosted agent may be more
responsibility than it is worth.

## A short test for any agent project

If you are evaluating an open-source agent, these questions get past the
licence badge quickly.

- Can you find the code that decides whether a write or send runs?
- Can you see where credentials are stored and where they are attached?
- Are the instructions given to the model readable files you can change?
- Is there a dated record of what has been tested live, and what has not?
- Can you run the whole thing on infrastructure you control?

A project that answers yes to all five is open in the way that matters for
agents. A project that answers yes to the first question only has published
its code.

## Try it

Read the source and the [product status page](/docs/product-status/), then
deploy your own instance with the [self-hosting guide](/docs/self-hosting/). If
you want to see the product before running it yourself, open
[app.tryshiba.dev](https://app.tryshiba.dev/tasks/) and choose **Ask for
access**. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet.
