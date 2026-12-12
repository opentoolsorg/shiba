---
title: The agent loop, and where a human should step in
description: How an AI agent's plan-act-observe loop works, and the specific points in it where a person should review before work continues.
pubDate: 2026-11-11
category: guide
summary: An agent repeats plan, act, observe until it is done. This guide maps the points in that loop where a human checkpoint earns its cost.
---

![Glowing glass loop track with three console stations and a light packet in transit](/blog/the-agent-loop-and-the-human-checkpoint.webp)

Every AI agent runs some version of the same loop: decide on a step, call a
tool, read the result, decide again. This guide explains that loop in plain
terms and maps the points where a human checkpoint is worth the delay, using
the checkpoints Shiba actually implements as the worked example.

The aim is a practical one. Too few checkpoints and an agent can do damage
before anyone looks. Too many and people approve without reading. The right
placement depends on what each step can change.

## The loop in four steps

Strip away the branding and an agent is a model called repeatedly with a
growing record of what has happened.

1. **Plan.** The model reads the goal, the instructions, and everything so far,
   and picks a next step.
2. **Act.** If the step is a tool call, the system runs it: read a file, search,
   run a test, call an API.
3. **Observe.** The tool's output is appended to the record.
4. **Decide.** The model either picks another step or declares the work done.

That is the whole mechanism. Everything that makes an agent useful, and
everything that makes it risky, sits inside step two. A loop that only reads
can waste time and money. A loop that writes can change things you care about.

## Three ways the loop goes wrong

It helps to name the failures before placing the checkpoints.

**It works on the wrong thing.** The goal was ambiguous, or the target was
wrong: a different repository, the wrong branch, a stale document. Every step
after that is wasted, however competent.

**It takes an action it should not.** A write, a send, a delete, or a push that
nobody intended. Some of these cannot be undone.

**It never stops.** The model keeps calling tools, repeats the same call, or
keeps gathering context without converging.

Each failure suggests a different checkpoint. The first is caught before the
loop starts. The second is caught at the tool call. The third is caught by
limits that do not need a human at all.

## Checkpoint one: before the loop starts

The cheapest place to catch a wrong target is before any work happens. In
Shiba, repository and artifact-workspace runs wait for a person to approve the
exact request. The [approvals guide](/docs/approval-gates/) lists what the card
shows: the outcome, the work target, the model and runtime, the expected output
files, and whether a pull request is requested.

Two details make this checkpoint hold up.

- **Approval is specific.** Approving allows the request shown, not every
  future task in the conversation.
- **Approval expires.** A pending request shows a reminder after four hours and
  expires after 24 hours. An expired request has to be created again rather
  than being revived as fresh consent.

The reasoning behind putting this gate before the container is covered in
[why the approval gate comes before the container](/blog/approval-gate/), so
this post will not repeat it.

## Checkpoint two: at the tool call

Inside a run, the risky moment is step two of the loop. Shiba handles it with a
per-employee **Tool policy**, where each tool has one of three levels:

| Level | What happens | Sensible default for |
| --- | --- | --- |
| **Ask** | Each call waits for a person to approve the exact payload | Tools that change something |
| **Auto** | The call runs without a card | Reads |
| **Off** | The tool never runs, and the employee does not see it | Tools this role does not need |

Some tools only allow **Ask** or **Off**: coding run requests, connected-app
execution, and sending email. That is a design choice worth copying. For those
actions, there is no setting that lets the loop act without review.

To avoid approval fatigue, the policy suggests switching a tool to **Auto**
after you approve it twice within 14 days, and an approval card can switch a
tool to **Auto** in the same click. Use that for reads you have confirmed are
harmless. Be slower to do it for anything that writes. [Governing tool
calls](/blog/governing-tool-calls/) goes deeper on choosing levels.

**Approval history** records who decided, the payload, and the tool's level
when the decision was made and when the call ran. If the level changed in
between, the two values differ, which is useful when you are reconstructing
what happened.

## Checkpoint three: limits that do not need a person

Not every safeguard should interrupt someone. A loop that will not converge is
better stopped by a rule than by a reviewer who has to notice it.

The [runtime limits page](/docs/runtime-limits/) documents the guards on one
employee model turn:

- After 60 seconds the model receives a nudge to converge.
- After three minutes it is told to wrap up.
- At five minutes tools are disabled, so it must answer with the evidence it
  has.
- Five identical tool calls in a row stop the tool loop.

Separately, a sandbox harness run times out after 15 minutes. These limits do
not judge quality. They make sure a stuck loop ends and reports, so a person
can look at a finished state instead of a spinner.

## Checkpoint four: before anything leaves

The final checkpoint is after the loop and before the outside world. In Shiba,
publishing a pull request is a separate approval from starting the run. The
first approval lets the work happen. The second applies to the captured,
completed changes, and it is the one that pushes and opens the pull request.
Merging follows your own process.

The same principle covers other external effects. A draft does not become a
sent email or a published campaign on its own. Each supported external action
needs its own account access and its own approval.

This is where most of the reviewer's time should go, because it is the first
point at which the actual result exists. Before the run you review intent.
Here you review the diff, the files, and the reported checks.

## Where not to add a checkpoint

A checkpoint costs attention. Adding one where nothing meaningful can change
teaches people to click through cards.

- **Reads of data the employee is already allowed to see.** Set them to
  **Auto** once you have checked the scope.
- **Steps inside the sandbox.** Running tests or editing files in an isolated
  workspace is what the run approval already covered. The effect lands only if
  you approve publication.
- **Repeated identical decisions.** If you always approve the same call, either
  make it **Auto** or remove the need for the tool.

There is also a case where Shiba's checkpoints will feel heavy. If your work
only has value when an agent acts unattended, for example replying to every
inbound message within seconds, this design is a poor fit. The approval points
are fixed by design, and they cannot be configured away.

## A quick placement checklist

When you set up a new employee, walk the loop once.

- Is the target and scope visible on the run approval card?
- Which tools can change something outside the sandbox? Are they set to
  **Ask** or **Off**?
- Which reads have you confirmed are safe to set to **Auto**?
- Is there a separate decision before anything is published or sent?
- If the loop stalls, what stops it, and where will you see the result?

If you can answer each question from the product rather than from memory, the
checkpoints are in the right places. [Human-in-the-loop
patterns](/blog/human-in-the-loop-patterns/) covers how teams keep those
reviews quick.

## Try it

Create an employee in [the app](https://app.tryshiba.dev/tasks/), open its
**Tool policy**, and set every write to **Ask** before its first task. Or run
your own instance with the [self-hosting guide](/docs/self-hosting/).
