---
title: Credentials that never enter the container
description: See where your model keys and GitHub token stay while an AI agent works, how a run uses them, and the exceptions you must know.
pubDate: 2026-09-15
updatedDate: 2026-12-22
category: guide
pattern: choreography
summary: How a run can use your model key and GitHub token without holding them, and the cases where a secret does enter.
---

![Sealed glass container with key glyphs orbiting outside its boundary](/blog/credentials-that-never-enter-the-container.webp)

This guide shows where your secrets are while an AI agent works in Shiba. By default, your model API key and your GitHub token stay outside the container. You will see how a run can still use them, and which exceptions put a secret inside.

## Why the container should not hold a key

A coding agent runs commands. It installs tools, runs tests and executes code from your repository. All of that code runs in the same container.

If a real key is in that container, any of that code can read it. A bad package could print the key in a log or send it to another server. A hidden instruction in a file could ask the agent to do the same.

You can ask the agent to be careful, but that is not protection. It is safer when the container has nothing to steal.

## How a run uses a key that it does not have

Think of a hotel guest who orders dinner to the room. The guest signs with a room number. The front desk has the card details and pays. The guest never sees the card.

A run in Shiba works in a similar way:

1. You approve the task, and a new container starts.
2. The coding agent gets a placeholder where a key would normally be.
3. The agent calls its model provider with that placeholder.
4. The call leaves the container and passes through Shiba.
5. Shiba replaces the placeholder with the real key and sends the call to the provider.
6. The answer goes back to the agent.

If something in the container copies the placeholder, it gets a value that does not work anywhere else.

## Where each credential stays

| Credential | What the container has | Where the real one is |
| --- | --- | --- |
| Model API key | A dummy key | In Shiba's server part, or in your own AI Gateway |
| ChatGPT plan sign-in | A placeholder token | In a store for each person, outside the container |
| GitHub token | Nothing | In Shiba's server part |

GitHub has one more limit. A run starts with no access to GitHub. Before it copies the code, Shiba opens a path to the approved repository only. A request to a different repository gets an error and no token.

From inside the container, that access is read-only. The agent cannot push. Shiba pushes the change itself, after a person approves the publication.

## Whose key pays for the run

This depends on who starts the task:

- **A signed-in person** uses their own key, or a model connection that they pick. They save it once under **Settings → Providers**. Shiba stores it encrypted and never shows it again.
- **Slack, an automation or an MCP client**, with no signed-in person, uses the keys of the installation. The person who runs Shiba stores them in Cloudflare AI Gateway.

If you are signed in and have no key, Shiba tells you to connect the provider first. The task does not start. [Model authentication](/docs/model-auth/) explains keys and plans.

## The network is limited too

A key is one thing to protect. Your code is another. A run on the default cloud sandbox can reach only the hosts on its list: the model provider and, for a repository task, GitHub. Shiba refuses all other addresses.

This has a cost that you will notice. `npm install` does not work inside a run, because the npm registry is not on the list. Plan for that. Use the tools that are already in the image, or commit what the task needs.

## The exceptions

"By default" is an important part of this guide. In these cases a secret does enter, or the protection is different.

**Environment variables that you add to a run.** They go into the container, because your code needs them there. The agent can read them. Use test values, and never a production secret. Shiba hides these values in its output, but not a value shorter than 8 characters.

**The Antigravity plan sign-in.** This optional connection stores a Google sign-in inside the container. Code from the repository can read it. Do not use it with a repository that you do not trust. It is off in the default settings.

**Runs on your own computer.** They do not use the cloud container at all. The coding agent uses the sign-in that is already on that computer. The task runs as your user, with your access.

**Secrets in your repository or your task.** Shiba cannot protect a key that you commit to the code or paste into the message. It hides known patterns, but it cannot find every secret.

The [security page](/docs/security/#where-credentials-stay) keeps the current list.

## Five checks before you connect a real account

1. **Give the smallest access.** For GitHub, use a fine-grained token. Allow only the repositories that Shiba needs.
2. **Set a limit at the provider.** The container cannot read your model key, but the agent can still spend money through it.
3. **Search the repository for secrets.** Remove them, and replace each one that you find.
4. **Use test data.** If a run needs a database, give it a test database.
5. **Read the diff before you publish.** Look for new network calls and for changes to build files.

The second check surprises people. Hiding a key stops theft of the key. It does not stop a long and expensive run.

## What this does not prove

Shiba is in early access. These rules are in the code and have tests. The tests do not prove that your own installation is set up well. No complete live run on a cloud installation is on record yet.

If you run Shiba, test it with an account that you can afford to lose. The [readiness checklist](/docs/readiness/) has the steps.

## Next step

Read the [security page](/docs/security/) before you connect a private repository. Then see [least privilege for AI agents](/blog/least-privilege-for-ai-agents/), which covers the permissions around the keys. Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) yet. You can also [run Shiba yourself](/docs/self-hosting/).
