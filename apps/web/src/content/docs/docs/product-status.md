---
title: Product status
description: See what Shiba can do today, what needs setup first, what is off by default, and what you should test before you rely on it.
---

Shiba is under active development. This page tells you what you can use now, what needs setup, and what is not finished.

It describes the current source code. Your workspace can run an older version or have fewer services set up. Start with a small task and check the result.

<span id="in-the-tree"></span>

## What you can use

| You can | You need |
| --- | --- |
| Create AI employees from a role template, or write your own | A model connection |
| Ask for files, such as a report or a draft, without GitHub | A model connection and a place for the work to run |
| Ask for a code change in a repository | The same, plus access to the GitHub repository |
| Approve each run, and approve a pull request separately | Nothing more |
| Review files, checks and the history of a task | Nothing more |
| Save skills for yourself or your workspace, and review them before a run uses them | Nothing more |
| Let an employee use a connected app | The app account, and a grant for that employee |
| Add tools through [MCP](/docs/mcp/) or a [custom API](/docs/custom-apis/) | The server or API, and its credential |
| Ask for work from Slack, Teams, Telegram, Discord or Linear | That channel, set up for your installation |
| Repeat a task on a schedule | Automations, turned on for your installation |

<span id="not-live-verified"></span>

## What a listing does not promise

- An app or MCP server in a catalog is not a connected account.
- A role template or a skill does not give permission to use a tool.
- A "ready" label means that the setup is there. It does not prove that an action works with your account.

The OpenConnector path for general API-key and custom accounts is still turned off. You can review an enrollment there, but it cannot run. To use an API with a key, add it as a [custom API](/docs/custom-apis/).

## What employees can do together

An employee can hand one question to another employee in the same workspace. This is on by default, and you can [change it for each employee](/docs/team-workspaces/#let-employees-ask-each-other). It starts no repository task, and it does not share private conversations or widen access.

Employees do not form a team that works without people. In a team room, a person sends each handoff and approves the work. A deeper kind of coordination between named employees exists for review only. No setting turns it on.

## Features that are off by default

A workspace does not get these when it is created. The person who runs the installation must turn each one on. Read its limits first.

| Feature | What it does | Limits | Setting |
| --- | --- | --- | --- |
| [Personal execution](https://github.com/opentoolsorg/shiba/blob/main/docs/personal-team-execution-contract.md) | A member runs approved work on their own paired computer, with their own Claude or Codex account | Public GitHub repositories only | `SHIBA_PERSONAL_LOCAL_EXECUTION=1` and `SHIBA_LOCAL_RUNTIME=1` |
| [Team text sessions](https://github.com/opentoolsorg/shiba/blob/main/docs/team-model-sessions.md) | An employee answers in text, paid by the installation after a person agrees to the cost | No apps, tools, code or schedules | `SHIBA_TEAM_MODEL_SESSIONS=1` |
| [Shared computers](https://github.com/opentoolsorg/shiba/blob/main/docs/shared-computers.md) | People in a room use one desktop together | No Internet, ten minutes at most, one at a time for the whole installation. Employees cannot use it | `SHIBA_SHARED_COMPUTER=1` and an image |
| Company brain | Collects facts from workspace files, notes and synced rooms, and lets employees read them | Uses the Workers AI of your installation | `SHIBA_COMPANY_BRAIN=1` |

## What to test in your workspace

Test the exact work that you plan to give Shiba:

1. Sign in, then choose the model and where the work runs.
2. Ask for a small result and read the approval.
3. Reject one request and check that nothing starts.
4. Approve one request and open the real result.
5. Test each chat channel and app action on its own.

Automated tests do not prove that your model, app or deployment works. No complete run on a live cloud installation is on record yet. That means approval, sandbox, model and GitHub in one dated test. The [readiness checklist](/docs/readiness/) shows how to do it.

The desktop app ships as an unsigned GitHub release. macOS blocks the first launch until you allow the app. [Desktop app](/docs/desktop/) shows how to open it.

<span id="next"></span>

## Choose your next step

- [Give your first task](/docs/getting-started/)
- [Connect tools](/docs/connections/)
- [Check an installation before real use](/docs/readiness/)
- [Find an answer in Common questions](/docs/troubleshooting/)
