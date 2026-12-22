---
title: "Why self-host a coding agent: harness, model, and account"
description: Decide whether to run a coding agent in your own cloud account. See what you control, what it costs you in work, and when it is the wrong choice.
pubDate: 2026-09-19
updatedDate: 2026-12-22
category: note
pattern: what-is-what-could-be
summary: Three things that self-hosting should give you, what you take on in return, and a way to decide.
---

![Three glass pillars holding up a floating terminal platform](/blog/why-self-host-a-coding-agent.webp)

This note helps you decide whether to run a coding agent in your own cloud account. It explains what you gain, what work you take on, and when a hosted tool is the better choice. The examples use Shiba, which you can run in your own Cloudflare account.

## What "self-hosted" should give you

The word covers very different products. Some let you run a program on your own machine, but the vendor still chooses the model and keeps the records. You do the hosting work and gain little control.

A useful test is to ask who controls three things: the harness, the model and the account.

**The harness** is the program that does the coding work, such as OpenCode, Claude Code or Codex. It decides how the agent reads files, runs commands and edits code.

**The model** is the AI that the harness calls. It has a price, a data policy and a level of quality.

**The account** is where everything runs. It holds the tasks, the approvals, the results and the bill.

If you control all three, you can change one without losing the others.

## How that works in Shiba

- **Harness:** you choose the coding agent for each task, or set a default. [Coding agents](/docs/claude-code/) lists them.
- **Model:** you connect your own provider account. Shiba supports several providers, so you can move when a price or a policy changes. You can also use a ChatGPT plan on your own installation.
- **Account:** the app, the stored data and the containers run in your Cloudflare account. The code is open source under AGPL-3.0-only, so you can read and change it.

You also choose who can sign in and who can approve work.

## An example

Suppose you run a software agency. One client allows only OpenAI models for its code. A second client allows only Anthropic models.

With a hosted tool that has one fixed model, you need two tools or two contracts. In your own installation, you choose Codex for the first client's tasks and Claude Code for the second. The approvals and the results for both stay in your account.

Later, a client asks who approved a certain change. You can look it up yourself. You do not need to ask a vendor for a record.

One limit matters in this example. An installation belongs to one account, and Shiba does not isolate different customers from each other inside it. Do not give two clients a login to the same installation and expect full separation.

## What you gain when something fails

Every coding agent fails sometimes. The question is what you can see.

In your own installation, you can read the approval, the status, the reason and the logs of your own server. You can check whether the problem was the model, the task or the setup. [What a failed run looks like](/blog/what-a-failed-run-looks-like/) shows what Shiba keeps.

Self-hosting does not make failures rare. It lets you look into them. It also means that nobody else fixes them for you.

## What it costs you

The software has no licence fee, but running it is not free.

**Money.** You pay Cloudflare for hosting. You need a Workers Paid plan. You also pay your model provider for each task. [What AI agents cost to run](/blog/ai-agent-costs/) helps you estimate this.

**Setup.** You create the database, storage, queues and sign-in protection. You add keys and choose approvers. You need a person who is comfortable with a command line and a cloud account.

**Care.** You install updates, watch the bill and plan backups. Shiba has no single command that backs up or restores a deployed installation.

**One host.** Cloudflare is the only host with a documented setup. You cannot move the installation to a different cloud today. Shiba also cannot run offline, because it needs the hosting account and a model provider.

**A size limit.** The default container has 2 virtual CPUs, 8 GiB of memory and 16 GB of disk. The coding agent has 15 minutes for one task. A very large repository or a slow build can be too much. Test your own repository early.

**A closed network.** A run can reach its model provider and the approved GitHub repository. It cannot install packages from npm during the run.

## What your data still touches

Self-hosting reduces the number of companies that see your code. It does not bring that number to zero.

The model provider receives the parts of your code that the agent sends. Cloudflare runs the installation. Apps that you connect receive what you send to them. Read the data policy of each one.

If no outside model may see your code, this setup does not solve that. Shiba does not include a model.

## When a hosted tool is better

Choose a hosted tool when most of these are true:

- You want to start today, and nobody can own the setup.
- One model and one coding agent are enough for you.
- Your clients and your own rules allow the vendor to hold the code and the records.
- You need a support contract for the service.

Choose your own installation when most of these are true:

- A client or a rule decides which model provider you may use.
- You want the approvals and the results in your own account.
- You want to read or change the code that runs your agents.
- Someone on your team can look after a cloud service.

If you are not sure, wait. You can learn most of what you need from a test with one repository.

## Where Shiba stands today

Shiba is in early access. You can deploy it, and tests cover its rules. No complete live run on a cloud installation is on record yet. That means approval, container, model, result and pull request in one dated test.

So treat your first installation as a test. Use a separate repository, not your main product.

## A small test that gives you an answer

1. Follow the [self-hosting guide](/docs/self-hosting/) with a test repository.
2. Write down how long the setup takes and who had to help.
3. Run one small task, such as a text fix. Leave pull requests off.
4. Reject one request, and check that no work starts.
5. After a week, look at the Cloudflare bill and the provider bill.

If the setup took too long, or nobody wants to own it, you have your answer. If you kept using it, go on to the [readiness checklist](/docs/readiness/) before you add real work.
