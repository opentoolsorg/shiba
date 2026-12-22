---
title: "What is an agent harness? Parts, limits, and how to choose"
description: An agent harness is the program that runs a model in a loop with tools. Here is what it does, what it does not do, and how to choose one.
pubDate: 2026-11-28
updatedDate: 2026-12-22
category: guide
summary: The parts of an agent harness, how it differs from the model and the sandbox, and how to choose a harness and a model that fit.
---

![Glass chassis cradling a glowing model core with swappable modules around it](/blog/what-is-an-agent-harness.webp)

An agent harness is the program that wraps a language model so that it can do work in many steps. It sends the model a task and gives it tools. It runs the tool calls that the model asks for, returns the results and decides when to stop. This guide explains the parts of a harness, what a harness does not do, and how to choose one with a model that fits.

If you have used a coding agent in a terminal, you have used a harness. The model does the reasoning. The harness lets that reasoning read files, edit code and run tests.

## The parts of a harness

Most harnesses have the same five parts.

**The loop.** The harness sends a prompt and reads the answer. If the answer contains a tool call, the harness runs it and sends back the result. It repeats this until the model says that it is finished, or until a limit stops it. Without this loop you have a single chat answer.

**The tool set.** This is the list of things that the model can do. For coding, the usual tools read a file, edit a file, list a folder, search, and run a command.

**The context.** The harness decides what the model sees at each step: the task, file contents, earlier results and the rules of the project. Much of the difference in quality between harnesses comes from here.

**The stopping rules.** The model can say that it is done. A limit on steps or time can also end the work. Without such rules an agent can continue until the budget is gone.

**The events.** A good harness reports each tool call, output and error. Other software uses these events to show you what happened.

## An example

You ask for this: "The date on the invoice page is wrong for users in India. Fix it and add a test."

The harness sends that text to the model with a list of tools. The model asks to search for the date code. The harness runs the search and returns three files. The model reads one, edits it, and asks to run the tests. One test fails. The harness returns the error, and the model corrects the edit. The tests pass, and the model reports that it is done.

The model chose every step. The harness carried out every step.

## What a harness is not

**It is not the model.** One harness can use different models, and one model can work in different harnesses. When a run goes wrong, ask which one failed. Did the model reason badly, or did it get the wrong context?

**It is not the sandbox.** The harness runs somewhere. On your laptop it may reach all your files. In a container with a limited network it can reach much less.

**It is not the approval system.** Many harnesses can ask before they run a command. That question comes from the same program that you want to control. A check outside the harness is stronger.

**It should not hold your keys.** If a harness has your provider key, any code that it runs may read that key too.

## How Shiba uses a harness

In Shiba, the harness is one part that you can change. Shiba does the work around it:

| Question | The harness | Shiba |
| --- | --- | --- |
| Which steps does the agent take? | Yes | No |
| Does the run start at all? | No | A person approves first |
| Which harness and model run? | No | You choose, and the approval covers it |
| What can the run reach? | No | In the cloud sandbox, only allowed addresses |
| Where is the provider key? | No | Outside the container, by default |
| Does the change leave Shiba? | No | A second approval, for the pull request |

By default the harness gets a placeholder key. Shiba adds the real key when a request leaves the container. [Credentials that never enter the container](/blog/credentials-that-never-enter-the-container/) explains this and its exceptions.

The run also has outer limits. The coding agent gets 15 minutes. It cannot run `npm install`, because the npm registry is not an allowed address. See [runtime limits](/docs/runtime-limits/).

These network and key rules are for the cloud sandbox. A run on [your own computer](/docs/remote-access/) uses your files, your network and the sign-in on that computer.

## The harnesses you can choose

| Harness | Works with models from |
| --- | --- |
| OpenCode (the default) | Google, Anthropic, OpenAI, xAI and more |
| Claude Code | Anthropic |
| Codex | OpenAI |
| Grok | xAI |
| Pi | Anthropic, OpenAI, Google and xAI |
| Shiba agent | 13 providers, such as DeepSeek and Mistral |

The Shiba agent is Shiba's own small harness. It is for models that have no coding agent of their own. It has a short list of tools and stops after 60 model turns. Its [guide](/docs/agents/shiba-agent/) has the details.

The [coding agents page](/docs/claude-code/) keeps the current list, the default models and other options.

## How to choose a harness and a model

You make two choices, and they must fit together. Claude Code cannot run an OpenAI model, for example. Shiba checks the pair before it shows you the approval, and it refuses a pair that does not work.

Ask these questions in this order:

1. **Which model accounts do you have?** Most harnesses need an API key for their provider. Codex can also work with a ChatGPT plan sign-in, if your installation allows it. Shiba does not run Claude Code in the cloud on a Claude plan with its default settings, because Anthropic's terms do not allow it. [Model authentication](/docs/model-auth/) has the rules.
2. **What do you already know?** If you use a harness on your own machine, you will read its output faster.
3. **Do you need to set the effort?** Claude Code, Codex and OpenCode accept an effort level. [Task settings](/docs/task-settings/) lists the levels.
4. **Can your account use that model today?** Providers retire models. A model name in a list is a default, and it is not a promise.

If you have no preference, start with OpenCode, because it works with the most providers.

## Compare two options yourself

Shiba does not publish a ranking of harnesses by speed or cost, because nobody has measured it for your code. A small test tells you more:

1. Choose a real task that takes a person about 30 minutes.
2. Run it with the first pair of harness and model.
3. Run the same task with the second pair.
4. Compare the two diffs, the test results, the time and the reported cost.
5. Check the cost on your provider's usage page. A run can fail to report it.

Repeat the test with a second task before you decide. One run can be lucky.

## What has been tested

Tests in Shiba check how it starts each harness, sets it up and reads its output. They do not prove that a harness finishes your task with your provider. No complete cloud run is on record yet. Try your exact pair on a small task first. The [product status page](/docs/product-status/) shows the current state.

## When you do not need a harness

A question or a short draft does not need a coding harness. An AI employee can answer in chat. You need a harness when the work must run in a sandbox, for example to change code or to make files in a workspace.

## Next step

Read the [coding agents page](/docs/claude-code/), choose one pair and [give your first task](/docs/getting-started/). Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. To run your own installation and set a default harness, start with the [self-hosting guide](/docs/self-hosting/).
