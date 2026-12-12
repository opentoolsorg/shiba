---
title: "What is an agent harness? Parts, limits, and how to choose"
description: An agent harness is the program that runs a model in a loop with tools. Here is what it does, what it does not do, and where Shiba draws the line.
pubDate: 2026-11-28
category: guide
summary: The parts of an agent harness, how the harness differs from the model and the control plane, and how Shiba treats harnesses as swappable.
---

![Glass chassis cradling a glowing model core with swappable modules around it](/blog/what-is-an-agent-harness.webp)

An agent harness is the program that wraps a language model so it can do multi-step work: it sends the model a task, gives it tools, runs the tool calls the model asks for, feeds the results back, and decides when to stop. This guide explains the parts of a harness, what a harness is not responsible for, and how Shiba treats the harness as one swappable piece inside a larger system.

If you have used a coding agent from a terminal, you have used a harness. The model is the reasoning engine. The harness is everything that turns that engine into something that can read files, edit code, and run tests.

## The parts of a harness

Most harnesses, whatever their branding, contain the same five parts.

**The loop.** The harness sends a prompt, reads the model's response, and if the response contains a tool call, executes it and sends the result back. It repeats until the model says it is finished or a limit is hit. This loop is the defining feature; without it you have a chat completion.

**The tool set.** A harness exposes a fixed list of things the model can do. For a coding harness these are typically read a file, write or edit a file, list a directory, search, and run a shell command. The tool set is the harness's surface area. Everything the agent can affect goes through it.

**The prompt and context assembly.** The harness decides what the model sees on each turn: the system prompt, the task, file contents, previous tool results, and any project conventions. Much of the practical quality difference between harnesses comes from here, in what they include and what they trim when context runs short.

**The stopping rules.** A harness needs to know when to stop: the model declares completion, a turn cap is reached, a timeout fires, or the same action keeps repeating. Without stopping rules an agent can loop until it runs out of budget.

**The event stream.** Good harnesses report what they are doing as structured events: tool calls, outputs, errors, and a final summary. That stream is how anything outside the harness knows what happened.

## What a harness is not

It is easy to treat the harness as the whole product, because it is the part you interact with. It is worth being precise about what a harness does not do.

**It is not the model.** The same harness can drive different models, and the same model can be driven by different harnesses. When a run goes wrong, it helps to ask which one failed: did the model reason badly, or did the harness give it the wrong context or tools?

**It is not the sandbox.** A harness runs somewhere. Running it on a developer laptop with full access to the home directory is a very different risk from running it in a container with restricted network access. The harness itself usually does not decide that.

**It is not the approval system.** Most harnesses can ask for permission before running a command, but that permission prompt lives inside the process being controlled. A control that the agent's own runtime administers is weaker than one enforced outside it.

**It is not the credential holder.** If the harness needs a provider API key in its environment, then anything the harness runs can read that key too.

## How Shiba draws the line

Shiba's architecture treats the harness as a pluggable coding CLI inside the repository execution lane. In the words of the [architecture map](https://github.com/opentoolsorg/shiba/blob/main/ARCHITECTURE.md), it is "not the center of the product and not required for ordinary employee chat." The control plane around it owns identity, workspace scope, approval, lineage, evidence, cancellation, and publication.

In practice that split looks like this:

| Concern | Owned by the harness | Owned by Shiba around it |
| --- | --- | --- |
| The model loop and tool calls | Yes | No |
| Which harness and model run | No | Chosen per run, shown on the approval card |
| Whether the run starts at all | No | Human approval before the sandbox starts |
| Network access | No | Deny-by-default sandbox egress |
| Provider credentials | No | Attached at the egress boundary; the container gets a dummy key |
| Commands the runtime itself executes | No | Exec allowlist |
| Publishing changes | No | Separate approval of the captured changes |

Several consequences follow.

**Harness and model are chosen per run.** The dashboard and the delegation tool accept a harness and model for each run, overriding the deployment default. Unsupported harness and model pairs are rejected while preparing the approval, before anything executes. The [coding harnesses page](/docs/claude-code/) lists what is installed, and [harness and model choices, and what they do not tell you](/blog/harness-and-model-choices/) covers the trade-offs of choosing.

**The harness never holds the real key.** Provider-backed harnesses receive a dummy key inside the container. Real credentials are attached at the sandbox egress boundary through AI Gateway. [Credentials that never enter the container](/blog/credentials-that-never-enter-the-container/) walks through how.

**The network is closed by default.** Sandbox egress starts deny-by-default and opens only for approved destinations. For most harnesses only the provider and GitHub hosts are reachable, so `npm install` inside a run is refused. That limits what a confused or manipulated agent can reach, and it also means tasks that need fresh dependencies must use what is in the image or an offline setup step.

**The run has outer limits.** The sandbox harness execution timeout is 15 minutes, and capture limits apply to the diff and changed files. These are in [runtime limits](/docs/runtime-limits/). A harness's own stopping rules still apply inside those bounds.

## A harness Shiba ships itself

Shiba includes its own small harness, called the Shiba agent (`builtin`). It exists so a task can run on a supported API-key model that has no first-party coding CLI. At run time it writes a self-contained script into the sandbox and runs it with `node`. The model gets a fixed tool set confined to the workspace: read, write and edit files, list a directory, search, run a command with a per-command timeout, and finish. There is a hard cap on model turns. It runs only in the cloud sandbox.

It is a useful illustration of how small the core of a harness can be. The [Shiba agent page](/docs/agents/shiba-agent/) has the details.

## Choosing a harness

Since the control plane is the same whichever harness runs, the choice comes down to practical questions:

- **Which models do you have access to?** Some harnesses are tied to one provider's models; others route to several.
- **What does your team already know?** A harness your engineers use locally produces output they recognise and can debug.
- **Does it support the reasoning effort you need?** Shiba exposes effort levels only where the selected harness can pass them through; see [task settings](/docs/task-settings/).
- **Has it been verified in your setup?** Harness tests in the repository cover selection, configuration, and event parsing. They do not prove a CLI can complete a task end to end. The dated verification records do not show successful live cloud runs for every harness, so try your exact combination on a small task first. The [product status page](/docs/product-status/) explains what has and has not been verified.

## When you do not need a harness at all

Not every AI employee task needs one. Drafting a launch brief, summarising research, or turning a process into a checklist can run as employee work against supplied context, without a coding CLI. Shiba's harnesses belong to the repository lane. If your work is mostly documents and decisions, the harness choice barely matters, and you can skip it. If your work is mostly code, the harness matters, but less than the approval, egress, and review around it.

## Try it

Open [the app](https://app.tryshiba.dev/tasks/), start a small repository task, and compare the approval card for two different harness choices. To run your own installation and pick a deployment default, start with the [self-hosting guide](/docs/self-hosting/).
