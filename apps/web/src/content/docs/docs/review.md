---
title: Pull request review
description: Ask for a pull request, check the changes, approve publication, and read the review findings before you merge the new code.
---

Shiba can open a pull request for a repository task and review the changes. You decide what to publish, accept and merge.

## Ask for a pull request

1. Choose **Repository task**, then select the GitHub repository and branch.
2. Open **Thread configuration** and turn on **Create pull request**.
3. Turn on **Read-only review after publish** if you want a review of the new pull request.
4. Send the task. Read the approval card, then approve it to start the run.

This first approval starts the task. It does not allow Shiba to push code or open the pull request.

## Check the changes and publish

1. When the work is ready, read the files, the diff and the reported checks.
2. If you want a different result, ask for it before you publish.
3. Open the separate publication approval from the thread, or in **Approvals** under **Publication review**.
4. Check the repository, the base branch and the changes, then approve.
5. Open the pull request link to confirm that it worked.

If you reject the publication, Shiba discards that captured version and publishes nothing.

The review covers this task's pull request only. It does not approve a merge.

## Read the findings

Open **Review findings** in the thread, or read the review on GitHub. Each finding names a file and a line, and explains a possible problem.

Compare each finding with the code and the tests. Then set **Triage** to **open**, **resolved** or **irrelevant**. The reviewer does not change your code. A review with no findings does not prove that the code is correct.

## If the review fails

1. Read the error in **Review findings**.
2. Fix the cause.
3. Choose **Retry review**.

If the review finished and only the GitHub post failed, the retry posts it again. It does not run the review again.

If **Retry review** is not available, Shiba does not know whether GitHub got the review. Look at the pull request on GitHub first, so that you do not get two reviews.

## Merge

A review never merges the pull request. Follow your team's merge process, and any separate merge approval in Shiba.

## Related

- [GitHub](/docs/github/): choose a repository and start work from GitHub events.
- [Approvals and control](/docs/approval-gates/): see what each approval allows.
- [Review reference](/docs/review-reference/): routes and retry rules for developers.
