---
title: Automations
description: Ask your AI employees for the same work again on a schedule, from a GitHub or Slack event, or with one click. You approve each run before it starts.
---

An automation asks for work so that you do not have to. Use one for a weekly dependency check, or for a review when a pull request opens. Each request waits for your approval before it runs.

Open automations from your personal workspace. The app does not show them while a team workspace is selected.

## Create one from a recipe

A recipe is a ready-made task with a schedule or an event. All recipes work on a GitHub repository. For a report without a repository, create a [routine](/docs/routines-and-reminders/) instead.

1. Open **More → Automations**, then choose **Recipes**.
2. Enter the repository URL, for example `https://github.com/owner/repo`.
3. Optional: choose an employee. The automation then uses that employee's instructions.
4. Choose **Use recipe** and read the task, the trigger and the repository.
5. Choose **Confirm and create**.

The automation now shows under **All**, in **Your automations**. It is on from the start. This step does not approve any run.

You can create each recipe once. To use the same recipe on a second repository, create that automation through the [API](/docs/automation-reference/).

## Choose what starts the request

Each recipe changes code. It asks for a new pull request with its changes.

| Recipe | When it asks | What it does |
| --- | --- | --- |
| Review opened pull requests | A pull request opens in any repository that sends events to Shiba | Reviews the newest pull request and fixes blocking problems |
| Nightly lint fixes | Each day at 03:00 UTC | Runs the linter and fixes what it reports |
| Weekly dependency and secret scan | Monday at 09:00 UTC | Updates risky dependencies with small version changes and removes leaked secrets from the code |
| Update documentation | Saturday at 04:00 UTC | Compares the docs with the code changes of the last week and updates old parts |
| Slack incident triage | A Slack message that Shiba receives contains "incident", "error" or "down" | Looks for the cause and writes a fix |
| Repository audit | You choose **Run now** | Checks the whole repository and fixes the most important problems |

Your first approval starts the work. Shiba asks again before it opens the pull request. Without [GitHub publishing](/docs/github-setup/), the run opens no pull request.

**Review opened pull requests** listens to every repository that sends events, but it works in the repository that you entered. To listen to one repository only, your administrator sets `repos` through the [API](/docs/automation-reference/). For a review that changes nothing, you do not need this recipe. Shiba already [asks for a review](/docs/github-setup/#3-send-events-to-shiba) when a pull request opens.

GitHub and Slack recipes need a connection first. Choose **Triggers** to see whether the credentials are set. That status does not prove that events arrive. See [GitHub setup](/docs/github-setup/) and [Slack setup](/docs/slack-setup/).

## Change the schedule

1. Find the automation under **All** and choose **Edit schedule**.
2. Enter a five-field cron expression, for example `0 9 * * 1-5` for weekdays at 09:00.
3. Enter an IANA time zone, for example `America/New_York`.
4. Choose **Save schedule**.

The change applies only to future requests. The shortest gap between two requests is five minutes. The app cannot change a recipe's task or event. Ask your administrator to do that through the API.

## Approve and follow the work

A request shows up as an approval, like a task you start yourself. Read it, approve it, then follow the thread. If you reject it, nothing runs.

Each automation shows its next run and its latest result. If Shiba skips a request, the automation shows **Last skip** with the reason. Common reasons are:

- The previous scheduled request still waits for approval.
- The automation reached its limit of 20 requests for the day (UTC).
- The employee's profile changed after you created the automation. Shiba skips the request and does not use the new instructions without your review.

## Turn an automation off

Choose **Disable** to stop future requests. Choose **Enable** to start them again.

**Disable** does not cancel a request already queued for approval, or a run in progress. A trigger already being evaluated can also add one more request. After you disable an automation:

1. Open **Approvals** and reject the requests that you do not want.
2. Cancel any run that you want to stop.
3. Check again for late-arriving approvals.

## Know what can cost money before a run

An automation can have a condition, such as "only for a bug report". A model checks the condition before you see an approval. That check sends the event details to the model service. It can cost money even when no run starts. Recipes have no conditions. Your administrator can add one through the API, and can set limits in [Costs](/docs/costs/).

## Related

- [Routines and reminders](/docs/routines-and-reminders/): schedule reports and send them to Slack, Teams or email.
- [Approvals](/docs/approval-gates/): what to check before you approve.
- [Automation reference](/docs/automation-reference/): triggers, webhooks and limits for developers.
