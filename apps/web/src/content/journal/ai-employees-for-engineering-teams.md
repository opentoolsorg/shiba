---
title: "AI employees for engineering teams: a safe, staged rollout"
description: Where AI employees help an engineering team, where they do not, and a staged rollout that keeps every change reviewable.
pubDate: 2026-11-17
updatedDate: 2026-12-22
category: guide
summary: Good first use cases for engineering AI employees, the limits to plan around, and a four-stage rollout from read-only to scheduled work.
---

![Four glass consoles on ascending steps from a read-only lens to a scheduled clock](/blog/ai-employees-for-engineering-teams.webp)

An engineering AI employee takes a scoped task in one GitHub repository, works
in an isolated sandbox, and returns a diff with check results for a person to
review. This guide covers the use cases that fit that shape, the limits worth
knowing before you start, and a staged rollout that keeps the team in control.

The goal of a rollout is not to hand over as much as possible. It is to find
the tasks where reviewing the result is clearly faster than doing the work,
and to grow from there.

## What a coding run actually does

Knowing the mechanics makes the use cases easier to judge. In Shiba, a
repository task works like this:

1. You choose a repository and branch and describe the change.
2. The approval card shows the target, model, harness, and whether a pull
   request is requested. Nothing starts until someone approves.
3. The run clones the one approved repository inside a sandbox. Its GitHub
   access is scoped to that repository path; requests to other repositories are
   refused.
4. A coding harness, such as OpenCode, Claude Code, or Codex, makes the change
   and runs any test command you set.
5. You read the files, the diff, and the reported checks.
6. If you asked for a pull request, publishing it is a separate approval of
   the completed changes. Merging follows your team's own process.

By default, model keys and the GitHub token stay outside the container and are
attached at egress. The [security page](/docs/security/) lists the exceptions,
such as environment variables that you add to a run. [Agentic coding,
explained](/blog/agentic-coding-explained/) covers what reviewers should look
for in the result.

## Use cases that fit

These match the shape above: one repository, a describable outcome, and a
result you can check.

| Use case | Why it fits | What to check |
| --- | --- | --- |
| Fix a specific bug and add a test | Narrow scope, and the test proves the fix | That the test fails without the fix |
| Update documentation after a change | Low risk, easy to read | Accuracy against the code |
| Small refactors in one module | The diff is reviewable in one sitting | Behaviour unchanged, tests still pass |
| Lint and formatting fixes | Mechanical, checkable by the linter | No logic changes slipped in |
| Read-only pull request review | Findings with file and line references | Each finding against the code |
| Test plans for a feature | A document, not a code change | Which checks were actually run |

The **PR Reviewer** template is written to report findings with evidence and
never approve, merge, or comment externally on its own. After a pull request is
published, Shiba can run a read-only review that posts findings for that pull
request. A review with no findings is not proof the code is correct.

QA-focused templates exist but their end-to-end journey is still being
verified. Treat their output as a draft plan.

## Limits to plan around

These come from the current docs. They are worth knowing before you choose
tasks.

- **Personal workspace first.** Approvals, Tool policy, and automations are in
  each person's personal workspace today, not in a team workspace.
- **One repository per run.** A change that spans several repositories needs
  several tasks.
- **A 15-minute harness timeout.** Long builds or slow test suites may not
  finish inside a run.
- **No package installs from the public registry.** `registry.npmjs.org` is not
  on the sandbox egress allowlist, so `npm install` inside a run is refused.
  Setup scripts cannot widen the allowlist either. Projects that need
  dependencies fetched at run time need an image or offline setup that already
  has them. See [task settings](/docs/task-settings/).
- **Container size.** The default deployment uses a `standard-3` instance.
  Very large monorepos may not fit comfortably.
- **Large results may be incomplete.** The [GitHub guide](/docs/github/) says
  to check any limits or errors before adopting the work.

On verification: the harnesses are installed and their selection is tested, but
those tests do not prove each CLI can complete a task end to end. No complete
live run on a cloud installation is on record yet. Read the dated [readiness
evidence](/docs/readiness/) before relying on a specific harness.

## A staged rollout

Each stage adds one kind of authority. Move on when the team trusts the
previous stage, not on a timetable.

### Stage 1: results stay in Shiba

Leave **Create pull request** off. Give the employee small, known tasks: a bug
you have already diagnosed, a docs fix you could write in ten minutes. Read the
diff and the checks in the thread.

What you are learning at this stage is the shape of a good brief and the kind
of mistakes the model makes in your codebase. Keep notes. They become the
employee's instructions or a [skill](/docs/skills/).

### Stage 2: publish pull requests

Turn on **Create pull request** for tasks that passed review in stage 1. The
run approval starts the work. A second approval, after you have seen the
completed changes, pushes the branch and opens the pull request.

Keep your normal merge rules. Neither the run approval nor the publication
approval allows a merge. A merge in Shiba needs its own approval.

### Stage 3: read-only review on published pull requests

Select **Read-only review after publish** so findings are posted after the
pull request opens. Compare the findings with your own review for a while
before relying on them. Treat the reviewer as a second reader, not as a gate.
When new commits reach that pull request, a follow-up review can start without a
new approval.

### Stage 4: scheduled and event-driven requests

Once single tasks are reliable, use [automations](/docs/automations/) for
recurring work. The gallery includes recipes for nightly lint fixes, weekly
dependency checks, documentation updates, and pull request reviews.

An automation schedules requests. It does not approve them, and each request
still lands as an approval card. A recipe is on as soon as you create it. To
rehearse a scheduled recipe first, choose **Disable**, then open **Work →
Routines** and choose **Start test run**. The run needs your approval. It
refuses every write, including pushes, pull request publication, and connector
writes, and lists what it tried. Each automation defaults to 20 requests per
UTC day. [Scheduling recurring work](/blog/scheduling-recurring-work/) covers
the details.

## Team settings worth deciding early

- **Who can approve.** Dashboard approvers and Slack approvers are explicit
  lists. An empty Slack approver list means nobody can approve from Slack.
- **Which repositories.** Start with one or two. Repository access for private
  code is configured by the operator.
- **Which harness and model.** Unsupported pairs are rejected while the approval
  is being prepared, before anything runs. Pick a default and change it per task
  when needed. See [what an agent harness is](/blog/what-is-an-agent-harness/).
- **Concurrency and budget.** Five active runs by default. Each person can set
  **Spending limits** in **Analytics**. Set alerts at your model provider too.

## When this is the wrong approach

- **Exploratory work with no clear outcome.** If you cannot describe done, the
  review will take longer than the task.
- **Changes that need production access.** Runs work on a repository in a
  sandbox. They do not deploy or touch live systems.
- **Teams without review capacity.** Every change needs a reader. If nobody has
  time to read diffs, an AI employee adds a queue, not capacity.
- **Security-sensitive changes you would not delegate to a new hire.** The same
  judgment applies.

When a run fails, Shiba reports the real exit code and a bounded error tail
rather than a vague status. [What a failed run looks
like](/blog/what-a-failed-run-looks-like/) shows the format.

## Try it

Pick a bug you have already diagnosed and give it to an engineering employee
with pull requests off, in [the app](https://app.tryshiba.dev/tasks/) or on an
instance from the [self-hosting guide](/docs/self-hosting/). Hosted access is by
invitation. Read the diff as
you would a colleague's. The [AI employees for engineering
teams](/industries/engineering-teams/) page lists example repository tasks.
