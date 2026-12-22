---
title: Human-in-the-loop patterns that do not slow the team down
description: How an AI agent's loop works, where a person should step in, and how to keep each check short enough that people still read it.
pubDate: 2026-11-27
updatedDate: 2026-12-22
category: note
summary: The agent loop in plain words, six checkpoint patterns for AI work, and how to tell when review has become a habit that checks nothing.
---

![Glass conveyor carrying work tiles through checkpoint arches of different sizes](/blog/human-in-the-loop-patterns.webp)

This note helps you decide where a person must check AI work, and where a check only wastes time. It starts with the loop inside each agent, because the loop shows where the risk is. Then it gives six patterns, with Shiba as the example.

## The loop inside an agent

An agent is a model that a program calls again and again. Each round has four steps:

1. **Plan.** The model reads the goal and picks a next step.
2. **Act.** The program runs that step, such as a search, a test or a file change.
3. **Observe.** The result goes back to the model.
4. **Decide.** The model picks another step, or says that the work is done.

Say that you ask for a fix to a login bug. The agent reads the code, changes one file, runs a test, sees it fail, and changes the file again. It stops when the test passes.

The risk is in step two. A loop that only reads can waste time and money. A loop that writes can change something that you care about.

The loop goes wrong in three ways, and each needs a different check:

| What goes wrong | Where to stop it |
| --- | --- |
| It works on the wrong thing | Before the loop starts |
| It takes an action that nobody wanted | At the tool call |
| It never stops | With a fixed limit, and no person |

## Why checks fail

A missing check is the clear failure. The other one is slow. The check exists, but it asks too often or shows too little. People then approve without reading, and the record says that someone looked.

So ask for fewer decisions, and make each one clear enough to decide in a minute.

## Pattern 1: approve the request before work starts

The cheapest place to stop wrong work is before it begins. In Shiba, a run that uses files or code waits for a yes to the exact request. The card shows the task, the place, the model, the output files and any pull request.

You approve the scope, not each command. If the scope is wrong, reject it. No sandbox has started, though the planning may have used a model.

A clear brief makes a card that you can read quickly. [How to write a brief](/blog/write-a-brief-for-an-ai-employee/) has a template.

## Pattern 2: keep "do it" apart from "ship it"

Your first yes lets the work happen. It does not let Shiba push code or open a pull request. When the changes are ready, a second approval covers exactly those changes. A merge has its own approval too.

This makes both decisions easier. At the first one you judge a plan. At the second one you read the real result, so spend most of your time there.

**One exception:** you can ask for a review of the pull request after it opens. When new commits reach that pull request, the follow-up review can start under your first approval. It only reads the code.

## Pattern 3: ask only for calls that matter

Some tool calls need a person, and most reads do not. In your personal workspace, **Tool policy** gives each tool of an employee one level:

| Level | What happens |
| --- | --- |
| **Ask** | You approve the exact content of each call |
| **Auto** | The call runs without a card |
| **Off** | The tool never runs |

Most reads start on **Auto**. Actions that change something start on **Ask**. Three tools can only be **Ask** or **Off**: a request for a coding run, an action in a connected app, and sending email.

If you approve the same tool twice in 14 days, Shiba offers to switch it to **Auto**. Accept that for a read that you know is safe. Be slower with a tool that writes. [How to govern tool calls](/blog/governing-tool-calls/) goes deeper.

## Pattern 4: let old requests expire

A request from Monday can be wrong by Thursday. In Shiba, a task approval expires after 24 hours, and a tool request expires after 15 minutes. You cannot approve an expired request. Ask again with current facts.

## Pattern 5: check where the team already works

People skip a check that needs one more tool. If your administrator sets it up, an approver can decide from a card in Slack. An email can ask for work, but it can never approve it, because email is easy to forge.

Keep the list of approvers short. A button that everyone can press checks nothing. [Approvals in Slack](/blog/approvals-in-slack-not-another-dashboard/) shows the setup.

## Pattern 6: use limits where a person adds nothing

A person should not have to notice a stuck loop. During one employee reply, Shiba tells the model to finish after three minutes. It turns the tools off after five. Five identical tool calls in a row also stop them. A coding tool has 15 minutes for one run.

For work that repeats, use **Start test run** first. It does the task once, refuses every write, and lists what it tried. Each scheduled run still waits for your yes. [Scheduling recurring work](/blog/scheduling-recurring-work/) covers this.

## Where there is no card

Chat answers in Shiba need no approval card. This is true in three places:

- in the app, when you chat with an employee
- in a group chat, when someone mentions an employee
- in Slack, for an employee that you placed there

An answer starts no run. But people do read it, so prepare for that. An employee's instructions and its employee-wide memory can go into a Slack answer. Remove private facts from both before you place it in a channel. [Put an employee in Slack](/docs/slack-employees/) explains who gets an answer.

## Checks to remove

- **A person who confirms a machine check.** If the tests passed, ask if they are the right tests.
- **A card for each safe read.** Set the tool to **Auto**.
- **Five approvals for five parts of one small job.** Make one task with a clear list of files.

## Checks to keep

- Anything that leaves your company, such as a send or a publication.
- Anything that spends money or changes access.
- The first runs of a new employee, tool or routine.
- Any request that comes from outside, such as a webhook or a web page.

## Signs that review has stopped working

Look for these signs: approvals take two seconds, nobody rejects anything, or nobody can say what they checked. The cause is often a vague brief or too many cards. Make the tasks smaller, and turn off tools that the employee does not need.

This approach is wrong for work that is useful only with no person in it, such as an instant reply to each customer message.

## Next step

Choose one employee and walk through its loop. For each tool, ask what it can change, and set the level. [Approvals and control](/docs/approval-gates/) shows each setting.

Hosted access is by invitation. An invited account can chat with employees and use [Jobs](/docs/jobs/), but it [cannot run tasks](/docs/permissions/#what-an-invited-account-cannot-do) today. To run tasks, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/).
