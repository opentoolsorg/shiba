---
title: What an AI employee is, and how it differs from a chatbot
description: A working definition of an AI employee, and how it compares with a chatbot, a general agent, and a scripted automation.
pubDate: 2026-11-07
updatedDate: 2026-12-22
category: guide
summary: An AI employee is a reusable role with instructions, scoped tools, and a human who approves its work. Here is how that differs from the alternatives.
---

![Glass workstation with a holographic ID badge, scoped tool rack and approval panel beside a dim chat screen](/blog/what-is-an-ai-employee.webp)

An AI employee is a reusable profile for a job: a role, written instructions, a
model connection, and a defined set of tools, used by a person who reviews what
it produces. This guide gives you a working definition you can use when deciding
what to build, and shows where it overlaps with chatbots, agents, and
automation.

The term gets stretched in a lot of directions. The definition below is the one
Shiba is built around, and it is deliberately narrower than "software that does
a person's job."

## A working definition

In Shiba, an [AI employee](/docs/employees/) brings five things into a
conversation:

- **A role and instructions.** For example, "turn approved product notes into
  launch drafts, cite factual claims, and flag missing evidence."
- **A model connection.** The AI service that does the reasoning, configured by
  whoever runs the installation.
- **Task defaults.** Required deliverables, a default repository if it needs
  one, and run settings.
- **Tool policy.** Which tools this particular employee may use, and whether
  each one runs automatically, waits for approval, or is switched off.
- **A human reviewer.** You give it the goal, approve the request before a
  workspace run starts, and decide what happens to the result.

The last item is the one people skip when they describe AI employees, and it is
the one that makes the idea workable. The employee drafts, investigates, edits
code, and proposes. A person decides what leaves the workspace.

Two things an AI employee is not. A role name is not expertise: calling a
profile "Finance lead" does not connect a bank account or make the output
correct. And a role is not access. The [permissions
guide](/docs/permissions/) is explicit that job titles describe work while
access comes from separate grants.

## How it differs from the things it gets confused with

The four ideas below share a lot of machinery. The differences are about who
decides what, and what persists between tasks.

| | Chatbot | General agent | Scripted automation | AI employee |
| --- | --- | --- | --- | --- |
| Main job | Answer in conversation | Pursue a goal with tools | Run fixed steps on a trigger | Do a recurring kind of work in a role |
| Persists between tasks | Usually the chat history | Depends on setup | The script itself | Role, instructions, tool policy, threads |
| Uses tools | Sometimes, read-only | Yes, chosen by the model | Yes, chosen by the author | Yes, limited by its own policy and grants |
| Decides the steps | Nobody, it just replies | The model | The script author | The model, inside an approved request |
| Who approves effects | Usually not applicable | Varies, often nobody | Whoever wrote the script | A person, per run and per sensitive action |

### Chatbot

A chatbot answers questions. It may look things up, but it does not hold a
job. When the conversation ends, nothing about how it should work next time has
been saved, and nothing it said has been turned into a file you can review and
version.

Shiba has a chat mode too. The [threads guide](/docs/dashboard/) separates
**Chat**, which is conversation without task tools, from **Work**, which can use
the employee's tools. The difference between a chatbot and an employee is less
about the model and more about whether there is a durable role with reviewable
output.

### General agent

An agent is a model running in a loop: it plans, calls a tool, reads the result,
and decides what to do next. That loop is the engine inside an AI employee.

The difference is scope. A general agent is often handed a goal and whatever
credentials are lying around. An AI employee is the same loop wrapped in a role,
a tool policy, and approval points. [Human-in-the-loop
patterns](/blog/human-in-the-loop-patterns/) covers where those checkpoints sit.

### Scripted automation

An automation runs predetermined steps when something happens. It is
predictable, cheap, and good at exactly the work its author anticipated.

An AI employee is better when the steps depend on the content: reading a bug
report to decide which file to change, or reading product notes to decide what
a launch brief should say. The cost is predictability. A script does the same
thing every time. A model may not.

Shiba combines the two. [Automations](/docs/automations/) can request work on a
schedule or an event, but the request still lands as an approval card. Setting
up a recipe schedules requests; it does not approve their execution.

## What an AI employee looks like in practice

Here is an example of one assignment from start to finish, using the
documented flow.

1. You open **Employees**, pick a role such as Research, and adjust its
   instructions: answer one question, cite each claim, list what remains
   uncertain.
2. You start a thread and describe the outcome, the audience, and the sources
   to use.
3. Before any workspace run starts, an approval card shows the exact request:
   target, model, output files, and whether a pull request is requested. You
   approve it or reject it.
4. The employee works. Calls to tools set to **Ask** pause for your approval.
5. You read the result: captured files, a diff, check results, or a clear
   failure.
6. If the result should leave the workspace, such as a pull request, that is a
   separate approval.

A question in chat is simpler. The employee answers with no approval card, and
the answer starts no workspace run. This is also true in a group chat when
someone mentions the employee, and in Slack after you [place it
there](/docs/slack-employees/). Its instructions and its employee-wide memory go
into Slack answers, so remove private facts from both first.

The work target matters. An **artifact workspace** produces files without a
repository. A **repository task** works in one GitHub repository and branch. A
third path uses supplied context and app tools the employee has been granted.
Not every job needs GitHub.

## What it is good for

AI employees work best on tasks with three properties:

- The outcome can be described in a paragraph.
- A person can review the result in less time than doing the work.
- Mistakes are caught before anything external changes.

The roles listed in the [employee guide](/docs/employees/) fit that shape:
a focused bug fix with a test, a launch brief from product notes, a research
answer with citations, a process turned into a checklist. Shiba's core
templates cover engineering, marketing, research, and operations. Sales,
product, design, and QA roles exist too. Treat every template as a starting
point, and test it with work that you can check.

## When it is the wrong tool

An AI employee adds overhead: a role to write, an approval to read, output to
check. Skip it when that overhead is larger than the work.

- **One-off questions.** A plain chat is faster.
- **Fixed, repeated steps.** If you can write the script, the script is cheaper
  and more predictable.
- **Work that needs unattended external action.** Shiba is built so a person
  approves runs and publication. If the job only has value when it acts
  without review, this design will feel slow, on purpose.
- **Teams of agents that finish a project on their own.** An employee can [ask
  another one a question](/docs/team-workspaces/#let-employees-ask-each-other).
  This is on by default. It gives no extra access, starts no run, and does not
  share your private conversations. You still send the work from one employee to
  the next.

## The status, plainly

Shiba is in early access, and your installation may differ from the current
source. Employee profiles, templates, threads, approvals, and captured files are
in the product. No complete live run is on record yet, so test your own model
and setup. [Product status](/docs/product-status/) shows what needs setup. Start
with a small task you can check.

## Try it

Pick a role, and give it one small task you already know the answer to. [How to
start with your first AI employee](/blog/start-with-your-first-ai-employee/) has
a plan for the first week.

Hosted access is by invitation. An invited account can chat with
employees and use [Jobs](/docs/jobs/), but it [cannot run
tasks](/docs/permissions/#what-an-invited-account-cannot-do) today. To run
tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).

For why the approval comes first, read [why the
approval gate comes before the container](/blog/approval-gate/).
