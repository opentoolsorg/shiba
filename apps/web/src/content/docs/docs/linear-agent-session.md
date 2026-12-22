---
title: Linear
description: Turn a Linear issue into a task for an AI employee, approve it in Shiba before work starts, and check the result there.
---

Use Linear to send an issue to Shiba as a task. You approve the task in Shiba before any work starts.

**Linear support is not fully tested yet.** Try it with a small test issue before you rely on it. Shiba does not post the result or a pull request link back to Linear.

## Before you start

Your administrator connects Linear and chooses one repository for the work. See [Linear setup](/docs/linear-setup/). Ask them which repository it is. Without one, Shiba cannot create the task.

## Send an issue

1. Write a clear issue. Include the result you want and the context the employee needs.
2. In Linear, assign the issue to the Shiba agent or mention the agent in the issue.
3. In Shiba, open **Work → Approvals** and find the request.
4. Check the repository, the task and the publishing choice. Then approve or reject it.

Only people on your installation's dashboard approver list can decide. A follow-up message in Linear creates a new request, which needs its own approval.

Linear may show that Shiba received the request. That is not an approval, and it does not mean the work is done.

If you see no request in Shiba, ask your administrator to check the connection and the repository.

## Check the result

Read the files, the diff and the test results in Shiba. If your installation can publish to GitHub, Shiba can open a pull request. It asks for a second approval first. Find the pull request link in Shiba.

## Related

- [Approvals](/docs/approval-gates/)
- [Threads and results](/docs/dashboard/)
- [Linear setup](/docs/linear-setup/)
