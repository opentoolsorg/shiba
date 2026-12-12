---
title: Human-in-the-loop patterns that don't slow the team down
description: Where to put human checkpoints in AI employee work so review stays meaningful and the queue of approvals stays short.
pubDate: 2026-11-27
category: note
summary: Six checkpoint patterns for AI work, what each one costs the reviewer, and how Shiba implements them.
---

![Glass conveyor carrying work tiles through checkpoint arches of different sizes](/blog/human-in-the-loop-patterns.webp)

This note collects the human-in-the-loop patterns we think hold up in practice, and the ones that quietly turn into rubber stamps. The short version: put a person at the points where intent becomes action and where work leaves your hands, make each decision small and specific, and remove checkpoints that only ask a human to confirm something a machine already checked.

Shiba is built on the assumption that a person approves before a workspace run starts and again before work is published. That is a fixed cost. Everything below is about keeping that cost low and the decisions worth making.

## Why checkpoints fail

Human review fails in two familiar ways. The first is the obvious one: the checkpoint is missing, and an agent does something nobody would have approved. The second is slower. The checkpoint exists, but it asks too often, shows too little, or arrives at the wrong moment, so people approve without reading. A gate that everyone clicks through is worse than no gate, because it produces a record that says someone looked.

So the design goal is not "more approvals". It is fewer, clearer decisions, each with enough context to decide in under a minute.

## Pattern 1: approve the plan, not the keystrokes

The highest-value checkpoint is the one before work starts. In Shiba, repository and artifact-workspace runs wait for an approval card that records the exact request: the outcome, the work target, the model and runtime, the output files, and whether a pull request is requested. The [approvals guide](/docs/approval-gates/) lists what to check.

This works because it asks one question at the right level of detail. The reviewer is not approving each command; they are approving the scope. If the scope is wrong, rejecting is cheap: no sandbox has started, though planning may already have used some model time. [Why the approval gate comes before the container](/blog/approval-gate/) goes deeper on why that ordering matters.

What makes it fast is the brief. A specific brief produces a specific card. A vague brief produces a card the reviewer has to interpret. [How to write a brief for an AI employee](/blog/write-a-brief-for-an-ai-employee/) has a template.

## Pattern 2: separate "do the work" from "ship the work"

The second checkpoint sits where work leaves your control. In Shiba, approving a coding run does not authorise the push or the pull request. When the changes are ready, a separate publication approval applies to the captured version of those changes. Merging follows your team's own process.

Splitting these two decisions makes each one cheaper. The first approval can be made quickly, because nothing irreversible follows from it. The second is made with the actual diff in front of the reviewer, not a prediction of it. People tend to review more carefully when they know the second gate is the last one.

## Pattern 3: tier tool calls by consequence

Inside a run, not every tool call needs a person. Shiba's **Tool policy** gives each employee tool one of three levels: **Ask** (every call waits for approval of the exact payload), **Auto** (runs without a card), or **Off** (never runs and is hidden). Reads default to Auto; actions that change something default to Ask. Sending email, connected-app execution, and coding run requests can only be Ask or Off.

The pattern is to spend human attention on writes and irreversible effects, and let reads flow. When the same tool is approved twice within 14 days, Shiba suggests promoting it to Auto, and **Approve and always allow** does that in one step for people who can manage the employee. [Tool calling in AI agents, and how to govern it](/blog/governing-tool-calls/) covers how to choose.

## Pattern 4: make approvals expire

Stale approvals are a quiet risk. A request approved on Monday may not match what anyone wants on Thursday. Shiba ages pending task approvals visibly: after four hours the review copy says a reminder is due, and after 24 hours the request has expired and cannot be used as fresh consent. An expired request must be created again rather than revived.

Expiry keeps the queue honest. It also gives teams a natural rhythm: if a request sat for a day, the right move is usually to re-brief it with current information.

## Pattern 5: review where the team already is

A checkpoint that requires opening a separate tool gets skipped. Shiba lets an authorised teammate decide from a Slack approval card when the administrator has configured Slack approvals, and from **Approvals** in the dashboard. Email can request work, but email can never approve it, because email is easy to forge; the [email guide](/docs/email/) explains the reasoning. [Approvals in Slack, not another dashboard](/blog/approvals-in-slack-not-another-dashboard/) covers the Slack path.

The important detail is who can decide. Approver lists are explicit, and an empty Slack approver list means nobody can approve from Slack. A button that anyone in a channel can press is not a checkpoint.

## Pattern 6: rehearse risky recurring work

Recurring work is where checkpoints get tiresome, because the same request comes back every week. Two Shiba features help without removing the approval.

**Test runs.** **Start test run** on a routine executes it once with every write refused: repository pushes, pull request publication, and connector writes are blocked and listed against the run. You see what it would have done before it can do anything.

**Stale-profile skips.** If the employee profile changed since the automation was saved, a dispatch can be skipped as stale rather than silently using new instructions. That turns "did someone change the instructions?" from a review question into a recorded event.

Each scheduled request still needs approval. See [Scheduling recurring work for AI employees](/blog/scheduling-recurring-work/).

## Checkpoints worth removing

Some human steps add delay without adding judgement. Common examples:

- **Confirming a machine check.** If a test suite passed, a person clicking "tests passed" adds nothing. Spend the attention on whether the right tests exist.
- **Approving reads one at a time** when the read is low-sensitivity and well scoped. Promote it to Auto.
- **Re-approving identical scope across many small tasks.** Combine them into one well-scoped task with a clear output list.
- **Reviewing intermediate drafts nobody will use.** Ask for the final deliverable and an open-questions list instead.

## Checkpoints worth keeping, even when they hurt

- Anything that leaves your organisation: sends, posts, publications.
- Anything that spends money or changes access.
- The first few runs of any new employee, tool, or automation.
- Any request built from untrusted input, such as an inbound webhook or a watched URL.

## Signs your loop is broken

A few signals that review has become ceremony: approval time drops to seconds across the board; approvals cluster right before a deadline; rejections never happen; or nobody can say what they checked. When you see these, the fix is usually upstream. Make briefs smaller and more specific so cards are quick to read, or turn off tools the employee does not need so fewer cards appear.

## Where this approach does not fit

If your goal is fully unattended operation, these patterns will feel like friction, and Shiba's defaults will not bend far: every automated run still requires a human approval, and some tools cannot be set to Auto. That is a deliberate product choice. Teams that need agents acting without any human decision should pick a narrower, lower-risk scope where mistakes are cheap, or a different tool.

## Try it

Open [the app](https://app.tryshiba.dev/tasks/), run one small artifact task, and time how long the approval card takes you to read. If it takes more than a minute, tighten the brief. To run your own installation, start with the [self-hosting guide](/docs/self-hosting/).
