---
title: "AI employees for operations: runbooks you can approve"
description: Use AI employees to draft runbooks, checklists, and summaries for operations work, with every write and send held for a person to approve.
pubDate: 2026-11-23
category: guide
summary: Where an operations AI employee helps, how to write runbooks that separate reads from writes, and what to automate on a schedule.
---

![Glass operations console with read-only gauges and a switch under a safety cover](/blog/ai-employees-for-operations.webp)

An operations AI employee is most useful for the writing and sorting around
operational work: turning a process into a runbook, summarising a week of
updates, triaging reports into categories with drafted replies. This guide
covers those use cases, a runbook format that makes approval easy, and how to
put recurring operations requests on a schedule without giving up review.

The theme is that the employee prepares and a person approves. In operations
that line matters more than elsewhere, because operational actions often touch
customers, money, or systems other people depend on.

## Where it helps

The [employee guide](/docs/employees/) gives the operations role a plain first
assignment: turn a process into a checklist or handoff. That is a good
indicator of where the value is. Most operations work has a large share of
reading, summarising, and drafting before any action, and that share is what
an employee can take on.

| Task | What you supply | What you get back |
| --- | --- | --- |
| Turn a process into a runbook | Notes, a recording summary, or the current wiki page | A step-by-step runbook with owners and checks |
| Weekly status summary | Work notes, thread context | Decisions, owners, and open questions |
| Support triage | A batch of reports | Each sorted as reproducible issue, question, or escalation, with draft replies |
| Shift handoff | The shift's notes and open items | A handoff with what changed, what is pending, and what to watch |
| Checklist from a policy | The policy text | A checklist a person can run through |

The template catalog includes several packs aimed at this kind of work:
**Standup Summarizer**, **Slack Digester**, and **Support Triage**. Each works
from context you supply or grant. Read a template's instructions before hiring
it and narrow the scope to your team.

## A runbook format that is easy to approve

A runbook drafted by an employee is a document. It becomes useful when someone
can follow it, and safe when the risky steps are obvious. Ask for this
structure in the brief:

1. **Purpose and trigger.** What situation the runbook is for, and how you know
   you are in it.
2. **Preconditions.** Access, tools, and information needed before starting.
3. **Steps.** Numbered, one action each. Every step is labelled **read** or
   **write**.
4. **Approval points.** Each write step names who approves it.
5. **Checks.** How to confirm each write had the intended effect.
6. **Rollback.** How to undo each write, or a note that it cannot be undone.
7. **Owner and review date.**

The read and write labels are the important part. They map directly to how
Shiba governs tools: reads can be set to run automatically, and anything that
changes something is set to wait for a person. A runbook that already makes
that split is easy to turn into an employee's tool policy later. [How to roll
back a bad AI change](/blog/rolling-back-ai-changes/) covers the rollback
section in more depth.

Ask the employee to save the runbook as a named file in an artifact workspace,
such as `out/runbook.md`. You can then review it with **Approve** or
**Request revision**, keep earlier versions in **Version history**, and run
revisions through a separate approval.

## What it can act on, and what waits for you

Operations work often needs to touch email, chat, or a tracker. Shiba keeps
each of those behind its own decision.

**Email.** You can send a task to a Shiba mailbox. Approval never happens by
email: replying "approve" does nothing, because email is easy to forge.
Decisions happen in the dashboard or Slack. An employee with mailbox tools can
read and draft, but sending or deleting an email queues an approval. See the
[email guide](/docs/email/).

**Connected apps.** An app account must be connected, the tool must be allowed
in the employee's **Tool policy**, and the specific resource must be granted.
Writes default to **Ask**. If a task needs an app that is not connected, the
run pauses and shows a connect card rather than failing or acting.

**Approvals expire.** A pending task approval shows a reminder after four hours
and expires after 24. For time-sensitive operations, make sure the right
approvers are available, or the request will need to be created again.

The [approvals guide](/docs/approval-gates/) has the full set of decisions.

## Put recurring requests on a schedule

Much operations work recurs: a Monday summary, a nightly check, a weekly
review of open items. [Automations](/docs/automations/) can request that work
on a schedule or in response to an event.

What to know before you set one up:

- **A schedule requests work; it does not approve it.** Each request lands as
  an approval card.
- **Test before going live.** **Start test run** executes the routine once with
  every write refused and lists what it tried.
- **There is a daily limit.** Each automation defaults to 20 requests per UTC
  day, which stops a loop from running up costs.
- **Conditions can cost money.** A condition like "only if there are new
  escalations" may be evaluated before approval and incur usage even when no
  run starts.
- **Disabling is not cancelling.** **Disable** stops future requests. It does
  not cancel requests already queued or runs in progress, so check for late
  approvals after disabling.
- **Some targets are not available.** The gallery currently starts from a
  GitHub repository, and the advanced API supports scheduled artifact-workspace
  requests. Connected-app automation execution is unavailable.

[Scheduling recurring work](/blog/scheduling-recurring-work/) goes through
setting one up.

## Current status

The operations journey is partial. An operations template and a required
runbook output are implemented, along with reusable mail, approval, and
trigger tools. What has not been shown end to end is an employee working
through an authorized inbox, producing a verified report, and running
controlled follow-up as one integrated goal. The [product status
page](/docs/product-status/) explains what that means for your installation.

The practical reading: drafting runbooks, summaries, and triage is ready to
try with review. Treat any end-to-end inbox workflow as something to test
carefully in your own setup.

## When it is the wrong fit

- **Incident response that needs action in seconds.** Approval takes a person's
  attention. Use paging and pre-approved scripts for the urgent path, and an
  employee for the write-up afterwards.
- **Fully unattended operations.** Every workspace run and every send waits for
  a person. That is the design, and it will not change by configuration.
- **Processes nobody has written down.** The employee can structure notes, but
  it cannot discover how your team actually works. Start with a person's rough
  notes.
- **Actions on systems without a supported connection.** Do not paste
  credentials into a task to work around a missing connection. Ask the operator
  for the right setup.

## Try it

Take one process your team runs from memory, give the notes to an operations
employee, and ask for a runbook with read and write steps labelled, in [the
app](https://app.tryshiba.dev/tasks/) or on an instance you run from the
[self-hosting guide](/docs/self-hosting/). The [AI employees for operations
teams](/industries/operations-teams/) page lists example operations workflows.
