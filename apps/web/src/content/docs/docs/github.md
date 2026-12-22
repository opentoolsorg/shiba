---
title: GitHub
description: Give an AI employee work in a GitHub repository, check every change it made, and decide if Shiba opens a pull request.
---

Use GitHub when an AI employee needs your code, or documents that you keep in a repository. If the work needs no repository, use an [artifact workspace](/docs/dashboard/#choose-the-kind-of-work) instead.

<span id="clone-support"></span>

## Choose a repository

1. Set the work target to **Repository task**.
2. Enter the repository's HTTPS GitHub URL, such as `https://github.com/owner/repo`.
3. Choose the branch to work from.

A private repository needs access that your administrator sets up. Never put a password or a token in the URL.

Start with a small change that is easy to check. Leave **Create pull request** off until you know how Shiba works.

<span id="optional-publishing"></span>

## Open a pull request

1. Turn on **Create pull request** before you send the task.
2. Approve the task. This starts the work. It does not publish anything.
3. Check the files, the diff and the test results.
4. Approve or reject the separate publication approval. Approval lets Shiba push the changes and open the pull request.
5. Open the pull request link and check it on GitHub.

Publishing does not merge the pull request. A merge has its own approval, or you can merge on GitHub. To have Shiba review a pull request, see [Review changes](/docs/review/).

<span id="fidelity-limits"></span>

## Check the result

Read the full diff before you merge. Look at these points with care:

- **Deleted and renamed files.** Check that each one is a change you expect.
- **File permissions.** A script loses its executable permission in the pull request.
- **Large results.** Shiba can cut a large result. Read any limit or error on the result.

If someone changes the base branch before Shiba publishes, publishing fails. Run the task again and approve the new result.

If publishing fails for another reason, look at the repository before you try again. A branch or a commit can already be there.

## Start work from GitHub events

Your administrator can connect GitHub events, such as a new issue, to [automations](/docs/automations/). An event asks for the work you set up. It gives no permission to do anything else.

## Related

- [Review changes](/docs/review/)
- [Approvals](/docs/approval-gates/)
- [GitHub setup](/docs/github-setup/)
