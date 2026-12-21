---
title: Give your first task
description: Ask an AI employee for one useful draft, approve the work before it runs, and check the file that comes back. No GitHub repository needed.
---

This guide takes you from a short brief to a file that you can check. The example is a launch brief. The same steps work for a research summary, a checklist or a product specification.

You need a Shiba workspace that is set up and running. If you do not have one, ask the person who manages it, or see [Self-hosting](/docs/self-hosting/).

New to the workspace? Open the account menu and select **Get started** for the guided setup.

## 1. Choose an employee

1. Sign in and open **Employees**.
2. Select **Chat** on the employee you want. A thread opens with its saved instructions.

If the list is empty, select **Hire employee**. [AI employees](/docs/employees/) explains the form.

## 2. Write a clear brief

Say what result you want, who it is for, and what the limits are. For example:

> Draft a one-page launch brief for solo developers. Use the product notes below. Separate facts from assumptions, and suggest three announcement options. Save the draft in out/launch-brief.md. Do not publish or send anything.

Add your product notes to the message. Ask the employee to tell you what is missing, not to invent it.

**Warning:** Never put passwords, API keys or account tokens in a brief.

## 3. Choose a place for the output

1. Select **Turn into task**. Nothing runs yet.
2. In **Work target**, choose **Artifact workspace**. It makes files without a GitHub repository.
3. Give the workspace a name, such as "Product launch".
4. Leave **Output files** empty for a simple cloud task. Shiba collects the files in `out/` as one download.

If the task runs on your own computer, list the files you want in **Output files**. Also check that the computer is connected.

For work on existing code, choose **Repository task**, then the repository and branch. Leave **Create pull request** off for your first task.

## 4. Approve the request

Send the task, then read the approval card. Check the task, the work target, the model, the output files and any publishing choice.

- If it is right, select **Approve**. The work starts.
- If it is not, select **Reject**, change the brief, and send it again. You cannot undo a rejection.

A message or a new employee never approves a task run.

## 5. Review the result

Open the returned files or the download. Check the facts, the missing information and any tests the employee reports. A completed task still needs your review.

To change something, ask for a specific revision in the same thread. A named file also has a card where you can save a review and approve a revision. See [Files and revisions](/docs/artifacts/).

A pull request needs a separate publication approval after the changes are ready. Your first approval does not publish them.

## Related

- [AI employees](/docs/employees/): change a role or make a new employee.
- [Threads and results](/docs/dashboard/): follow the work and find what it made.
- [Approvals](/docs/approval-gates/): see what each approval allows.
- [Connections](/docs/connections/): give an employee the apps its job needs.
