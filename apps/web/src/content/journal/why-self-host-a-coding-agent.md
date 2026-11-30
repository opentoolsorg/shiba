---
title: What does a self-hosted AI coding agent really mean?
description: Learn what self-hosting controls for an AI coding agent, what Shiba keeps in your account, and which provider, security, and setup responsibilities remain yours.
pubDate: 2026-09-19
updatedDate: 2026-11-30
category: note
summary: Self-hosting shifts control of the deployment, but provider access, security, cost, and verification still need attention.
---

![A self-hosted workspace with its runtime and model connections](/blog/why-self-host-a-coding-agent.png)

A self-hosted AI coding agent runs in infrastructure you control, but that does not make every dependency yours. The app, task data, model provider, credentials, and approval process can each have a different owner.

Shiba is open source under AGPL-3.0-only and is designed for deployment in an account you manage. Hosting and model usage still cost money, and supported connections need to be configured and tested.

## What self-hosting moves under your control

With Shiba, you operate the Worker and its account-owned state, configure the supported model and repository connections, and manage who can approve workspace runs. That differs from sending every task to a hosted service operated by another party.

The deployment is single-tenant and account-owned. Do not read that as a claim of complete multi-tenant isolation or as a guarantee that every provider request stays inside your account.

## What you still need to configure

A self-hosted deployment needs identity and access controls, provider credentials, repository permissions, and limits that fit the work. Review the [self-hosting guide](/docs/self-hosting/) and [security guide](/docs/security/) before exposing an installation to a team.

The provider remains a separate service. Model usage can be billed by the provider, and model requests require a supported authentication path. The [model authentication guide](/docs/model-auth/) describes the available modes and their different credential boundaries.

## What self-hosting does not guarantee

Running the code in your account does not prove that a live model request, sandbox run, or external integration works. Unit tests cover specific code paths; they do not replace acceptance against the accounts and repositories you intend to use.

Self-hosting also does not remove retention or cleanup questions. Read the product's current limits and verification record before relying on data deletion, provider behavior, or run cancellation.

## Is a self-hosted AI coding agent right for your team?

It can fit a team that wants to operate its own deployment and review its own approval records, and that can maintain provider access and security settings. It may be a poor fit if you need a managed service, turnkey integrations, or verified production behavior without running an acceptance test.

Check the dated [Readiness page](/docs/readiness/) before deployment. For harness and provider choices, see [how to choose a coding harness and model](/blog/harness-and-model-choices/).
