---
title: Why multi-agent systems fail, and how scoped employees help
description: The common ways teams of AI agents go wrong, and how clear roles, limited questions and a person at each run keep the work under control.
pubDate: 2026-12-04
updatedDate: 2026-12-22
category: note
summary: Handoffs lose context, access spreads, errors grow and loops cost money. This note shows five failures and what to do about each one.
---

![Chain of glass consoles passing a data packet that fades and tangles at each handoff](/blog/why-multi-agent-systems-fail.webp)

This note shows five ways that a group of AI agents goes wrong, and one habit that helps with each. You can use it with any tool. The last part shows what Shiba does, and what it leaves to you.

The idea is easy to like. One agent plans, one researches, one writes and one reviews. But people in a team share things that agents do not have. They remember why a decision was made. They know who is responsible. They stop when something feels wrong.

## An example: the launch page

Four agents make a launch page from your product notes.

1. The research agent reads the notes. They say "faster in our first test, with 20 files".
2. It passes on a summary: "faster exports".
3. The writer turns that into "exports are twice as fast".
4. The reviewer checks grammar and tone, and says that the page is good.

Each step looks correct. The page now has a claim that nobody can prove. Here is what went wrong.

## Failure 1: context gets lost

An agent passes on a summary. The summary drops the limits, such as "first test" and "20 files". The next agent works from a cleaner story than the facts support.

**What helps:** pass the source with the summary. Ask each agent to keep the limits of a claim next to the claim.

## Failure 2: errors grow

One agent makes a small guess. The next one treats it as a fact. With no check between them, a chain makes more errors than one agent alone.

**What helps:** use fewer steps. Put a person where the result changes hands, and not only at the end.

## Failure 3: access spreads

Say that agent A can only read, and agent B can send email. If A can tell B what to do, A can now send email too. In a large group, it is hard to know what any one agent can really reach.

**What helps:** a request from one agent to another must never add access. The second agent works with the limits of the first.

## Failure 4: nobody owns the result

Five agents worked on the page. Which one added "twice as fast"? If you cannot tell, you cannot correct it.

**What helps:** give each agent one clear job. Keep a record of who made each part, and from which input.

## Failure 5: loops cost money

A writer and a reviewer can send work back to each other for hours. Each round uses a model, and no one sees it.

**What helps:** set hard limits on rounds, time and money. Do not rely on a person to notice.

## What Shiba does today

AI employees in Shiba can ask each other questions. They cannot run a project as a team without you. The two are easy to mix up, so here is the difference.

### An employee can ask a colleague

An employee can hand one question to another employee in the same workspace. The other one answers in its own conversation. This is on by default.

- The colleague gets only tools that the first employee already has.
- The question starts no code task, no sandbox and no publication.
- It does not share your private conversations.
- One chain of questions has a limit of six steps, and an employee cannot appear in it twice.

So a marketing employee can ask a research employee to check a claim. It cannot use that employee to reach an app that it has no access to.

For an employee in your personal workspace, you can change this in **Tool policy**. Set **Ask other employees** to **Ask** to approve each question, or to **Off**. In a group chat or in Slack, an employee cannot ask a colleague at all. [Work with your team](/docs/team-workspaces/#let-employees-ask-each-other) has the details.

### A person starts each run

Work that uses files or code in a workspace needs a yes from a person. That is also true for a scheduled run. In a team room, a person sends each piece of work to an employee.

There is one exception to know. When new commits reach a pull request that Shiba opened, its follow-up review can start under your first approval. That review only reads the code. A merge has its own approval.

Chat answers are different. They need no approval card, in the app, in a group chat or in Slack. They start no run. [Approvals and control](/docs/approval-gates/) shows what each approval covers.

### Each run has a clear role

Inside a code task, the roles are separate. One plans and does not edit the repository. One works in the sandbox. One reads the changes. The [Swarm desk](/docs/swarm-desk/) in your personal workspace shows these as **Den**, **Build** and **Review** on each card.

### Limits stop a loop

An automation can ask for at most 20 runs in a day by default. It cannot approve its own request. During one reply, five identical tool calls in a row stop the tools. You can also set a [spending limit](/docs/costs/).

## What stays your job

Shiba does not split a large project between employees and finish it for you. You decide the order of the work, and you read the result between two steps. That is slower. It also means that you can answer three questions about each file: who made it, from what, and who said yes.

If you need agents that plan, split and finish a project with no person, Shiba is the wrong tool.

## How to use two employees well

Go back to the launch page. Two employees are enough:

1. Ask the research employee for a list of claims, each with its source and its limits.
2. Read the list. Remove what you cannot prove.
3. Give the list to the marketing employee. Tell it to use only those claims.
4. Compare the draft with the list.

You read two short results, and the weak claim stops at step two.

## Next step

Try those four steps with product notes that you already have. [AI employees](/docs/employees/) shows how to create the two roles. [Human-in-the-loop patterns](/blog/human-in-the-loop-patterns/) helps you decide where to check.

Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) today. To run tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).
