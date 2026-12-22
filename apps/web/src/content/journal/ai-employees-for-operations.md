---
title: "AI employees for operations: runbooks you can approve"
description: Use an AI employee for recurring reports, runbooks, checklists and support triage, and decide which actions wait for a person.
pubDate: 2026-11-23
updatedDate: 2026-12-22
category: guide
summary: Start with a weekly report, write runbooks that separate reads from writes, and know which steps wait for your approval.
---

![Glass operations console with read-only gauges and a switch under a safety cover](/blog/ai-employees-for-operations.webp)

An operations AI employee can take the writing and sorting out of your week. It can write a report when a supplier's status page changes, turn rough notes into a runbook, or sort a batch of support messages. You approve the work and check the result.

This guide starts with a report that repeats, because it needs no code repository. Then it shows a runbook format, and the steps that wait for you.

The routines, **Tool policy** and tasks in this guide are for a person who runs Shiba. They are in the **Personal workspace**. An account that joined by invitation [cannot use them](/docs/permissions/#what-an-invited-account-cannot-do) today. It can chat with an operations employee, and it can use [Jobs](/docs/jobs/) to ask a question about a CSV file.

## Start with one report

Say that your team depends on a payment provider with a public status page. Today someone opens that page each morning. A routine can read it and ask for a report only when it changes.

1. Open **Work** and choose **Routines**.
2. Choose **New report routine**. Give it a name.
3. Describe the report. For example: "Say what changed, which of our services it can affect, and what we must check. Write 'unknown' where the page does not say."
4. Choose **Weekdays**, then set the time and time zone.
5. Enter the page address in **Watch URL**.
6. Choose the operations employee, so that the routine uses its instructions.
7. Choose **Create routine**.

The first read only saves the page for comparison. The page must open without a sign-in and must be 16 KB or smaller. A status feed often fits.

Each scheduled run waits for a person to approve it. By default, the routine skips a run while the last one still waits. So one missed approval does not become five.

Without **Watch URL**, a routine asks for the same report each time. The run works from the task text and what it can reach. A report run cannot change a connected app. If your report needs data from an app, test first that the run can read it.

### Decide where the report goes

The routine's history always keeps the report. You can also post it to Slack, Teams or email, in up to five places. The person who runs your installation must turn this on.

After you set a place, the report goes there when the approved run ends. Shiba does not ask you a second time. So check the reader list when you save it. You can choose a Slack channel that you are in, a Teams conversation where Shiba already replies, or your own email address. Shiba does not post to a Slack channel that you share with another company.

### Test it first

Choose **Start test run** and approve it. The test does the task once and refuses every write. It lists what the routine tried to change, and it posts nothing outside Shiba. [Routines and reminders](/docs/routines-and-reminders/) has all the settings.

## More work that fits

| Task | What you supply | What you get |
| --- | --- | --- |
| Process to runbook | Rough notes or a wiki page | Steps with owners and checks |
| Support triage | A batch of reports | Issues, questions and escalations, with draft replies |
| Shift handoff | Notes and open items | What changed, what waits, what to watch |

The template list has **Standup Summarizer**, **Slack Digester** and **Support Triage** for some of this work. Read the instructions, then change them for your team.

## Write runbooks that are easy to approve

A good runbook makes the risky steps easy to see. Ask for this structure in the brief:

1. **Trigger.** When to use it.
2. **Before you start.** Access and information that you need.
3. **Steps.** One action for each step. Mark each step **read** or **write**.
4. **Approval.** For each write, the person who approves it.
5. **Check.** How to see that each write worked.
6. **Undo.** How to reverse it, or a note that you cannot.
7. **Owner and review date.**

Here is one step from a refund runbook:

> Step 4 (write). Issue the refund in the billing tool. Approved by: finance lead. Check: the order shows "refunded". Undo: not possible.

The marks also help you in **Tool policy**. Most reads run without a card, and writes start on **Ask**.

Ask the employee to save the runbook as a file, such as `out/runbook.md`, in an artifact workspace. You can then read it, write a note and approve a revision. [Rolling back AI changes](/blog/rolling-back-ai-changes/) helps with the undo steps.

## Know what waits for you

| Action | What happens |
| --- | --- |
| A run in a workspace | Waits for a person, also when a schedule asks for it |
| An action in a connected app | **Ask** or **Off**. You cannot set it to **Auto** |
| An email that the employee sends | **Ask** or **Off** |
| A routine report to a place that you chose | Goes out after the approved run, with no second card |
| An answer in chat, or in Slack where you placed the employee | No approval card |

A task approval expires after 24 hours. A tool request expires after 15 minutes. For work that cannot wait, make sure that an approver is there. [Approvals and control](/docs/approval-gates/) explains each level.

### Tasks by email or event

Tasks by [email](/docs/email/) are for work on a GitHub repository, and they are off until an administrator sets them up. A reply that says "approve" approves nothing, because email is easy to forge. The ready-made [automation](/docs/automations/) recipes need a GitHub repository too.

## Watch the cost and the off switch

- A routine uses models and computer time on each run. Set a [spending limit](/docs/costs/) first.
- The switch on a routine stops future requests. It does not cancel a request that already waits, or a run in progress. Check **Approvals** after you turn a routine off.

## When it is the wrong fit

- **An incident that needs action in seconds.** Use your paging tool and scripts. Ask the employee for the write-up afterwards.
- **Work with no person at all.** Each run needs a yes.
- **A process that nobody wrote down.** The employee can order your notes. It cannot know what your team really does.
- **A system with no supported connection.** Do not paste a password into a task. Ask your administrator for a safe setup.

Shiba is in early access, and no complete live run is on record yet. Test each app and each report in your own workspace. [Product status](/docs/product-status/) shows what needs setup.

## Next step

Choose the report that you write most often. Create the routine, then use **Start test run** before the first real one. [Routines and reminders](/docs/routines-and-reminders/) has the steps.

To run routines, host Shiba yourself with the [self-hosting guide](/docs/self-hosting/). Hosted access is by invitation, and it covers chat and jobs today. The [operations teams page](/industries/operations-teams/) lists example work.
