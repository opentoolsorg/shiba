---
title: Scheduling recurring work for AI employees
description: How to set up scheduled and event-driven work for AI employees, what to automate first, and the limits that keep it safe.
pubDate: 2026-11-30
category: guide
summary: Picking recurring work worth automating, setting up a schedule in Shiba, testing it, and keeping it under control.
---

![Holographic clock dial releasing task cubes onto a conveyor at even intervals](/blog/scheduling-recurring-work.webp)

This guide shows how to set up recurring work for AI employees in Shiba: which jobs make good candidates, how schedules and event triggers work, how to rehearse an automation before it goes live, and how to stop one. The short version is that a schedule requests work on a timetable, and each request still waits for a person to approve it.

That last point shapes everything else. Shiba's automations reduce the effort of asking. They do not remove the decision to run.

## What makes a good recurring job

Before you automate anything, check that the job has these properties:

- **The request is the same each time.** "Check dependencies for known vulnerabilities and report the checks run" works on a schedule. "Look into whatever seems off this week" does not.
- **The output is easy to review.** A short report, a small pull request, or a checklist can be read in a few minutes. A sprawling change cannot.
- **Skipping one occurrence is harmless.** Because each request needs approval, there will be weeks when nobody approves in time. The job should tolerate that.
- **It is not urgent.** Work that must happen within minutes of an event is a poor fit for a flow with a human decision in the middle.

The recipe gallery's examples reflect this: nightly lint fixes, weekly dependency checks, documentation updates, and pull request reviews. All are repeatable, reviewable, and safe to miss once.

## Three ways to request recurring work

| Trigger | What starts a request | Good for |
| --- | --- | --- |
| **Schedule** | A cron expression in a chosen time zone | Weekly reports, nightly checks |
| **Event** | A configured GitHub event, Slack message, or authenticated webhook | Reviewing a pull request when it opens |
| **Manual** | **Run now** in Deployed Automations | Jobs you want templated but not timed |

A schedule can also watch one public HTTPS URL. The first read only sets a baseline; after that, Shiba requests work only when the response changes, and unchanged output or a failed fetch appears as a skip reason. A watched URL never starts a sandbox or approves anything by itself. Command and local script watches are not available. The [automation reference](/docs/automation-reference/) has the details.

## Setting up a schedule

The quickest path is the recipe gallery.

1. Open **Automations** and find the **Recipe Gallery**.
2. Enter the GitHub repository where the work should happen.
3. Optionally choose an AI employee to supply its standing instructions.
4. Read the recipe's task and schedule, then choose **Deploy recipe**.

The recipe appears under **Deployed Automations**. For an automation with a single schedule, **Edit schedule** changes its cron expression and IANA time zone. The change applies to future requests only and never approves or starts anything.

Two limits on the gallery are worth knowing. It currently starts from a GitHub repository, and its recipes have preset tasks and triggers. Operators can do more through the API, including scheduled artifact-workspace requests that produce files without a repository. Connected-app automation execution is not available yet, so a schedule cannot, for example, update records in a project tracker on its own. The [automations guide](/docs/automations/) lists what the gallery exposes.

### Writing the cron expression

Schedules use standard five-field cron. A few examples, in UTC unless you set a time zone:

```text
0 2 * * *       every day at 02:00
30 9 * * 1-5    weekdays at 09:30
0 8 * * 1       Mondays at 08:00
```

Set the time zone to the one your reviewers work in. A request that arrives at 02:00 local time will sit in the queue until someone is awake, and approvals expire after 24 hours. Timing the request for the start of the reviewer's day usually works better than timing it for when the job "should" run.

Shiba enforces at least five minutes between firings, and missed ticks coalesce rather than piling up.

## Rehearse before going live

Choose **Start test run** on a routine to rehearse it once. The test run needs your approval, then executes with every write refused: repository pushes, pull request publication, and connector writes are blocked and listed against the run. Read those entries under the routine's **Test runs** to see exactly what it tried.

A test run does not count as a routine result, does not change the schedule, and never opens a pull request. It is the cheapest way to find out that a recipe does more than you expected.

## What happens on each occurrence

When a schedule fires, Shiba checks a few things before it queues anything:

- **Is the automation enabled?** Both the automation and the deployment-wide `AUTOMATIONS_ENABLED` switch must allow it.
- **Is it within budget?** Each automation defaults to 20 requests per UTC day. Further requests are refused with a reason.
- **Do conditions match?** A trigger can include a condition such as "only for issues labelled `bug`". Conditions fail closed: an error or unclear answer skips the request.
- **Is the employee profile unchanged?** Custom employee schedules pin a reviewed profile version. If the profile has changed, the dispatch is skipped as stale rather than silently using new instructions.
- **Is there capacity?** Run concurrency is limited per orchestrator. Excess requests can be refused rather than guaranteed to wait.

If all of that passes, the request appears as an approval card, the same as a task you started yourself. Approve it, follow the thread, and review the result.

## Costs to plan for

Scheduling itself is cheap, but two things can cost money before any approval happens. A condition check may send event or task context to the configured condition service and incur usage, even if the request is then skipped. And planning a request may use some model time. Once approved, the run uses the usual container and model resources. [Runtime costs and limits](/docs/runtime-limits/) and [costs](/docs/costs/) explain how to estimate these for your installation; no fixed per-task price is implied.

Use the daily request limit and specific conditions to keep a noisy event source from generating a long queue of requests nobody wants.

## Keeping skills and instructions current

Attached reviewed skills are stored as snapshots when the automation is saved. Editing or disabling the original skill in your library does not update the automation's copy. When a checklist or instruction should change, update the automation itself. This is deliberate: a scheduled job should not change behaviour because someone edited a shared document. It does mean someone has to remember to update it.

## Pausing and stopping

Choose **Disable** on the automation to stop future requests, and **Enable** to resume. Disabling does not cancel a request already waiting for approval or a run already in progress, and a trigger already being evaluated may still queue an approval afterwards. After disabling, check the approval queue again a little later and reject anything that arrived late. [How to roll back a bad AI change](/blog/rolling-back-ai-changes/) covers what to do if a run already produced something you want undone.

## When a schedule is the wrong tool

If the work must happen without a human, Shiba's automations will not do it: every automated run requires approval, and legacy unattended fields cannot approve a run. If the job varies too much to describe once, a schedule will produce cards that need rewriting each time, and a person starting the task directly is simpler. And if nobody on the team will read the output, automating it only moves the problem.

For checkpoint patterns that keep recurring approvals quick, see [human-in-the-loop patterns that don't slow the team down](/blog/human-in-the-loop-patterns/).

## Try it

Open [the app](https://app.tryshiba.dev/tasks/), deploy one recipe against a test repository, and choose **Start test run** before enabling it for real. To run automations on your own infrastructure, start with the [self-hosting guide](/docs/self-hosting/).
