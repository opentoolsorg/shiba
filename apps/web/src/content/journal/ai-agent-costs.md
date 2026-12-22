---
title: What AI agents cost to run, and how to estimate it
description: Where the money goes when an AI agent runs, which costs start before approval, and a method for estimating your own spend.
pubDate: 2026-11-09
updatedDate: 2026-12-22
category: guide
summary: The software is free; hosting and model usage are not. A practical way to estimate both before you scale up.
---

![Isometric glass cost meter filling with token tiles beside holographic spend charts](/blog/ai-agent-costs.webp)

Running an AI agent costs money in a few predictable places: model usage,
compute for the sandbox, storage, and the small background services that plan
and route work. This guide lists those places for a Shiba installation and
gives you a way to estimate your own spend from a short pilot, without relying
on anyone's published per-task price.

There is no fixed price per task. The [costs page](/docs/costs/) says so
directly, and this post will not invent one. What it can do is show you what to
measure.

## The software is free; running it is not

Shiba is free, open-source software under AGPL-3.0-only. You do not pay a seat
fee or a licence fee to use it.

When you run your own installation, you pay two kinds of providers directly:

- **Your hosting provider.** For the default deployment that is Cloudflare:
  Workers, Durable Objects, Containers, storage such as R2 and D1, and optional
  services such as Workers AI and Browser Rendering.
- **Your model providers.** API keys for Google, Anthropic, OpenAI, or another
  supported provider, or a ChatGPT plan sign-in on a self-hosted instance. The
  default model for the OpenCode harness is a Google Gemini model. See [model
  authentication](/docs/model-auth/) for the supported modes.

If you use a workspace someone else runs, ask them which services are
configured and how usage is paid for. Some installations charge prepaid
workspace credits through Stripe, which pay for computer time and models the
installation pays for. You can also add your own provider key in **Settings →
Providers**. Runs on your own key or plan do not use credits for the model, but
they still use credits for cloud computer time.

## Where the cost comes from

[Runtime costs and limits](/docs/runtime-limits/) lists the services a run can
touch. Grouped by what drives them:

| Cost driver | What makes it grow | Where to read the real number |
| --- | --- | --- |
| Model inference | Longer tasks, bigger context, more tool-call turns, larger models | Your model provider's usage page and AI Gateway logs |
| Container compute | How long the sandbox runs, and the instance size | Cloudflare Containers usage |
| Orchestration | Requests, Durable Object storage and execution | Workers and Durable Objects usage |
| Pre-approval checks | Planning and automation condition checks | Model or Workers AI usage, even when no run starts |
| Storage | Captured files, memory sources, run records | R2, D1, and Vectorize usage |
| Optional tools | Browser sessions, cloud computer time, media generation | The service each one uses |

Two of these are easy to miss.

**Planning happens before approval.** An approval gate stops a workspace run
from starting without permission. It does not make the planning that produced
the request free. The costs page is explicit: a run-approval gate is not a
guarantee of zero earlier model usage.

**Automation conditions can cost money on their own.** A condition such as
"run only for a bug report" may be evaluated before anything reaches a human.
That check sends event context to the configured condition service and can
incur usage even when no run starts. A noisy event source with a vague
condition is the most likely way to spend money with nothing to show for it.

## A method for estimating your spend

Published benchmarks rarely match your repository, your prompts, or your
model. A short pilot will tell you more. This is the method we suggest.

### 1. Pick a representative task set

Choose five to ten tasks that look like the work you plan to hand over. Include
a small one, a typical one, and one you expect to be hard. Write each brief as
you would in real use.

### 2. Run them one at a time

Run each task alone so its usage is easy to attribute. Note the model, the
harness, and the effort level, since all three change cost. Record whether the
task succeeded, failed, or needed revision.

### 3. Read the provider numbers

After each task, read:

- Model usage for the period, from your provider and the AI Gateway logs.
- Container time and Workers usage from your Cloudflare account.
- Any condition-check or planning calls that happened before approval.

Shiba's execution budget is based on **harness-reported** cost. Some runs report
no cost, and the figure is not an invoice. Use the provider invoices as the
source of truth and the harness number as a cross-check.

### 4. Compute cost per accepted result

Divide total spend by the number of results you actually kept. A cheap run you
had to discard is not cheap. This number is more useful than cost per run
because it accounts for revisions and failures.

As an example of the arithmetic, with placeholder values: if a pilot of eight
tasks cost an amount *T* across all providers, and six results were accepted,
your working figure is *T* divided by six. Multiply that by the tasks you
expect per month, then add a margin for the planning and condition checks that
never became runs.

### 5. Repeat after any change

Changing the model, the harness, the effort level, or the size of the tasks
invalidates the estimate. So does adding an automation. Run a short pilot again
rather than scaling the old figure.

## Controls that limit spend

These controls exist in the current source. None of them is a hard cap on every
account charge, and the docs say so.

- **Concurrency.** The orchestrator allows five active runs by default, or ten
  with elevated concurrency enabled.
- **Run timeout.** A sandbox harness execution stops after 15 minutes. A runaway
  task cannot run for hours.
- **Spending limits.** In your personal workspace, open **Analytics** and find
  **Spending limits**. Set the most to spend for each day, month, or run. Then
  choose whether Shiba stops the run or pauses it and asks you.
- **Daily container budget.** An operator can set
  `SHIBA_DAILY_CONTAINER_BUDGET_USD`. It blocks new starts when harness-reported
  usage reaches the threshold. It cannot stop costs already incurred or account
  for runs with no reported cost. With an Alchemy deploy, this value in `.env`
  does not reach the Worker. See [configuration](/docs/configuration/).
- **Automation request limit.** Each automation defaults to 20 requests per UTC
  day.
- **Emergency stop.** `SHIBA_HOSTED_PROVIDER_KILL_SWITCH=1` stops AI Gateway
  provider traffic and gateway-backed runs. It does not stop Workers AI
  features, so stop the deployment if those must halt too.
- **Prepaid credits.** When the workspace credit balance reaches zero, new runs
  do not start and running ones stop until someone adds credits. By default this
  includes runs on your own key, a plan, or a paired computer. An operator can
  [change this for plans and paired computers](/docs/costs/#turn-on-credits).

Set budgets and alerts at your model provider and in Cloudflare as well. Those
are the only limits that see the full bill.

## Habits that keep costs predictable

Most overspend comes from task shape rather than configuration.

- **Keep tasks small.** A focused brief produces a shorter run and a result you
  can review quickly. [Write a brief for an AI
  employee](/blog/write-a-brief-for-an-ai-employee/) covers how.
- **Read the approval card.** It shows the model, harness, and work target. A
  run approved on a larger model than you intended costs more.
- **Be specific in automation conditions.** Narrow conditions mean fewer paid
  evaluations.
- **Reject early.** If a request is wrong, rejecting it costs only the planning
  already done. Approving and discarding costs the whole run.
- **Pick the model per task.** Not every task needs the largest model. [What an
  agent harness is](/blog/what-is-an-agent-harness/) covers how a harness and a
  model work together.

## When self-hosting is not the cheaper option

Running your own installation means you pay for the platform plan, the
infrastructure, and someone's time to operate it. The default deployment needs
a Workers Paid plan for Containers and Durable Objects. For a team that runs a
handful of tasks a month, that fixed overhead may outweigh any saving.
Self-hosting is usually chosen for control over data, credentials, and model
choice, and cost should be measured rather than assumed.

Shiba has no measured price for one task in the cloud, and no complete live run
is on record yet. The [product status page](/docs/product-status/) says what is
tested. Your pilot is the first real measurement for your setup.

## Try it

Pick three tasks from your backlog and run them on
[app.tryshiba.dev](https://app.tryshiba.dev/tasks/) or on your own installation
from the [self-hosting guide](/docs/self-hosting/), then read the provider
usage for each. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. For the ways to pay for models,
see [paying for models](/blog/api-keys-vs-subscriptions/).
