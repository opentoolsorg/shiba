---
title: Product status
description: See what Shiba can do today, what works only in a personal workspace, what is off by default, and what to test before you rely on it.
---

Shiba is in early access and under active development. No complete live run is on record yet. That means approval, sandbox, model and GitHub in one dated test on a live cloud installation.

This page describes the current source code. Your workspace can run an older version or have fewer services set up. Start with a small task and check the result.

Hosted access is by invitation. You can also [run Shiba yourself](/docs/self-hosting/).

<span id="in-the-tree"></span>

## What you can use

| You can | You need |
| --- | --- |
| Create AI employees from a role template, or write your own | A model connection |
| Chat with an employee | A model connection. In a team, the company's AI key |
| Get a draft from a [job](/docs/jobs/): call follow-up, ask a file, content, ads or SEO | In a team, the company's AI key. In a personal workspace, the AI of the installation |
| Mention an employee in a [group chat](/docs/collaboration/#ask-an-employee-a-question) and get an answer in the thread | A team workspace with an AI key, and the employee in the room |
| Give an employee its [own Slack app](/docs/slack-employees/), or a channel of the shared app | A Slack admin, or the person who runs Shiba |
| See the first steps, AI employees and work of a team on **Home** | A team workspace |
| Ask for files, such as a report or a draft, without GitHub | A model connection and a place for the work to run |
| Ask for a code change in a repository | The same, plus access to the GitHub repository |
| Approve each run, and approve a pull request separately | Nothing more |
| Review files, checks and the history of a task | Nothing more |
| Save skills for yourself or your workspace, and review them before a run uses them | Nothing more |
| Let an employee use a connected app | The app account, and a grant for that employee |
| Add tools through [MCP](/docs/mcp/) | The server and its credential |
| Ask for work from Slack, Teams, Telegram, Discord or Linear | That channel, set up for your installation |
| Repeat a task on a schedule | Automations. They are on unless the host turns them off with `AUTOMATIONS_ENABLED` |

Each scheduled run waits for a person's approval, like every other run.

## What works only in a personal workspace

These features do not work while a team workspace is selected:

- **Turn into task**
- **What it may do**
- Automations, task routines and the Swarm desk
- Notification and check-in settings
- Personal memory sources and project context

An employee in a team workspace can have a [team routine](/docs/routines-and-reminders/#team-routines). It only writes text.

A team asks for files or code from a [room](/docs/collaboration/#ask-an-employee-for-work). An account that joined by invitation [cannot start these runs](/docs/permissions/#what-an-invited-account-cannot-do) today.

<span id="not-live-verified"></span>

## What a listing does not promise

- An app or MCP server in a catalog is not a connected account.
- A role template or a skill does not give permission to use a tool.
- A "ready" label means that the setup is there. It does not prove that an action works with your account.

The OpenConnector path for general API-key and custom accounts is still turned off. You can review an enrollment there, but it cannot run. To use an API with a key, add it as a [custom API](/docs/custom-apis/).

## What employees can do together

An employee can hand one question to another employee in the same workspace. This is on by default. For an employee in your personal workspace, you can [change it](/docs/team-workspaces/#let-employees-ask-each-other). It starts no repository task, and it does not share private conversations or widen access.

Employees do not form a team that works without people. In a team room, a person sends each handoff and approves the work. A deeper kind of coordination between named employees exists for review only. No setting turns it on.

## Features that are off by default

The person who runs the installation must turn each of these on. Read its limits first. The table has the main ones.

| Feature | What it does | Limits | Setting |
| --- | --- | --- | --- |
| [Chat commands](/docs/chat-commands/) | People use commands such as `!stop` in Slack, Discord, Teams and Telegram | A command never starts a run. The commands in the dashboard are always on | `SHIBA_CHAT_COMMANDS=1` |
| [Routine delivery](/docs/routines-and-reminders/) | Posts the report of an approved routine to Slack, Teams or email | Without it, reports stay in Shiba | `SHIBA_ROUTINE_DELIVERY=1` |
| [Reminders](/docs/routines-and-reminders/) | Posts one message back into the same conversation at a set time | Up to 15 for each conversation, one year ahead at most | `SHIBA_CONVERSATION_REMINDERS=1` |
| [Hosted pages](/docs/hosted-pages/) | Hosts a small website or report at a Shiba link | A public link needs an owner's or admin's approval for each version | `SHIBA_HOSTED_PAGES=1` |
| [Single sign-on](/docs/single-sign-on/) | Adds a company sign-in button | One provider for the whole installation. It creates no accounts | `SHIBA_SSO_ENABLED=1` and the provider values |
| [Custom APIs](/docs/custom-apis/) | Turns operations of a REST API into employee tools | An owner or admin adds each API | `SHIBA_CUSTOM_API=1` |
| [Check-ins and weekly digest](/docs/check-ins/) | Sends a short summary of what waits on you | Each person also turns it on for themselves | `SHIBA_CHECKINS=1` |
| Company brain | Collects facts from workspace files, notes and synced rooms, and lets employees read them | An owner or admin also turns it on for the workspace. Uses the Workers AI of your installation | `SHIBA_COMPANY_BRAIN=1` |
| [Personal execution](https://github.com/opentoolsorg/shiba/blob/main/docs/personal-team-execution-contract.md) | A member runs approved work on their own paired computer, with their own Claude or Codex account | Public GitHub repositories only | `SHIBA_PERSONAL_LOCAL_EXECUTION=1` and `SHIBA_LOCAL_RUNTIME=1` |
| [Team text sessions](https://github.com/opentoolsorg/shiba/blob/main/docs/team-model-sessions.md) | An employee answers in text, paid by the installation after a person agrees to the cost | No apps, tools, code or schedules | `SHIBA_TEAM_MODEL_SESSIONS=1` |
| [Shared computers](https://github.com/opentoolsorg/shiba/blob/main/docs/shared-computers.md) | People in a room use one desktop together | No Internet, ten minutes at most, one at a time for the whole installation. Employees cannot use it | `SHIBA_SHARED_COMPUTER=1` and an image |

## What to test in your workspace

Test the exact work that you plan to give Shiba:

1. Sign in, then choose the model and where the work runs.
2. Ask for a small result and read the approval.
3. Reject one request and check that nothing starts.
4. Approve one request and open the real result.
5. Test each chat channel and app action on its own.

Automated tests do not prove that your model, app or deployment works. The [readiness checklist](/docs/readiness/) shows how to test a live installation.

The desktop app has no download yet. You can build it from source. See [Desktop app](/docs/desktop/).

<span id="next"></span>

## Choose your next step

- [Give your first task](/docs/getting-started/)
- [Connect tools](/docs/connections/)
- [Check an installation before real use](/docs/readiness/)
- [Find an answer in Common questions](/docs/troubleshooting/)
